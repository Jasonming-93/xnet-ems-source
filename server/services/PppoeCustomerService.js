/**
 * PppoeCustomerService.js
 * ============================================================
 * X-NET EMS — PPPoE Customer Ledger & Passive Monitor Service
 *
 * Responsibilities:
 *   1. Upsert PPPoE customers into `inventory_assets` (device_type = 'pppoe_customer')
 *      keyed uniquely by (region, username) — case-insensitive.
 *   2. Maintain a linked passive `push` monitor per PPPoE customer so they appear in:
 *      - Monitor sidebar (named by username, NOT IP) with `PPPoE` + Region tags
 *      - Default status page `X NET` (/status/xnet) under the region group
 *      - Topology map (/topology) with distinct `pppoe_customer` role & editable coordinates
 *   3. Drive online/offline status directly from MikroTik `/ppp/active` discovery reports
 *      (writing real Uptime Kuma heartbeats & updating UptimeCalculator; never probing
 *      internal PPPoE IPs directly and never reading/storing PPPoE passwords or secrets).
 *   4. Mark unseen PPPoE customers in the same region offline when a full region PPPoE
 *      report arrives.
 */

const crypto = require("crypto");
const dayjs = require("dayjs");
const { R } = require("redbean-node");
const { UP, DOWN, MAINTENANCE, log } = require("../../src/util");
const apicache = require("../modules/apicache");
const Monitor = require("../model/monitor");
const { UptimeCalculator } = require("../uptime-calculator");
const RegionTagService = require("./RegionTagService");
const StatusPageService = require("./StatusPageService");
const { extractPhysicalAssetData, insertMonitorAsset } = require("../service/MonitorAssetsService");

const PPPOE_DEVICE_TYPE = "pppoe_customer";
const PPPOE_TAG_NAME = "PPPoE";
const PPPOE_TAG_COLOR = "#7C3AED";
const PPPOE_MONITOR_INTERVAL = 600; // 10 minutes (2x 5-minute MikroTik report cycle)
const MAX_PPPOE_PER_REPORT = 2000;
const MAC_REGEX = /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/;
const IPV4_REGEX = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

function safeParseJson(raw, fallback = {}) {
    if (!raw) {
        return fallback;
    }
    if (typeof raw === "object") {
        return Array.isArray(raw) ? [...raw] : { ...raw };
    }
    try {
        const parsed = JSON.parse(raw);
        return parsed ?? fallback;
    } catch {
        return fallback;
    }
}

function normalizeMac(mac) {
    if (mac === null || mac === undefined) {
        return null;
    }
    const trimmed = String(mac).trim().toUpperCase().replace(/-/g, ":");
    if (!trimmed || !MAC_REGEX.test(trimmed)) {
        return null;
    }
    return trimmed;
}

function normalizeIp(val) {
    if (val === null || val === undefined) {
        return null;
    }
    const trimmed = String(val).trim();
    if (!trimmed || trimmed.length > 64 || /\s/.test(trimmed)) {
        return null;
    }
    if (IPV4_REGEX.test(trimmed)) {
        return trimmed;
    }
    if (trimmed.includes(":") && /^[0-9a-fA-F:.]+$/.test(trimmed)) {
        return trimmed.toLowerCase();
    }
    return null;
}

function normalizeText(val, maxLen = 128) {
    if (val === null || val === undefined) {
        return null;
    }
    const trimmed = String(val).trim();
    if (!trimmed) {
        return null;
    }
    return trimmed.slice(0, maxLen);
}

function normalizeSn(val) {
    return normalizeText(val, 128);
}

/**
 * Look up a non-PPPoE ONU asset in `inventory_assets` by normalized MAC address
 * and return its `serial_number` if populated.
 *
 * @param {string|null|undefined} mac
 * @returns {Promise<string|null>}
 */
async function lookupOnuSnByMac(mac) {
    const normMac = normalizeMac(mac);
    if (!normMac) {
        return null;
    }
    const row = await R.getRow(
        `SELECT serial_number
         FROM inventory_assets
         WHERE UPPER(REPLACE(TRIM(mac_address), '-', ':')) = ?
           AND (device_type IS NULL OR device_type != ?)
           AND serial_number IS NOT NULL
           AND TRIM(serial_number) != ''
         ORDER BY id ASC`,
        [normMac, PPPOE_DEVICE_TYPE]
    );
    return row ? normalizeSn(row.serial_number) : null;
}

function parseOptionalCoord(val, type) {
    if (val === null || val === undefined || val === "") {
        return null;
    }
    const num = Number(val);
    if (!Number.isFinite(num)) {
        return null;
    }
    if (type === "lat" && (num < -90 || num > 90)) {
        return null;
    }
    if (type === "lng" && (num < -180 || num > 180)) {
        return null;
    }
    return num;
}

function getAssetRegionName(asset) {
    const cfg = safeParseJson(asset?.custom_json, {});
    const candidates = [asset?.warehouse_location, cfg.region, cfg.discovery_region];
    for (const c of candidates) {
        if (c && String(c).trim()) {
            return String(c).trim();
        }
    }
    return "default";
}

function getAssetPppoeUsername(asset) {
    const cfg = safeParseJson(asset?.custom_json, {});
    const candidate = cfg.pppoe_username || asset?.asset_code || "";
    return String(candidate).trim();
}

function buildStatusMessage(online, info = {}) {
    if (!online) {
        return "PPPoE Offline (absent from active report)";
    }
    const parts = ["PPPoE Online"];
    if (info.ip) parts.push(`IP: ${info.ip}`);
    if (info.uptime) parts.push(`Uptime: ${info.uptime}`);
    if (info.profile) parts.push(`Profile: ${info.profile}`);
    if (info.service) parts.push(`Service: ${info.service}`);
    return parts.join(" | ");
}

async function resolveDefaultUserId(explicitUserId = null) {
    if (explicitUserId) {
        return Number(explicitUserId);
    }
    const activeUser = await R.getCell("SELECT id FROM user WHERE active = 1 ORDER BY id ASC");
    if (activeUser) {
        return Number(activeUser);
    }
    const anyUser = await R.getCell("SELECT id FROM user ORDER BY id ASC");
    return anyUser ? Number(anyUser) : null;
}

async function ensurePppoeTag() {
    let row = await R.getRow("SELECT id, name, color FROM tag WHERE name = ?", [PPPOE_TAG_NAME]);
    if (!row) {
        row = await R.getRow(
            "SELECT id, name, color FROM tag WHERE LOWER(TRIM(name)) = LOWER(?)",
            [PPPOE_TAG_NAME]
        );
    }
    if (row) {
        return { id: Number(row.id), name: row.name, color: row.color };
    }
    const tagBean = R.dispense("tag");
    tagBean.name = PPPOE_TAG_NAME;
    tagBean.color = PPPOE_TAG_COLOR;
    await R.store(tagBean);
    log.info("pppoe", `Auto-created '${PPPOE_TAG_NAME}' tag (id=${tagBean.id})`);
    return { id: Number(tagBean.id), name: tagBean.name, color: tagBean.color };
}

async function attachMonitorTag(tagId, monitorId) {
    if (!tagId || !monitorId) return;
    const exists = await R.getCell(
        "SELECT 1 FROM monitor_tag WHERE tag_id = ? AND monitor_id = ?",
        [tagId, monitorId]
    );
    if (!exists) {
        await R.exec(
            "INSERT INTO monitor_tag (tag_id, monitor_id, value) VALUES (?, ?, ?)",
            [tagId, monitorId, null]
        );
    }
}

async function isMacAvailableForAsset(mac, excludeAssetId = null) {
    if (!mac) return false;
    const ownerId = await R.getCell(
        "SELECT id FROM inventory_assets WHERE mac_address = ?",
        [mac]
    );
    if (!ownerId) return true;
    return excludeAssetId != null && Number(ownerId) === Number(excludeAssetId);
}

/**
 * Record a passive UP or DOWN heartbeat for a PPPoE customer's push monitor.
 * Mirrors Uptime Kuma's `/api/push/:pushToken` heartbeat recording without
 * modifying any upstream code.
 *
 * @param {object} monitorBean RedBean monitor instance
 * @param {boolean} isOnline
 * @param {string} msg
 * @param {object|null} [io=null] Socket.IO server instance
 * @returns {Promise<object|null>} Saved heartbeat bean
 */
async function recordPassiveHeartbeat(monitorBean, isOnline, msg, io = null) {
    if (!monitorBean || !monitorBean.id) {
        return null;
    }

    const previousHeartbeat = await Monitor.getPreviousHeartbeat(monitorBean.id);
    const isFirstBeat = !previousHeartbeat;

    const bean = R.dispense("heartbeat");
    bean.time = R.isoDateTimeMillis(dayjs.utc());
    bean.monitor_id = monitorBean.id;
    bean.ping = null;
    bean.msg = msg || (isOnline ? "PPPoE Online" : "PPPoE Offline");
    bean.downCount = previousHeartbeat?.downCount || 0;

    if (previousHeartbeat) {
        bean.duration = Math.max(0, dayjs(bean.time).diff(dayjs(previousHeartbeat.time), "second"));
    }

    if (await Monitor.isUnderMaintenance(monitorBean.id)) {
        bean.msg = "Monitor under maintenance";
        bean.status = MAINTENANCE;
    } else {
        bean.status = isOnline ? UP : DOWN;
    }

    try {
        const uptimeCalculator = await UptimeCalculator.getUptimeCalculator(monitorBean.id);
        const endTimeDayjs = await uptimeCalculator.update(bean.status, null);
        bean.end_time = R.isoDateTimeMillis(endTimeDayjs);
    } catch (calcErr) {
        log.debug("pppoe", `UptimeCalculator update skipped for monitor ${monitorBean.id}: ${calcErr.message}`);
    }

    bean.important = Monitor.isImportantBeat(isFirstBeat, previousHeartbeat?.status, bean.status);
    await R.store(bean);

    if (io && monitorBean.user_id) {
        try {
            io.to(monitorBean.user_id).emit("heartbeat", bean.toJSON());
            Monitor.sendStats(io, monitorBean.id, monitorBean.user_id);
        } catch (emitErr) {
            log.debug("pppoe", `Socket heartbeat emit skipped for monitor ${monitorBean.id}: ${emitErr.message}`);
        }
    }

    return bean;
}

class PppoeCustomerService {
    /**
     * Find an existing PPPoE customer asset by (region, username) — case-insensitive.
     *
     * @param {string} region
     * @param {string} username
     * @returns {Promise<object|null>}
     */
    static async findByRegionAndUsername(region, username) {
        const targetRegion = String(region || "default").trim().toLowerCase();
        const targetUser = String(username || "").trim().toLowerCase();
        if (!targetUser) return null;

        const candidates = await R.getAll(
            "SELECT * FROM inventory_assets WHERE device_type = ? ORDER BY id ASC",
            [PPPOE_DEVICE_TYPE]
        );
        for (const row of candidates) {
            const rowRegion = getAssetRegionName(row).toLowerCase();
            const rowUser = getAssetPppoeUsername(row).toLowerCase();
            if (rowRegion === targetRegion && rowUser === targetUser) {
                return row;
            }
        }
        return null;
    }

    /**
     * Idempotently upsert a single PPPoE customer into `inventory_assets` and its linked
     * passive `push` monitor, sync tags (`PPPoE` + Region + optional extra tags), sync
     * default status page `X NET`, and record its online/offline heartbeat.
     *
     * Never accepts or persists passwords/secrets.
     *
     * @param {object} entry
     * @param {object} [options]
     * @returns {Promise<{ assetId: number, monitorId: number|null, created: boolean, monitorCreated: boolean, online: boolean }>}
     */
    static async upsertPppoeCustomer(entry, options = {}) {
        const username = normalizeText(entry.username ?? entry.name, 128);
        if (!username) {
            throw new Error("PPPoE customer username is required.");
        }

        const rawRegion = normalizeText(entry.region, 128) || "default";
        const region = rawRegion;
        const ip = normalizeIp(entry.ip ?? entry.address);
        const mac = normalizeMac(entry.mac ?? entry.caller_id ?? entry["caller-id"] ?? entry.callerId);
        const explicitSn = normalizeSn(entry.sn ?? entry.serial_number ?? entry.serialNumber);
        const profile = normalizeText(entry.profile ?? entry.plan, 128);
        const service = normalizeText(entry.service, 128);
        const uptime = normalizeText(entry.uptime, 64);
        const online = entry.online !== undefined ? Boolean(entry.online) : true;
        const now = options.now || R.isoDateTime();
        const explicitLat = parseOptionalCoord(entry.latitude, "lat");
        const explicitLng = parseOptionalCoord(entry.longitude, "lng");

        const pppoeTag = await ensurePppoeTag();
        const regionTag = region.toLowerCase() !== "default"
            ? await RegionTagService.ensureRegionTag(region)
            : null;

        const extraTagNames = Array.isArray(options.extraTagNames) ? options.extraTagNames : [];
        const extraTagIds = Array.isArray(options.extraTagIds) ? options.extraTagIds.map(Number).filter(Boolean) : [];

        const existing = await PppoeCustomerService.findByRegionAndUsername(region, username);
        let assetId;
        let created = false;
        let finalLat = explicitLat;
        let finalLng = explicitLng;
        let currentMonitorId = existing?.current_monitor_id ? Number(existing.current_monitor_id) : null;

        // Resolve desired tag IDs & tag names (preserving any existing manual/TEST-DATA tags)
        const prevCfg = safeParseJson(existing?.custom_json, {});
        const prevTags = safeParseJson(existing?.tags_json, []);

        // SN resolution priority:
        //   1. Explicit sn / serial_number from report (e.g. TR-069 or test fixture)
        //   2. Auto-matched ONU asset serial_number by normalized MAC (caller-id)
        //   3. Existing serial_number on update (or null if unmatched new customer)
        const effectiveMacForSn = mac || normalizeMac(prevCfg.pppoe_caller_id) || normalizeMac(existing?.mac_address);
        let resolvedSn = explicitSn;
        if (!resolvedSn && effectiveMacForSn) {
            resolvedSn = await lookupOnuSnByMac(effectiveMacForSn);
        }
        if (!resolvedSn && existing?.serial_number) {
            resolvedSn = normalizeSn(existing.serial_number);
        }

        const mergedTagIds = Array.isArray(prevCfg.tag_ids)
            ? prevCfg.tag_ids.map(Number).filter((id) => Number.isFinite(id) && id > 0)
            : [];
        for (const tId of [regionTag?.id, pppoeTag.id, ...extraTagIds]) {
            if (tId && !mergedTagIds.includes(Number(tId))) {
                mergedTagIds.push(Number(tId));
            }
        }

        const mergedTagNames = Array.isArray(prevTags) ? [...prevTags] : [];
        for (const tName of [regionTag?.name, pppoeTag.name, ...extraTagNames]) {
            if (tName && !mergedTagNames.some((n) => String(n).trim().toLowerCase() === tName.toLowerCase())) {
                mergedTagNames.push(tName);
            }
        }

        const nextCfg = {
            ...prevCfg,
            device_type: PPPOE_DEVICE_TYPE,
            monitor_type: "push",
            pppoe_username: username,
            hostname: ip || prevCfg.hostname || "",
            last_known_ip: ip || prevCfg.last_known_ip || "",
            pppoe_caller_id: mac || prevCfg.pppoe_caller_id || null,
            pppoe_sn: resolvedSn || null,
            pppoe_profile: profile !== null ? profile : (prevCfg.pppoe_profile ?? null),
            pppoe_service: service !== null ? service : (prevCfg.pppoe_service ?? null),
            pppoe_uptime: online ? (uptime || prevCfg.pppoe_uptime || null) : null,
            pppoe_online: online,
            discovery_online: online,
            region: region !== "default" ? region : (prevCfg.region || null),
            discovery_region: region,
            last_seen_at: online ? now : (prevCfg.last_seen_at || now),
            tag_ids: mergedTagIds,
        };
        if (regionTag) {
            nextCfg.auto_region_tag_id = regionTag.id;
            nextCfg.auto_region_tag_name = regionTag.name;
        }
        if (options.testDataTag) {
            nextCfg.test_data_tag = options.testDataTag;
        }
        if (options.source) {
            nextCfg.source = String(options.source).slice(0, 64);
        }
        if (options.sourceIp) {
            nextCfg.reporter_ip = String(options.sourceIp).slice(0, 64);
        }
        // Strictly ensure no password/secret keys are ever stored in custom_json
        delete nextCfg.password;
        delete nextCfg.secret;
        delete nextCfg.pppoe_password;

        if (!existing) {
            // Keep inventory_assets.mac_address = null for pppoe_customer rows so physical ONUs
            // owning the same MAC never hit the UNIQUE(mac_address) constraint; caller-id MAC is
            // stored in custom_json.pppoe_caller_id and monitor_assets.mac_address.
            const bean = R.dispense("inventory_assets");
            bean.asset_code = username;
            bean.serial_number = resolvedSn || null;
            bean.mac_address = null;
            bean.device_model = profile ? `PPPoE (${profile})` : (service ? `PPPoE (${service})` : "PPPoE");
            bean.vendor = options.vendor || "PPPoE";
            bean.device_type = PPPOE_DEVICE_TYPE;
            bean.lifecycle_state = "inventory";
            bean.zone_id = null;
            bean.warehouse_location = region !== "default" ? region : null;
            bean.latitude = finalLat;
            bean.longitude = finalLng;
            bean.current_monitor_id = null;
            bean.notes = entry.notes || null;
            bean.tags_json = mergedTagNames.length > 0 ? JSON.stringify(mergedTagNames) : null;
            bean.custom_json = JSON.stringify(nextCfg);
            await R.store(bean);
            assetId = Number(bean.id);
            created = true;
        } else {
            assetId = Number(existing.id);
            // Preserve existing coordinates unless explicitly provided in entry
            if (finalLat === null && existing.latitude != null) {
                finalLat = Number(existing.latitude);
            }
            if (finalLng === null && existing.longitude != null) {
                finalLng = Number(existing.longitude);
            }
            const updatePayload = {
                asset_code: username,
                serial_number: resolvedSn || null,
                mac_address: null,
                device_model: profile ? `PPPoE (${profile})` : (existing.device_model || "PPPoE"),
                warehouse_location: region !== "default" ? region : existing.warehouse_location,
                latitude: finalLat,
                longitude: finalLng,
                tags_json: mergedTagNames.length > 0 ? JSON.stringify(mergedTagNames) : null,
                custom_json: JSON.stringify(nextCfg),
                updated_at: now,
            };
            await R.knex("inventory_assets").where("id", assetId).update(updatePayload);
        }

        // Step 2: Upsert linked passive push monitor so PPPoE customer appears in
        // sidebar monitor list, X NET status page region group, and /topology map.
        const userId = await resolveDefaultUserId(options.userId);
        let monitorBean = null;
        let monitorCreated = false;

        if (userId) {
            if (currentMonitorId) {
                monitorBean = await R.findOne("monitor", " id = ? ", [currentMonitorId]);
            }

            const effectiveIp = ip || nextCfg.last_known_ip || "";
            const effectiveUrl = effectiveIp ? `http://${effectiveIp}` : "https://";

            if (!monitorBean) {
                monitorBean = R.dispense("monitor");
                monitorBean.user_id = userId;
                monitorBean.type = "push";
                monitorBean.name = username;
                monitorBean.hostname = effectiveIp;
                monitorBean.url = effectiveUrl;
                monitorBean.push_token = crypto.randomBytes(10).toString("hex");
                monitorBean.interval = PPPOE_MONITOR_INTERVAL;
                monitorBean.retryInterval = PPPOE_MONITOR_INTERVAL;
                monitorBean.maxretries = 0;
                monitorBean.timeout = 10;
                monitorBean.resendInterval = 0;
                monitorBean.accepted_statuscodes_json = JSON.stringify(["200-299"]);
                monitorBean.active = 1;
                monitorBean.validate();
                await R.store(monitorBean);
                monitorCreated = true;

                const physicalData = extractPhysicalAssetData({
                    latitude: finalLat,
                    longitude: finalLng,
                    macAddress: mac || nextCfg.pppoe_caller_id,
                    district: region !== "default" ? region : null,
                    device_role: PPPOE_DEVICE_TYPE,
                    pppoe_username: username,
                });
                await insertMonitorAsset(monitorBean.id, physicalData);

                await R.exec(
                    "UPDATE inventory_assets SET current_monitor_id = ?, lifecycle_state = 'deployed', updated_at = ? WHERE id = ?",
                    [monitorBean.id, now, assetId]
                );
                currentMonitorId = Number(monitorBean.id);

                if (typeof options.startMonitor === "function") {
                    try {
                        await options.startMonitor(userId, monitorBean.id);
                    } catch (startErr) {
                        log.warn("pppoe", `startMonitor failed for PPPoE monitor ${monitorBean.id}: ${startErr.message}`);
                    }
                }
            } else {
                // Keep monitor metadata synced without overwriting user-edited coordinates
                let monitorChanged = false;
                if (monitorBean.name !== username) {
                    monitorBean.name = username;
                    monitorChanged = true;
                }
                if (effectiveIp && monitorBean.hostname !== effectiveIp) {
                    monitorBean.hostname = effectiveIp;
                    monitorBean.url = effectiveUrl;
                    monitorChanged = true;
                }
                if (monitorChanged) {
                    await R.store(monitorBean);
                }

                // Sync monitor_assets metadata (preserve existing lat/lng unless explicitly supplied)
                const maRow = await R.getRow(
                    "SELECT lat, lng FROM monitor_assets WHERE monitor_id = ?",
                    [monitorBean.id]
                );
                const targetLat = explicitLat !== null ? explicitLat : (maRow?.lat ?? finalLat);
                const targetLng = explicitLng !== null ? explicitLng : (maRow?.lng ?? finalLng);
                const effectiveMac = mac || nextCfg.pppoe_caller_id || null;
                if (maRow) {
                    await R.exec(
                        "UPDATE monitor_assets SET lat = ?, lng = ?, role = ?, mac_address = ?, district = ?, pppoe_username = ? WHERE monitor_id = ?",
                        [
                            targetLat,
                            targetLng,
                            PPPOE_DEVICE_TYPE,
                            effectiveMac,
                            region !== "default" ? region : null,
                            username,
                            monitorBean.id,
                        ]
                    );
                } else {
                    const physicalData = extractPhysicalAssetData({
                        latitude: targetLat,
                        longitude: targetLng,
                        macAddress: effectiveMac,
                        district: region !== "default" ? region : null,
                        device_role: PPPOE_DEVICE_TYPE,
                        pppoe_username: username,
                    });
                    await insertMonitorAsset(monitorBean.id, physicalData);
                }

                if (existing && existing.lifecycle_state !== "deployed") {
                    await R.exec(
                        "UPDATE inventory_assets SET lifecycle_state = 'deployed', updated_at = ? WHERE id = ?",
                        [now, assetId]
                    );
                }
            }

            // Ensure tags on monitor: PPPoE + Region + any extra tags (e.g. TEST-DATA)
            await attachMonitorTag(pppoeTag.id, monitorBean.id);
            if (regionTag) {
                await attachMonitorTag(regionTag.id, monitorBean.id);
            }
            for (const tId of extraTagIds) {
                await attachMonitorTag(tId, monitorBean.id);
            }

            // Ensure monitor is listed in X NET status page under its region group
            const freshAsset = await R.getRow("SELECT * FROM inventory_assets WHERE id = ?", [assetId]);
            await StatusPageService.syncDeployedMonitorToDefaultStatusPage(monitorBean.id, freshAsset);

            // Record online/offline heartbeat driven by report
            const beatMsg = buildStatusMessage(online, {
                ip: effectiveIp,
                uptime: nextCfg.pppoe_uptime,
                profile: nextCfg.pppoe_profile,
                service: nextCfg.pppoe_service,
            });
            await recordPassiveHeartbeat(monitorBean, online, beatMsg, options.io || null);
        }

        return {
            assetId,
            monitorId: currentMonitorId,
            created,
            monitorCreated,
            online,
        };
    }

    /**
     * Ingest a MikroTik `/ppp/active` report array for a region.
     *   - Upserts each reported online customer keyed by (region, username).
     *   - Marks any existing PPPoE customer in the same region that is absent
     *     from this report as offline (unless `options.fullSnapshot === false`).
     *
     * @param {string} region
     * @param {Array<object>} rawPppoeList
     * @param {object} [options]
     * @returns {Promise<object>}
     */
    static async ingestReport(region, rawPppoeList, options = {}) {
        if (!Array.isArray(rawPppoeList)) {
            throw new Error("Payload 'pppoe' must be an array.");
        }
        if (rawPppoeList.length > MAX_PPPOE_PER_REPORT) {
            throw new Error(`Too many PPPoE sessions in a single report (max ${MAX_PPPOE_PER_REPORT}).`);
        }

        const normalizedRegion = normalizeText(region, 128) || "default";
        const fullSnapshot = options.fullSnapshot !== false;
        const now = R.isoDateTime();

        const dedupByUser = new Map();
        const invalidDetails = [];

        for (let i = 0; i < rawPppoeList.length; i++) {
            const item = rawPppoeList[i];
            if (!item || typeof item !== "object") {
                invalidDetails.push({ index: i, reason: "PPPoE entry must be an object" });
                continue;
            }
            const username = normalizeText(item.name ?? item.username, 128);
            if (!username) {
                invalidDetails.push({ index: i, reason: "Missing PPPoE username ('name')" });
                continue;
            }
            const key = username.toLowerCase();
            dedupByUser.set(key, {
                region: normalizedRegion,
                username,
                ip: item.address ?? item.ip ?? null,
                mac: item["caller-id"] ?? item.caller_id ?? item.callerId ?? item.mac ?? null,
                sn: item.sn ?? item.serial_number ?? item.serialNumber ?? null,
                profile: item.profile ?? item.plan ?? null,
                service: item.service ?? null,
                uptime: item.uptime ?? null,
                online: true,
            });
        }

        const stats = {
            region: normalizedRegion,
            received: rawPppoeList.length,
            online: 0,
            created: 0,
            updated: 0,
            markedOffline: 0,
            invalid: invalidDetails.length,
            invalidDetails: invalidDetails.slice(0, 50),
            monitorIds: [],
        };

        // 1. Upsert every active PPPoE customer in this report
        for (const entry of dedupByUser.values()) {
            const res = await PppoeCustomerService.upsertPppoeCustomer(entry, {
                userId: options.userId || null,
                now,
                io: options.io || null,
                startMonitor: options.startMonitor || null,
                source: options.source || null,
                sourceIp: options.sourceIp || null,
            });
            stats.online++;
            if (res.created) {
                stats.created++;
            } else {
                stats.updated++;
            }
            if (res.monitorId) {
                stats.monitorIds.push(res.monitorId);
            }
        }

        // 2. Mark unseen PPPoE customers in the same region offline
        if (fullSnapshot) {
            const regionLower = normalizedRegion.toLowerCase();
            const existingRegionPppoe = await R.getAll(
                "SELECT * FROM inventory_assets WHERE device_type = ? ORDER BY id ASC",
                [PPPOE_DEVICE_TYPE]
            );

            for (const asset of existingRegionPppoe) {
                const assetRegion = getAssetRegionName(asset).toLowerCase();
                if (assetRegion !== regionLower) {
                    continue;
                }
                const assetUser = getAssetPppoeUsername(asset).toLowerCase();
                if (!assetUser || dedupByUser.has(assetUser)) {
                    continue;
                }

                const cfg = safeParseJson(asset.custom_json, {});
                // Skip test fixtures during real MikroTik region reports unless explicitly matched?
                // Wait: test fixtures in Brookside should not be corrupted or stay consistent;
                // only mark offline if currently online or monitor status is not already DOWN.
                const wasOnline = cfg.pppoe_online !== false;
                if (wasOnline || cfg.discovery_online === true) {
                    cfg.pppoe_online = false;
                    cfg.discovery_online = false;
                    cfg.pppoe_uptime = null;
                    await R.knex("inventory_assets").where("id", asset.id).update({
                        custom_json: JSON.stringify(cfg),
                        updated_at: now,
                    });
                }

                if (asset.current_monitor_id) {
                    const monitorBean = await R.findOne("monitor", " id = ? ", [asset.current_monitor_id]);
                    if (monitorBean) {
                        const prevBeat = await Monitor.getPreviousHeartbeat(monitorBean.id);
                        if (!prevBeat || prevBeat.status !== DOWN) {
                            await recordPassiveHeartbeat(
                                monitorBean,
                                false,
                                buildStatusMessage(false),
                                options.io || null
                            );
                        }
                        stats.monitorIds.push(Number(monitorBean.id));
                    }
                }
                if (wasOnline) {
                    stats.markedOffline++;
                }
            }
        }

        apicache.clear();
        log.info(
            "pppoe",
            `[PPPoE] region=${normalizedRegion} received=${stats.received} online=${stats.online} created=${stats.created} updated=${stats.updated} markedOffline=${stats.markedOffline} invalid=${stats.invalid}`
        );

        return stats;
    }
}

PppoeCustomerService.PPPOE_DEVICE_TYPE = PPPOE_DEVICE_TYPE;
PppoeCustomerService.PPPOE_TAG_NAME = PPPOE_TAG_NAME;
PppoeCustomerService.PPPOE_TAG_COLOR = PPPOE_TAG_COLOR;
PppoeCustomerService.PPPOE_MONITOR_INTERVAL = PPPOE_MONITOR_INTERVAL;
PppoeCustomerService.ensurePppoeTag = ensurePppoeTag;
PppoeCustomerService.recordPassiveHeartbeat = recordPassiveHeartbeat;
PppoeCustomerService.lookupOnuSnByMac = lookupOnuSnByMac;

module.exports = PppoeCustomerService;
