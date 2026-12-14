/**
 * DiscoveryService.js
 * ============================================================
 * X-NET EMS — ONU Auto-Discovery & Pending Review Service
 *
 * Receives host scan reports (IP + MAC + Region) from MikroTik RouterOS scripts:
 *   1. Verifies shared secret (XNET_DISCOVERY_SECRET env or DB setting xnetDiscoverySecret).
 *   2. Matches against inventory_assets:
 *      - Known MAC + matching IP -> updates last_seen_at & discovery_online; pushes UP heartbeat if deployed.
 *      - Conflict: same IP different MAC OR same MAC different IP -> flags `mac_changed` (换机提醒) in discovered_assets for manual review (never auto-overwrites).
 *      - Ignored device (`status='ignored'`) -> stays ignored, never auto-ledgers.
 *      - Conflict-free new Hotspot ONU (neither IP nor MAC owned) -> auto-creates inventory_assets record (`lifecycle_state='inventory'`, region, IP, MAC, region tag, online/last_seen_at), WITHOUT auto-creating a monitor (deployment remains manual).
 *   3. Provides startup backfill (`autoLedgerPendingNewDevices`) for pre-existing pending new_device rows, plus admin review actions for conflicts/ignored items.
 */

const crypto = require("crypto");
const { R } = require("redbean-node");
const { Settings } = require("../settings");
const { log } = require("../../src/util");
const RegionTagService = require("./RegionTagService");
const PppoeCustomerService = require("./PppoeCustomerService");
const DiscoveryHeartbeatService = require("./DiscoveryHeartbeatService");

const SETTING_SECRET_KEY = "xnetDiscoverySecret";
const MAX_HOSTS_PER_REPORT = 2000;
const MAC_REGEX = /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/;
const IPV4_REGEX = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

/**
 * Normalize MAC address to uppercase colon-separated form (AA:BB:CC:DD:EE:FF).
 * @param {string|null|undefined} mac
 * @returns {string|null}
 */
function normalizeMac(mac) {
    if (mac === null || mac === undefined) {
        return null;
    }
    const trimmed = String(mac).trim();
    if (!trimmed) {
        return null;
    }
    return trimmed.toUpperCase().replace(/-/g, ":");
}

/**
 * Safely parse JSON string or object into a plain object.
 * @param {*} raw
 * @returns {object}
 */
function safeParseJson(raw) {
    if (!raw) {
        return {};
    }
    if (typeof raw === "object") {
        return { ...raw };
    }
    try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
        return {};
    }
}

/**
 * Extract a bare IPv4 address from a string or URL (e.g. "172.16.10.20" or "http://172.16.10.20:80").
 * @param {string|null|undefined} val
 * @returns {string|null}
 */
function extractIpv4(val) {
    if (!val || typeof val !== "string") {
        return null;
    }
    const trimmed = val.trim();
    if (IPV4_REGEX.test(trimmed)) {
        return trimmed;
    }
    const match = trimmed.match(/^(?:https?:\/\/)?(\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?(?:\/.*)?$/i);
    if (match && IPV4_REGEX.test(match[1])) {
        return match[1];
    }
    return null;
}

/**
 * Validate reported IP string (IPv4 or IPv6 without whitespace).
 * @param {string|null|undefined} val
 * @returns {string|null}
 */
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
    // Basic IPv6 check (contains ':' and only hex/colon/dot)
    if (trimmed.includes(":") && /^[0-9a-fA-F:.]+$/.test(trimmed)) {
        return trimmed.toLowerCase();
    }
    return null;
}

/**
 * Timing-safe string comparison using SHA-256 digests so length differences never leak.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function timingSafeEqualStr(a, b) {
    const hashA = crypto.createHash("sha256").update(String(a)).digest();
    const hashB = crypto.createHash("sha256").update(String(b)).digest();
    return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Resolve discovered region name against existing Group Monitors (type='group') and Tags
 * so confirmed inventory assets automatically populate group_id, tag_ids, zone_id, and region text.
 *
 * @param {import("knex").Knex.Transaction} trx
 * @param {string|null|undefined} regionName
 * @returns {Promise<{ region: string|null, groupId: number|null, tagId: number|null }>}
 */
async function resolveRegionLinks(trx, regionName) {
    const region = regionName ? String(regionName).trim() : "";
    if (!region || region.toLowerCase() === "default") {
        return { region: null, groupId: null, tagId: null };
    }

    const lower = region.toLowerCase();
    let groupId = null;
    let tagId = null;

    try {
        const groups = await trx("monitor").select("id", "name").where("type", "group");
        const matchedGroup = groups.find((g) => g.name && String(g.name).trim().toLowerCase() === lower);
        if (matchedGroup) {
            groupId = matchedGroup.id;
        }
    } catch (e) {
        log.debug("discovery", `Group lookup skipped for region='${region}': ${e.message}`);
    }

    try {
        const tags = await trx("tag").select("id", "name");
        const matchedTag = tags.find((t) => t.name && String(t.name).trim().toLowerCase() === lower);
        if (matchedTag) {
            tagId = matchedTag.id;
        }
    } catch (e) {
        log.debug("discovery", `Tag lookup skipped for region='${region}': ${e.message}`);
    }

    return { region, groupId, tagId };
}

class DiscoveryService {
    /**
     * Resolve active shared secret configuration (env var takes precedence over DB setting).
     * @returns {Promise<{ configured: boolean, source: "env"|"db"|"none", secret: string|null }>}
     */
    static async getSecretConfig() {
        const envSecret = (process.env.XNET_DISCOVERY_SECRET || "").trim();
        if (envSecret) {
            return { configured: true, source: "env", secret: envSecret };
        }
        const dbSecret = await Settings.get(SETTING_SECRET_KEY);
        if (typeof dbSecret === "string" && dbSecret.trim()) {
            return { configured: true, source: "db", secret: dbSecret.trim() };
        }
        return { configured: false, source: "none", secret: null };
    }

    /**
     * Verify shared secret supplied by MikroTik webhook request.
     * Fails closed if no secret is configured.
     *
     * @param {string|null|undefined} providedSecret
     * @returns {Promise<{ ok: boolean, status: number, msg?: string }>}
     */
    static async verifySecret(providedSecret) {
        const cfg = await this.getSecretConfig();
        if (!cfg.configured || !cfg.secret) {
            return {
                ok: false,
                status: 503,
                msg: "Discovery shared secret is not configured. Set XNET_DISCOVERY_SECRET or generate one in Inventory Center.",
            };
        }
        if (!providedSecret || typeof providedSecret !== "string" || !providedSecret.trim()) {
            return {
                ok: false,
                status: 401,
                msg: "Missing discovery shared secret.",
            };
        }
        if (!timingSafeEqualStr(providedSecret.trim(), cfg.secret)) {
            return {
                ok: false,
                status: 401,
                msg: "Invalid discovery shared secret.",
            };
        }
        return { ok: true, status: 200 };
    }

    /**
     * Return secret info for authenticated admin UI.
     * Env-configured secret is masked; DB-configured secret is returned so admin can copy into MikroTik.
     */
    static async getClientSecretInfo() {
        const cfg = await this.getSecretConfig();
        if (cfg.source === "env") {
            const tail = cfg.secret.length > 4 ? cfg.secret.slice(-4) : "****";
            return {
                configured: true,
                source: "env",
                secret: null,
                maskedSecret: `••••••••${tail}`,
            };
        }
        if (cfg.source === "db") {
            return {
                configured: true,
                source: "db",
                secret: cfg.secret,
                maskedSecret: null,
            };
        }
        return {
            configured: false,
            source: "none",
            secret: null,
            maskedSecret: null,
        };
    }

    /**
     * Generate & store a new random shared secret in DB settings (unless env override is active).
     */
    static async rotateSecret() {
        const envSecret = (process.env.XNET_DISCOVERY_SECRET || "").trim();
        if (envSecret) {
            throw new Error("XNET_DISCOVERY_SECRET environment variable is active; update it in your deployment environment instead.");
        }
        const newSecret = crypto.randomBytes(24).toString("hex");
        await Settings.set(SETTING_SECRET_KEY, newSecret, "xnet");
        return {
            configured: true,
            source: "db",
            secret: newSecret,
        };
    }

    /**
     * Ingest a discovery scan payload from MikroTik.
     *
     * Expected payload:
     * {
     *   region: "Area-A",
     *   full_snapshot?: boolean,
     *   hosts: [ { ip: "172.16.10.25", mac: "AA:BB:CC:DD:EE:FF", ... } ]
     * }
     *
     * @param {object} payload
     * @param {string|null} [sourceIp=null]
     * @param {{ io?: object|null, userId?: number|null, startMonitor?: Function|null }} [options={}]
     * @returns {Promise<object>}
     */
    static async ingestReport(payload, sourceIp = null, options = {}) {
        if (!payload || typeof payload !== "object") {
            throw new Error("Invalid JSON body.");
        }

        const rawRegion = String(payload.region || payload.zone || payload.area || "").trim();
        const region = (rawRegion || "default").slice(0, 128);
        const fullSnapshot = Boolean(payload.full_snapshot || payload.fullSnapshot);
        const hasPppoe = Array.isArray(payload.pppoe);

        if (payload.pppoe !== undefined && !Array.isArray(payload.pppoe)) {
            throw new Error("Payload 'pppoe' must be an array.");
        }

        let rawHosts = payload.hosts || payload.devices || payload.items;
        if (!rawHosts && (payload.ip || payload.mac)) {
            rawHosts = [{ ip: payload.ip, mac: payload.mac, comment: payload.comment }];
        }
        if (rawHosts === undefined && hasPppoe) {
            rawHosts = [];
        }
        if (!Array.isArray(rawHosts)) {
            throw new Error("Payload must include a 'hosts' array.");
        }
        if (rawHosts.length > MAX_HOSTS_PER_REPORT) {
            throw new Error(`Too many hosts in a single report (max ${MAX_HOSTS_PER_REPORT}).`);
        }

        const dedupByMac = new Map();
        const invalidDetails = [];

        for (let i = 0; i < rawHosts.length; i++) {
            const item = rawHosts[i];
            if (!item || typeof item !== "object") {
                invalidDetails.push({ index: i, reason: "Host entry must be an object" });
                continue;
            }
            const mac = normalizeMac(item.mac || item.mac_address);
            const ip = normalizeIp(item.ip || item.ip_address || item.address);
            if (!mac || !MAC_REGEX.test(mac)) {
                invalidDetails.push({ index: i, ip: item.ip || "", mac: item.mac || "", reason: "Invalid or missing MAC address" });
                continue;
            }
            if (!ip) {
                invalidDetails.push({ index: i, ip: item.ip || "", mac, reason: "Invalid or missing IP address" });
                continue;
            }

            const meta = {};
            if (item.interface) meta.interface = String(item.interface).slice(0, 64);
            if (item.comment) meta.comment = String(item.comment).slice(0, 255);
            if (item.uptime) meta.uptime = String(item.uptime).slice(0, 64);
            if (item.server) meta.server = String(item.server).slice(0, 64);
            if (payload.source) meta.source = String(payload.source).slice(0, 64);
            if (sourceIp) meta.reporter_ip = String(sourceIp).slice(0, 64);

            dedupByMac.set(mac, { ip, mac, meta });
        }

        const now = options.now ? String(options.now) : R.isoDateTime();
        const stats = {
            region,
            received: rawHosts.length,
            matched: 0,
            newDevices: 0,
            autoCreated: 0,
            macChanged: 0,
            ignored: 0,
            invalid: invalidDetails.length,
            invalidDetails: invalidDetails.slice(0, 50),
            heartbeatsUpdated: 0,
            convertedMonitors: 0,
            updatedMonitorIds: [],
        };

        const matchedDeployedOnus = [];
        const autoCreatedAssetIds = [];

        await R.knex.transaction(async (trx) => {
            const allAssets = await trx("inventory_assets").select(
                "id",
                "asset_code",
                "mac_address",
                "device_type",
                "lifecycle_state",
                "warehouse_location",
                "current_monitor_id",
                "custom_json"
            );

            // Exclude PPPoE customer ledger rows from ONU MAC/IP matching
            const onuAssets = allAssets.filter((a) => a.device_type !== PppoeCustomerService.PPPOE_DEVICE_TYPE);

            const assetByMac = new Map();
            const assetByIp = new Map();
            const assetByRegionAndIp = new Map();

            for (const asset of onuAssets) {
                const normMac = normalizeMac(asset.mac_address);
                if (normMac && !assetByMac.has(normMac)) {
                    assetByMac.set(normMac, asset);
                }

                // Only match IP ownership against non-retired assets
                if (asset.lifecycle_state !== "retired") {
                    const cfg = safeParseJson(asset.custom_json);
                    const candidateIps = [
                        extractIpv4(asset.asset_code),
                        extractIpv4(cfg.last_known_ip),
                        extractIpv4(cfg.hostname),
                    ].filter(Boolean);

                    const assetRegion = String(asset.warehouse_location || cfg.region || cfg.discovery_region || "").trim().toLowerCase() || "default";

                    for (const cip of candidateIps) {
                        const regionIpKey = `${assetRegion}|${cip}`;
                        if (!assetByIp.has(regionIpKey)) {
                            assetByIp.set(regionIpKey, asset);
                        }
                        if (!normMac && assetRegion !== "default") {
                            if (!assetByRegionAndIp.has(regionIpKey)) {
                                assetByRegionAndIp.set(regionIpKey, asset);
                            }
                        }
                    }
                }
            }

            const incomingMacs = Array.from(dedupByMac.keys());
            const existingDiscRows = incomingMacs.length > 0
                ? await trx("discovered_assets").whereIn("mac_address", incomingMacs)
                : [];
            const discByMac = new Map(existingDiscRows.map((row) => [row.mac_address, row]));

            const regionLower = region.toLowerCase();

            for (const { ip, mac, meta } of dedupByMac.values()) {
                let matchedAsset = assetByMac.get(mac);
                // Fallback: match by (region + management IP) ONLY for ONU assets that have no MAC recorded yet
                if (!matchedAsset && regionLower !== "default") {
                    matchedAsset = assetByRegionAndIp.get(`${regionLower}|${ip}`) || null;
                }
                const ipOwner = assetByIp.get(`${regionLower}|${ip}`) || assetByIp.get(`default|${ip}`);
                const existingDisc = discByMac.get(mac);
                const metaJson = Object.keys(meta).length > 0 ? JSON.stringify(meta) : null;

                if (matchedAsset) {
                    const cfg = safeParseJson(matchedAsset.custom_json);
                    const existingIps = [
                        extractIpv4(matchedAsset.asset_code),
                        extractIpv4(cfg.last_known_ip),
                        extractIpv4(cfg.hostname),
                    ].filter(Boolean);

                    // Conflict check:
                    //   (a) Known MAC appeared on an IP owned by a DIFFERENT asset, OR
                    //   (b) Known MAC already has recorded IP(s) and appeared on a DIFFERENT IP (同 MAC 不同 IP)
                    const conflictWithOtherIpOwner = Boolean(ipOwner && ipOwner.id !== matchedAsset.id);
                    const sameMacDifferentIp = Boolean(
                        matchedAsset.mac_address && existingIps.length > 0 && !existingIps.includes(ip)
                    );

                    if (conflictWithOtherIpOwner || sameMacDifferentIp) {
                        const conflictAsset = conflictWithOtherIpOwner ? ipOwner : matchedAsset;
                        const keepIgnored = existingDisc
                            && existingDisc.status === "ignored"
                            && existingDisc.change_type === "mac_changed"
                            && existingDisc.ip_address === ip
                            && existingDisc.previous_asset_id === conflictAsset.id;

                        if (existingDisc) {
                            await trx("discovered_assets").where("id", existingDisc.id).update({
                                ip_address: ip,
                                region,
                                status: keepIgnored ? "ignored" : "pending",
                                change_type: "mac_changed",
                                previous_asset_id: conflictAsset.id,
                                previous_mac: normalizeMac(conflictAsset.mac_address),
                                last_seen_at: now,
                                seen_count: Number(existingDisc.seen_count || 0) + 1,
                                raw_meta_json: metaJson,
                            });
                        } else {
                            await trx("discovered_assets").insert({
                                mac_address: mac,
                                ip_address: ip,
                                region,
                                status: "pending",
                                change_type: "mac_changed",
                                previous_asset_id: conflictAsset.id,
                                previous_mac: normalizeMac(conflictAsset.mac_address),
                                confirmed_asset_id: null,
                                first_seen_at: now,
                                last_seen_at: now,
                                seen_count: 1,
                                raw_meta_json: metaJson,
                            });
                        }
                        if (keepIgnored) {
                            stats.ignored++;
                        } else {
                            stats.macChanged++;
                        }
                        continue;
                    }

                    // Existing inventory asset (no conflict): update last_seen_at & online status in custom_json
                    cfg.last_seen_at = now;
                    cfg.discovery_online = true;
                    cfg.discovery_region = region;
                    if (!cfg.region && region !== "default") {
                        cfg.region = region;
                    }
                    cfg.last_known_ip = ip;

                    const updateFields = {
                        custom_json: JSON.stringify(cfg),
                        updated_at: now,
                    };
                    if (!matchedAsset.warehouse_location && region !== "default") {
                        updateFields.warehouse_location = region;
                    }
                    await trx("inventory_assets").where("id", matchedAsset.id).update(updateFields);
                    stats.matched++;

                    if (matchedAsset.lifecycle_state === "deployed" && matchedAsset.current_monitor_id) {
                        matchedDeployedOnus.push({ asset: matchedAsset, ip, mac, region });
                    }

                    if (existingDisc && existingDisc.status === "pending") {
                        // Already in formal inventory — auto-close stale pending item
                        await trx("discovered_assets").where("id", existingDisc.id).update({
                            ip_address: ip,
                            region,
                            status: "confirmed",
                            confirmed_asset_id: matchedAsset.id,
                            last_seen_at: now,
                            seen_count: Number(existingDisc.seen_count || 0) + 1,
                            raw_meta_json: metaJson,
                        });
                    }
                    continue;
                }

                // Unknown MAC -> check if IP belongs to an existing asset (same IP, different MAC => 换机提醒)
                if (ipOwner) {
                    const keepIgnored = existingDisc
                        && existingDisc.status === "ignored"
                        && existingDisc.change_type === "mac_changed"
                        && existingDisc.ip_address === ip
                        && existingDisc.previous_asset_id === ipOwner.id;

                    if (existingDisc) {
                        await trx("discovered_assets").where("id", existingDisc.id).update({
                            ip_address: ip,
                            region,
                            status: keepIgnored ? "ignored" : "pending",
                            change_type: "mac_changed",
                            previous_asset_id: ipOwner.id,
                            previous_mac: normalizeMac(ipOwner.mac_address),
                            last_seen_at: now,
                            seen_count: Number(existingDisc.seen_count || 0) + 1,
                            raw_meta_json: metaJson,
                        });
                    } else {
                        await trx("discovered_assets").insert({
                            mac_address: mac,
                            ip_address: ip,
                            region,
                            status: "pending",
                            change_type: "mac_changed",
                            previous_asset_id: ipOwner.id,
                            previous_mac: normalizeMac(ipOwner.mac_address),
                            confirmed_asset_id: null,
                            first_seen_at: now,
                            last_seen_at: now,
                            seen_count: 1,
                            raw_meta_json: metaJson,
                        });
                    }

                    if (keepIgnored) {
                        stats.ignored++;
                    } else {
                        stats.macChanged++;
                    }
                    continue;
                }

                // Brand-new MAC on an unowned IP:
                //   - If previously ignored -> keep ignored, never auto-ledger.
                //   - Otherwise (no conflict) -> auto-ledger into inventory_assets as in-stock (`inventory`),
                //     WITHOUT auto-creating a monitor (monitor deployment remains manual).
                if (existingDisc && existingDisc.status === "ignored") {
                    await trx("discovered_assets").where("id", existingDisc.id).update({
                        ip_address: ip,
                        region,
                        status: "ignored",
                        change_type: "new_device",
                        previous_asset_id: null,
                        previous_mac: null,
                        last_seen_at: now,
                        seen_count: Number(existingDisc.seen_count || 0) + 1,
                        raw_meta_json: metaJson,
                    });
                    stats.ignored++;
                    continue;
                }

                const resolvedRegion = await resolveRegionLinks(trx, region);
                const customObj = {
                    monitor_type: "ping",
                    hostname: ip,
                    last_known_ip: ip,
                    region: resolvedRegion.region,
                    discovery_region: resolvedRegion.region || region,
                    group_id: resolvedRegion.groupId,
                    tag_ids: resolvedRegion.tagId ? [resolvedRegion.tagId] : [],
                    last_seen_at: now,
                    discovery_online: true,
                    auto_ledger: true,
                    notes: "",
                };

                const insertPayload = {
                    asset_code: ip,
                    serial_number: null,
                    mac_address: mac,
                    device_model: null,
                    vendor: null,
                    device_type: "standard",
                    lifecycle_state: "inventory",
                    zone_id: resolvedRegion.groupId,
                    warehouse_location: resolvedRegion.region,
                    current_monitor_id: null,
                    purchase_date: null,
                    warranty_expiry: null,
                    notes: null,
                    tags_json: null,
                    custom_json: JSON.stringify(customObj),
                    created_at: now,
                    updated_at: now,
                };

                const insertedIds = await trx("inventory_assets").insert(insertPayload);
                const rawId = Array.isArray(insertedIds) ? insertedIds[0] : insertedIds;
                const newAssetId = typeof rawId === "object" && rawId !== null ? rawId.id : Number(rawId);

                await trx("inventory_asset_audit_log").insert({
                    inventory_asset_id: newAssetId,
                    action: "discovery_auto_ledger",
                    before: null,
                    after: JSON.stringify({ id: newAssetId, ...insertPayload }),
                    operator: "system",
                    ip: sourceIp || null,
                });

                if (existingDisc) {
                    await trx("discovered_assets").where("id", existingDisc.id).update({
                        ip_address: ip,
                        region,
                        status: "confirmed",
                        change_type: "new_device",
                        previous_asset_id: null,
                        previous_mac: null,
                        confirmed_asset_id: newAssetId,
                        reviewed_by: "auto-ledger",
                        reviewed_at: now,
                        last_seen_at: now,
                        seen_count: Number(existingDisc.seen_count || 0) + 1,
                        raw_meta_json: metaJson,
                    });
                } else {
                    await trx("discovered_assets").insert({
                        mac_address: mac,
                        ip_address: ip,
                        region,
                        status: "confirmed",
                        change_type: "new_device",
                        previous_asset_id: null,
                        previous_mac: null,
                        confirmed_asset_id: newAssetId,
                        reviewed_by: "auto-ledger",
                        reviewed_at: now,
                        first_seen_at: now,
                        last_seen_at: now,
                        seen_count: 1,
                        raw_meta_json: metaJson,
                    });
                }

                // Update in-memory maps so any duplicate IP in the same report is caught as a conflict
                const createdRow = { id: newAssetId, ...insertPayload };
                assetByMac.set(mac, createdRow);
                assetByIp.set(`${regionLower}|${ip}`, createdRow);
                autoCreatedAssetIds.push(newAssetId);
                stats.autoCreated++;
                stats.newDevices++;
            }

            // Optional: if MikroTik signals this is a full region snapshot, mark unseen assets in the same region offline
            if (fullSnapshot) {
                for (const asset of onuAssets) {
                    const normMac = normalizeMac(asset.mac_address);
                    if (!normMac || dedupByMac.has(normMac)) {
                        continue;
                    }
                    const cfg = safeParseJson(asset.custom_json);
                    if (cfg.discovery_region === region && cfg.discovery_online === true) {
                        cfg.discovery_online = false;
                        await trx("inventory_assets").where("id", asset.id).update({
                            custom_json: JSON.stringify(cfg),
                            updated_at: now,
                        });
                    }
                }
            }
        });

        // Ensure auto-ledgered ONU assets receive their region auto-tag (creating the region tag if needed)
        for (const assetId of autoCreatedAssetIds) {
            try {
                await RegionTagService.syncAssetRegionTag(assetId);
            } catch (tagErr) {
                log.warn("discovery", `Auto region tag failed on auto-ledger asset=${assetId}: ${tagErr.message}`);
            }
        }

        // Push UP heartbeats for all matched deployed Hotspot ONU monitors (converts legacy ping -> push)
        // Note: ONU offline is NEVER driven by single-batch absence; staleness (>11m last_seen_at) handles DOWN.
        for (const item of matchedDeployedOnus) {
            try {
                const hbRes = await DiscoveryHeartbeatService.recordOnuDiscoveryOnline(
                    item.asset,
                    { ip: item.ip, mac: item.mac, region: item.region },
                    {
                        io: options.io || null,
                        server: options.server || null,
                        now: options.now || null,
                    }
                );
                if (hbRes.updated) {
                    stats.heartbeatsUpdated++;
                    if (hbRes.monitorId) {
                        stats.updatedMonitorIds.push(hbRes.monitorId);
                    }
                }
                if (hbRes.converted) {
                    stats.convertedMonitors++;
                }
            } catch (hbErr) {
                log.warn("discovery", `ONU push heartbeat failed for asset=${item.asset.id}: ${hbErr.message}`);
            }
        }

        // PPPoE is not tracked in EMS; ignore any legacy `pppoe` array gracefully so existing MikroTik scripts keep working
        if (hasPppoe) {
            stats.pppoe = {
                ignored: true,
                received: Array.isArray(payload.pppoe) ? payload.pppoe.length : 0,
                online: 0,
                created: 0,
                updated: 0,
                markedOffline: 0,
            };
        }

        log.info(
            "discovery",
            `[Discovery] region=${region} received=${stats.received} matched=${stats.matched} hbUpdated=${stats.heartbeatsUpdated} converted=${stats.convertedMonitors} new=${stats.newDevices} macChanged=${stats.macChanged} ignored=${stats.ignored} invalid=${stats.invalid}`
        );

        return stats;
    }

    /**
     * List discovered assets with summary counts and previous asset metadata.
     *
     * @param {object} [filters]
     * @returns {Promise<{ data: Array<object>, summary: object }>}
     */
    static async listDiscoveries(filters = {}) {
        let query = R.knex("discovered_assets").select("*");

        if (filters.status) {
            query = query.where("status", filters.status);
        }
        if (filters.region) {
            query = query.where("region", filters.region);
        }
        if (filters.change_type) {
            query = query.where("change_type", filters.change_type);
        }

        // Order MAC swaps first, then most recently seen
        const rows = await query
            .orderByRaw("CASE WHEN change_type = 'mac_changed' THEN 0 ELSE 1 END ASC")
            .orderBy("last_seen_at", "desc");

        // Enrich previous_asset_code for swap alerts
        const prevIds = [...new Set(rows.map((r) => r.previous_asset_id).filter(Boolean))];
        const prevMap = new Map();
        if (prevIds.length > 0) {
            const prevAssets = await R.knex("inventory_assets")
                .select("id", "asset_code", "mac_address", "device_type", "lifecycle_state")
                .whereIn("id", prevIds);
            for (const pa of prevAssets) {
                prevMap.set(pa.id, pa);
            }
        }

        const enriched = rows.map((row) => {
            const prev = row.previous_asset_id ? prevMap.get(row.previous_asset_id) : null;
            return {
                ...row,
                raw_meta: safeParseJson(row.raw_meta_json),
                previous_asset_code: prev ? prev.asset_code : null,
                previous_asset_state: prev ? prev.lifecycle_state : null,
            };
        });

        // Summary across all discovered_assets
        const allStatusRows = await R.knex("discovered_assets").select("status", "change_type");
        let pending = 0;
        let macChanged = 0;
        let ignored = 0;
        let confirmed = 0;
        for (const r of allStatusRows) {
            if (r.status === "pending") {
                pending++;
                if (r.change_type === "mac_changed") {
                    macChanged++;
                }
            } else if (r.status === "ignored") {
                ignored++;
            } else if (r.status === "confirmed") {
                confirmed++;
            }
        }

        return {
            data: enriched,
            summary: {
                total: allStatusRows.length,
                pending,
                macChanged,
                ignored,
                confirmed,
            },
        };
    }

    /**
     * Confirm a pending discovery item into formal inventory_assets.
     *
     * Modes:
     *   - "create_new": creates a new inventory_assets record.
     *   - "replace_mac": updates existing previous_asset_id with the new MAC (换机入账).
     *
     * @param {number} discoveryId
     * @param {object} [options]
     * @param {string|null} [operator=null]
     * @param {string|null} [ip=null]
     * @returns {Promise<object>}
     */
    static async confirmDiscovery(discoveryId, options = {}, operator = null, ip = null) {
        const now = R.isoDateTime();

        const result = await R.knex.transaction(async (trx) => {
            const disc = await trx("discovered_assets").where("id", discoveryId).first();
            if (!disc) {
                throw new Error("Discovered asset record not found.");
            }
            if (disc.status === "confirmed") {
                throw new Error("This discovery record has already been confirmed.");
            }

            const defaultMode = (disc.change_type === "mac_changed" && disc.previous_asset_id)
                ? "replace_mac"
                : "create_new";
            const mode = options.mode || defaultMode;

            if (mode === "replace_mac") {
                if (!disc.previous_asset_id) {
                    throw new Error("No previous asset associated with this MAC change.");
                }
                const targetAsset = await trx("inventory_assets").where("id", disc.previous_asset_id).first();
                if (!targetAsset) {
                    throw new Error("Original inventory asset no longer exists; confirm as a new asset instead.");
                }

                // Check if another asset already owns this new MAC
                const macOwner = await trx("inventory_assets")
                    .where("mac_address", disc.mac_address)
                    .whereNot("id", targetAsset.id)
                    .first();
                if (macOwner) {
                    throw new Error(
                        `MAC ${disc.mac_address} is already bound to another inventory asset (${macOwner.asset_code || "#" + macOwner.id}).`
                    );
                }

                const beforeState = { ...targetAsset };
                const cfg = safeParseJson(targetAsset.custom_json);
                const resolvedRegion = await resolveRegionLinks(trx, disc.region);
                cfg.last_seen_at = disc.last_seen_at;
                cfg.discovery_online = true;
                cfg.discovery_region = resolvedRegion.region || disc.region || cfg.discovery_region || null;
                if (resolvedRegion.region && !cfg.region) {
                    cfg.region = resolvedRegion.region;
                }
                if (resolvedRegion.groupId && !cfg.group_id) {
                    cfg.group_id = resolvedRegion.groupId;
                }
                if (resolvedRegion.tagId && (!Array.isArray(cfg.tag_ids) || cfg.tag_ids.length === 0)) {
                    cfg.tag_ids = [resolvedRegion.tagId];
                }
                cfg.last_known_ip = disc.ip_address;
                cfg.previous_mac = targetAsset.mac_address || disc.previous_mac || null;

                const swapNote = `MAC swapped ${targetAsset.mac_address || "unknown"} -> ${disc.mac_address} (${now})`;
                const updatedNotes = targetAsset.notes ? `${targetAsset.notes}\n${swapNote}` : swapNote;

                const swapUpdate = {
                    mac_address: disc.mac_address,
                    notes: updatedNotes,
                    custom_json: JSON.stringify(cfg),
                    updated_at: now,
                };
                if (!targetAsset.warehouse_location && resolvedRegion.region) {
                    swapUpdate.warehouse_location = resolvedRegion.region;
                }
                if (!targetAsset.zone_id && resolvedRegion.groupId) {
                    swapUpdate.zone_id = resolvedRegion.groupId;
                }

                await trx("inventory_assets").where("id", targetAsset.id).update(swapUpdate);

                const afterState = await trx("inventory_assets").where("id", targetAsset.id).first();

                await trx("inventory_asset_audit_log").insert({
                    inventory_asset_id: targetAsset.id,
                    action: "discovery_mac_swap",
                    before: JSON.stringify(beforeState),
                    after: JSON.stringify(afterState),
                    operator: String(operator || "system"),
                    ip,
                });

                await trx("discovered_assets").where("id", disc.id).update({
                    status: "confirmed",
                    confirmed_asset_id: targetAsset.id,
                    reviewed_by: String(operator || "system"),
                    reviewed_at: now,
                });

                return {
                    mode: "replace_mac",
                    assetId: targetAsset.id,
                    discoveryId: disc.id,
                };
            }

            // mode === "create_new"
            const existingByMac = await trx("inventory_assets").where("mac_address", disc.mac_address).first();
            if (existingByMac) {
                throw new Error(
                    `MAC ${disc.mac_address} already exists in inventory (${existingByMac.asset_code || "#" + existingByMac.id}).`
                );
            }

            const assetCode = (options.asset_code && String(options.asset_code).trim()) || disc.ip_address;
            const deviceType = (options.device_type !== undefined ? String(options.device_type).trim() : "standard") || null;
            const monitorType = options.monitor_type || "ping";
            const notes = options.notes ? String(options.notes).trim() : null;
            const rawRegion = (options.region && String(options.region).trim()) || disc.region;
            const resolvedRegion = await resolveRegionLinks(trx, rawRegion);

            const customObj = {
                monitor_type: monitorType === "tcp" ? "port" : monitorType,
                hostname: (options.hostname && String(options.hostname).trim()) || disc.ip_address,
                last_known_ip: disc.ip_address,
                region: resolvedRegion.region,
                discovery_region: resolvedRegion.region,
                group_id: resolvedRegion.groupId,
                tag_ids: resolvedRegion.tagId ? [resolvedRegion.tagId] : [],
                last_seen_at: disc.last_seen_at,
                discovery_online: true,
                notes: notes || "",
            };

            const insertPayload = {
                asset_code: assetCode,
                serial_number: options.serial_number ? String(options.serial_number).trim() : null,
                mac_address: disc.mac_address,
                device_model: options.device_model ? String(options.device_model).trim() : null,
                vendor: options.vendor ? String(options.vendor).trim() : null,
                device_type: deviceType,
                lifecycle_state: "inventory",
                zone_id: resolvedRegion.groupId,
                warehouse_location: resolvedRegion.region,
                current_monitor_id: null,
                purchase_date: null,
                warranty_expiry: null,
                notes,
                tags_json: null,
                custom_json: JSON.stringify(customObj),
                created_at: now,
                updated_at: now,
            };

            const insertedIds = await trx("inventory_assets").insert(insertPayload);
            const rawId = Array.isArray(insertedIds) ? insertedIds[0] : insertedIds;
            const newAssetId = typeof rawId === "object" && rawId !== null ? rawId.id : rawId;

            await trx("inventory_asset_audit_log").insert({
                inventory_asset_id: newAssetId,
                action: "discovery_confirm",
                before: null,
                after: JSON.stringify({ id: newAssetId, ...insertPayload, discovery_id: disc.id }),
                operator: String(operator || "system"),
                ip,
            });

            await trx("discovered_assets").where("id", disc.id).update({
                status: "confirmed",
                confirmed_asset_id: newAssetId,
                reviewed_by: String(operator || "system"),
                reviewed_at: now,
            });

            return {
                mode: "create_new",
                assetId: newAssetId,
                discoveryId: disc.id,
            };
        });

        // Ensure region auto-tag is created & attached (even when region is brand new),
        // and reverse-sync ONU SN to any existing same-MAC PPPoE customers.
        if (result && result.assetId) {
            try {
                await RegionTagService.syncAssetRegionTag(result.assetId);
            } catch (tagErr) {
                log.warn("discovery", `Auto region tag failed on confirmDiscovery asset=${result.assetId}: ${tagErr.message}`);
            }
            try {
                const confirmedAsset = await R.getRow(
                    "SELECT mac_address, serial_number, device_type FROM inventory_assets WHERE id = ?",
                    [result.assetId]
                );
                if (confirmedAsset && confirmedAsset.device_type !== "pppoe_customer" && confirmedAsset.mac_address && confirmedAsset.serial_number) {
                    const InventoryAssetService = require("./InventoryAssetService");
                    await InventoryAssetService.syncOnuSnToMatchingPppoeCustomers(confirmedAsset.mac_address, confirmedAsset.serial_number);
                }
            } catch (snErr) {
                log.warn("discovery", `Reverse SN sync failed on confirmDiscovery asset=${result.assetId}: ${snErr.message}`);
            }
        }

        return result;
    }

    /**
     * Mark a discovered asset as ignored so future scans won't re-alert.
     * @param {number} discoveryId
     * @param {string|null} [operator=null]
     */
    static async ignoreDiscovery(discoveryId, operator = null) {
        const disc = await R.knex("discovered_assets").where("id", discoveryId).first();
        if (!disc) {
            throw new Error("Discovered asset record not found.");
        }
        await R.knex("discovered_assets").where("id", discoveryId).update({
            status: "ignored",
            reviewed_by: String(operator || "system"),
            reviewed_at: R.isoDateTime(),
        });
        return { ok: true, id: discoveryId };
    }

    /**
     * Restore an ignored discovered asset back to pending.
     * @param {number} discoveryId
     * @param {string|null} [operator=null]
     */
    static async restoreDiscovery(discoveryId, operator = null) {
        const disc = await R.knex("discovered_assets").where("id", discoveryId).first();
        if (!disc) {
            throw new Error("Discovered asset record not found.");
        }
        await R.knex("discovered_assets").where("id", discoveryId).update({
            status: "pending",
            reviewed_by: String(operator || "system"),
            reviewed_at: R.isoDateTime(),
        });
        return { ok: true, id: discoveryId };
    }

    /**
     * Startup backfill: auto-ledger any pre-existing conflict-free `pending`
     * `new_device` records in `discovered_assets` into `inventory_assets`
     * (`lifecycle_state = 'inventory'`, no monitor auto-created).
     *
     * Never touches `ignored` rows or `mac_changed` conflicts, and skips any row
     * whose MAC or IP is already owned by an existing inventory asset.
     *
     * @returns {Promise<{ scanned: number, autoCreated: number, skippedConflict: number }>}
     */
    static async autoLedgerPendingNewDevices() {
        const pendingRows = await R.knex("discovered_assets")
            .where({ status: "pending", change_type: "new_device" })
            .orderBy("id", "asc");

        if (pendingRows.length === 0) {
            return { scanned: 0, autoCreated: 0, skippedConflict: 0 };
        }

        const now = R.isoDateTime();
        const createdAssetIds = [];
        let skippedConflict = 0;

        await R.knex.transaction(async (trx) => {
            const allAssets = await trx("inventory_assets").select(
                "id",
                "asset_code",
                "mac_address",
                "device_type",
                "lifecycle_state",
                "warehouse_location",
                "custom_json"
            );
            const onuAssets = allAssets.filter((a) => a.device_type !== PppoeCustomerService.PPPOE_DEVICE_TYPE);
            const usedMacs = new Set();
            const usedIps = new Set();

            for (const asset of onuAssets) {
                const m = normalizeMac(asset.mac_address);
                if (m) usedMacs.add(m);
                if (asset.lifecycle_state !== "retired") {
                    const cfg = safeParseJson(asset.custom_json);
                    const assetRegion = String(asset.warehouse_location || cfg.region || cfg.discovery_region || "").trim().toLowerCase() || "default";
                    for (const cip of [
                        extractIpv4(asset.asset_code),
                        extractIpv4(cfg.last_known_ip),
                        extractIpv4(cfg.hostname),
                    ].filter(Boolean)) {
                        usedIps.add(`${assetRegion}|${cip}`);
                    }
                }
            }

            for (const disc of pendingRows) {
                const mac = normalizeMac(disc.mac_address);
                const ip = normalizeIp(disc.ip_address);
                const discRegionLower = String(disc.region || "").trim().toLowerCase() || "default";
                if (!mac || !ip || usedMacs.has(mac) || usedIps.has(`${discRegionLower}|${ip}`) || usedIps.has(`default|${ip}`)) {
                    skippedConflict++;
                    continue;
                }

                const resolvedRegion = await resolveRegionLinks(trx, disc.region);
                const customObj = {
                    monitor_type: "ping",
                    hostname: ip,
                    last_known_ip: ip,
                    region: resolvedRegion.region,
                    discovery_region: resolvedRegion.region || disc.region || "default",
                    group_id: resolvedRegion.groupId,
                    tag_ids: resolvedRegion.tagId ? [resolvedRegion.tagId] : [],
                    last_seen_at: disc.last_seen_at || now,
                    discovery_online: true,
                    auto_ledger: true,
                    notes: "",
                };

                const insertPayload = {
                    asset_code: ip,
                    serial_number: null,
                    mac_address: mac,
                    device_model: null,
                    vendor: null,
                    device_type: "standard",
                    lifecycle_state: "inventory",
                    zone_id: resolvedRegion.groupId,
                    warehouse_location: resolvedRegion.region,
                    current_monitor_id: null,
                    purchase_date: null,
                    warranty_expiry: null,
                    notes: null,
                    tags_json: null,
                    custom_json: JSON.stringify(customObj),
                    created_at: now,
                    updated_at: now,
                };

                const insertedIds = await trx("inventory_assets").insert(insertPayload);
                const rawId = Array.isArray(insertedIds) ? insertedIds[0] : insertedIds;
                const newAssetId = typeof rawId === "object" && rawId !== null ? rawId.id : Number(rawId);

                await trx("inventory_asset_audit_log").insert({
                    inventory_asset_id: newAssetId,
                    action: "discovery_auto_ledger",
                    before: null,
                    after: JSON.stringify({ id: newAssetId, ...insertPayload, discovery_id: disc.id }),
                    operator: "system",
                    ip: null,
                });

                await trx("discovered_assets").where("id", disc.id).update({
                    status: "confirmed",
                    confirmed_asset_id: newAssetId,
                    reviewed_by: "auto-ledger",
                    reviewed_at: now,
                });

                usedMacs.add(mac);
                usedIps.add(`${discRegionLower}|${ip}`);
                createdAssetIds.push(newAssetId);
            }
        });

        for (const assetId of createdAssetIds) {
            try {
                await RegionTagService.syncAssetRegionTag(assetId);
            } catch (tagErr) {
                log.warn("discovery", `Auto region tag failed on pending backfill asset=${assetId}: ${tagErr.message}`);
            }
        }

        if (createdAssetIds.length > 0) {
            log.info(
                "discovery",
                `[Discovery] Startup pending auto-ledger: scanned=${pendingRows.length} autoCreated=${createdAssetIds.length} skippedConflict=${skippedConflict}`
            );
        }

        return {
            scanned: pendingRows.length,
            autoCreated: createdAssetIds.length,
            skippedConflict,
        };
    }
}

module.exports = DiscoveryService;
module.exports._normalizeMac = normalizeMac;
module.exports._normalizeIp = normalizeIp;
module.exports._extractIpv4 = extractIpv4;
