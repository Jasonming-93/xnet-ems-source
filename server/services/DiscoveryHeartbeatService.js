/**
 * DiscoveryHeartbeatService.js
 * ============================================================
 * X-NET EMS — Push-Driven Discovery Heartbeat & Staleness Watchdog Service
 *
 * Background:
 *   EMS deployed on fnOS cannot actively ICMP-ping ONU management IPs behind
 *   MikroTik routers (172.16.x.0/24). Instead, each regional MikroTik reports
 *   active ONUs (`hosts`) and active PPPoE clients (`pppoe`) every 5 minutes
 *   to `POST /api/xnet/discovery/report`.
 *
 * Design (Zero upstream modification to Uptime Kuma core):
 *   1. Deployed inventory ONU monitors reported by MikroTik discovery are
 *      automatically converted from `type = 'ping'` to native Uptime Kuma
 *      `type = 'push'` (interval = 660s / 11 minutes, maxretries = 0), stopping
 *      any active ping timer in `server.monitorList` so unreachable pings never
 *      overwrite discovery UP heartbeats or cause flapping.
 *   2. Every discovery report writes a native UP heartbeat (updating
 *      UptimeCalculator, emitting Socket.IO `heartbeat` + stats, clearing
 *      apicache on status transition, and triggering `Monitor.sendNotification`
 *      through Uptime Kuma's standard notification pipeline).
 *   3. Staleness detection uses each asset's UTC `last_seen_at` timestamp with
 *      an 11-minute (660s) threshold (`sweepStaleMonitors()`), so multi-batch
 *      ONU reports never falsely mark devices in other batches offline, while
 *      either a single missing device or a full regional reporter outage
 *      cleanly transitions monitors to DOWN after > 11 minutes and triggers
 *      normal notifications.
 *   4. Existing PPPoE `full_snapshot` immediate offline detection remains
 *      fully compatible and shares the same notification-enabled heartbeat
 *      writer.
 */

const crypto = require("crypto");
const dayjs = require("dayjs");
const utc = require("dayjs/plugin/utc");
const { R } = require("redbean-node");
const { UP, DOWN, MAINTENANCE, log } = require("../../src/util");
const apicache = require("../modules/apicache");
const Monitor = require("../model/monitor");
const { UptimeCalculator } = require("../uptime-calculator");
const { Prometheus } = require("../prometheus");
const { UptimeKumaServer } = require("../uptime-kuma-server");
const { Settings } = require("../settings");

dayjs.extend(utc);

const STALE_THRESHOLD_SECONDS = 660; // Default 11 minutes for regions on 2m-5m reporting
const STALE_THRESHOLD_MS = STALE_THRESHOLD_SECONDS * 1000;
const SETTING_KEY_DEFAULT_SECONDS = "xnetStaleDefaultSeconds";
const SETTING_KEY_REGION_OVERRIDES = "xnetStaleRegionOverrides";
const MIN_STALE_THRESHOLD_SECONDS = 30;
const MAX_STALE_THRESHOLD_SECONDS = 86400;
const DEFAULT_REGION_STALE_OVERRIDES = Object.freeze({
    Brookside: 90,   // Brookside MikroTik reports every 30s -> 90s default threshold
    KAWANGWARE: 90,  // KAWANGWARE MikroTik reports every 30s -> 90s default threshold
});
const REGION_STALE_THRESHOLDS_SECONDS = Object.freeze({
    brookside: 90,
    kawangware: 90,
});
const WATCHDOG_INTERVAL_MS = 15 * 1000; // Sweep every 15s (<= 30s) so 90s stale regions trigger promptly
const PPPOE_DEVICE_TYPE = "pppoe_customer";

let _watchdogTimer = null;
let _sweepInFlight = false;

function normalizeRegionKey(region) {
    if (region === null || region === undefined) return "";
    const trimmed = String(region).trim().toLowerCase();
    return (!trimmed || trimmed === "default") ? "" : trimmed;
}

function sanitizeThresholdSeconds(value, fallback = STALE_THRESHOLD_SECONDS) {
    const num = Math.round(Number(value));
    if (!Number.isFinite(num) || num < MIN_STALE_THRESHOLD_SECONDS) {
        return fallback;
    }
    return Math.min(MAX_STALE_THRESHOLD_SECONDS, num);
}

function sanitizeRegionOverrides(raw) {
    if (raw === null || raw === undefined) {
        return { ...DEFAULT_REGION_STALE_OVERRIDES };
    }
    let obj = raw;
    if (typeof raw === "string") {
        try {
            obj = JSON.parse(raw);
        } catch {
            return { ...DEFAULT_REGION_STALE_OVERRIDES };
        }
    }
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
        return { ...DEFAULT_REGION_STALE_OVERRIDES };
    }
    const clean = {};
    for (const [k, v] of Object.entries(obj)) {
        const name = String(k || "").trim();
        if (!name || name.toLowerCase() === "default") continue;
        const sec = Math.round(Number(v));
        if (Number.isFinite(sec) && sec >= MIN_STALE_THRESHOLD_SECONDS && sec <= MAX_STALE_THRESHOLD_SECONDS) {
            clean[name] = sec;
        }
    }
    return clean;
}

function buildConfigFromRaw(rawDefault, rawOverrides) {
    const defaultSeconds = (rawDefault === null || rawDefault === undefined || rawDefault === "")
        ? STALE_THRESHOLD_SECONDS
        : sanitizeThresholdSeconds(rawDefault, STALE_THRESHOLD_SECONDS);
    const regionOverrides = sanitizeRegionOverrides(rawOverrides);
    const overridesLower = {};
    for (const [k, v] of Object.entries(regionOverrides)) {
        overridesLower[k.toLowerCase()] = v;
    }
    return {
        defaultSeconds,
        regionOverrides,
        overridesLower,
    };
}

function resolveAssetRegion(asset, cfg = null) {
    const parsedCfg = cfg || safeParseJson(asset?.custom_json, {});
    const candidates = [
        asset?.warehouse_location,
        parsedCfg?.region,
        parsedCfg?.discovery_region,
    ];
    for (const c of candidates) {
        if (c !== null && c !== undefined) {
            const trimmed = String(c).trim();
            if (trimmed && trimmed.toLowerCase() !== "default") {
                return trimmed;
            }
        }
    }
    return "";
}

function resolveStaleThresholdSecondsFromConfig(region, config = null) {
    const effective = config || buildConfigFromRaw(null, null);
    const key = normalizeRegionKey(region);
    if (key && effective.overridesLower && Object.prototype.hasOwnProperty.call(effective.overridesLower, key)) {
        return effective.overridesLower[key];
    }
    return effective.defaultSeconds;
}

function hasCustomRegionOverrideInConfig(region, config = null) {
    const effective = config || buildConfigFromRaw(null, null);
    const key = normalizeRegionKey(region);
    return Boolean(key && effective.overridesLower && Object.prototype.hasOwnProperty.call(effective.overridesLower, key));
}

function safeParseJson(raw, fallback = {}) {
    if (!raw) return fallback;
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

function isTestDataAsset(asset, cfg) {
    if (cfg && String(cfg.test_data_tag || "").trim().toUpperCase() === "TEST-DATA") {
        return true;
    }
    const tags = safeParseJson(asset?.tags_json, []);
    return Array.isArray(tags) && tags.some((t) => String(t).trim().toUpperCase() === "TEST-DATA");
}

/**
 * Parse a UTC timestamp stored by R.isoDateTime() ("YYYY-MM-DD HH:mm:ss")
 * or ISO-8601 string ("YYYY-MM-DDTHH:mm:ss.SSSZ") into UTC epoch milliseconds.
 *
 * @param {string|number|Date|null|undefined} value
 * @returns {number|null}
 */
function parseUtcTimestampMs(value) {
    if (value === null || value === undefined || value === "") {
        return null;
    }
    if (typeof value === "number" && Number.isFinite(value)) {
        return value;
    }
    if (value instanceof Date) {
        const ms = value.getTime();
        return Number.isFinite(ms) ? ms : null;
    }
    const str = String(value).trim();
    if (!str) return null;
    const parsed = dayjs.utc(str);
    return parsed.isValid() ? parsed.valueOf() : null;
}

class DiscoveryHeartbeatService {
    /**
     * Load live X-NET stale threshold configuration from Uptime Kuma native Settings.
     * Falls back to defaultSeconds=660 and regionOverrides={ Brookside: 90 } when unset.
     * Takes effect immediately on save with no restart required.
     *
     * @returns {Promise<{ defaultSeconds: number, regionOverrides: Record<string, number>, overridesLower: Record<string, number> }>}
     */
    static async getStaleThresholdConfig() {
        try {
            const [rawDefault, rawOverrides] = await Promise.all([
                Settings.get(SETTING_KEY_DEFAULT_SECONDS),
                Settings.get(SETTING_KEY_REGION_OVERRIDES),
            ]);
            return buildConfigFromRaw(rawDefault, rawOverrides);
        } catch {
            return buildConfigFromRaw(null, null);
        }
    }

    static async getRegionStaleThresholdSeconds(region, config = null) {
        const effective = config || await DiscoveryHeartbeatService.getStaleThresholdConfig();
        return resolveStaleThresholdSecondsFromConfig(region, effective);
    }

    static async getRegionStaleThresholdMs(region, config = null) {
        return (await DiscoveryHeartbeatService.getRegionStaleThresholdSeconds(region, config)) * 1000;
    }
    /**
     * Record a passive UP or DOWN heartbeat for a push-driven monitor, invoking
     * Uptime Kuma's exact UptimeCalculator, importance detection, normal
     * `Monitor.sendNotification` pipeline (including resendInterval), Socket.IO
     * broadcasts, Prometheus update, and apicache invalidation.
     *
     * @param {object} monitorBean RedBean monitor instance
     * @param {boolean} isOnline
     * @param {string} msg
     * @param {{ io?: object|null, now?: Date|number|string|null }} [options={}]
     * @returns {Promise<{ beat: object, important: boolean, notified: boolean }|null>}
     */
    static async recordPushHeartbeat(monitorBean, isOnline, msg, options = {}) {
        if (!monitorBean || !monitorBean.id) {
            return null;
        }

        const io = options.io ?? UptimeKumaServer.instance?.io ?? null;
        const nowDayjs = options.now ? dayjs.utc(options.now) : dayjs.utc();
        const previousHeartbeat = await Monitor.getPreviousHeartbeat(monitorBean.id);
        const isFirstBeat = !previousHeartbeat;

        const bean = R.dispense("heartbeat");
        bean.time = R.isoDateTimeMillis(nowDayjs);
        bean.monitor_id = monitorBean.id;
        bean.ping = null;
        bean.msg = msg || (isOnline ? "Discovery Online" : "Discovery Offline");
        bean.downCount = previousHeartbeat?.downCount || 0;

        if (previousHeartbeat) {
            const prevMs = parseUtcTimestampMs(previousHeartbeat.time);
            bean.duration = prevMs !== null
                ? Math.max(0, Math.round((nowDayjs.valueOf() - prevMs) / 1000))
                : 0;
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
            log.debug("discovery-hb", `UptimeCalculator update skipped for monitor ${monitorBean.id}: ${calcErr.message}`);
        }

        bean.important = Monitor.isImportantBeat(isFirstBeat, previousHeartbeat?.status, bean.status);

        let notified = false;
        try {
            if (Monitor.isImportantForNotification(isFirstBeat, previousHeartbeat?.status, bean.status)) {
                bean.downCount = 0;
                log.debug("discovery-hb", `[${monitorBean.name}] sendNotification (status=${bean.status})`);
                await Monitor.sendNotification(isFirstBeat, monitorBean, bean);
                notified = true;
            } else if (bean.status === DOWN && monitorBean.resendInterval > 0) {
                ++bean.downCount;
                if (bean.downCount >= monitorBean.resendInterval) {
                    log.debug("discovery-hb", `[${monitorBean.name}] sendNotification resend (downCount=${bean.downCount})`);
                    await Monitor.sendNotification(isFirstBeat, monitorBean, bean);
                    bean.downCount = 0;
                    notified = true;
                }
            }
        } catch (notifyErr) {
            log.warn("discovery-hb", `Notification failed for monitor ${monitorBean.id}: ${notifyErr.message}`);
        }

        await R.store(bean);

        if (bean.important) {
            apicache.clear();
        }

        if (io && monitorBean.user_id) {
            try {
                const hbJson = bean.toJSON();
                io.to(monitorBean.user_id).emit("heartbeat", hbJson);
                Monitor.sendStats(io, monitorBean.id, monitorBean.user_id);

                // Fan out live heartbeat to connected scoped employee sockets authorized for this monitor's region
                if (io.sockets && io.sockets.sockets) {
                    const EmployeeAuthService = require("./EmployeeAuthService");
                    let monRegions = null;
                    for (const s of io.sockets.sockets.values()) {
                        if (s && s.actorRole && s.actorRole !== "admin") {
                            if (monRegions === null) {
                                monRegions = await EmployeeAuthService.resolveMonitorRegionsById(monitorBean.id);
                            }
                            const ctx = EmployeeAuthService.getActorContext(s);
                            let allowed = false;
                            for (const r of monRegions) {
                                if (ctx.allowedRegionsLower && ctx.allowedRegionsLower.has(r)) {
                                    allowed = true;
                                    break;
                                }
                            }
                            if (allowed) {
                                s.emit("heartbeat", hbJson);
                                Monitor.sendStats(io, monitorBean.id, `employee:${s.actorUserId}`);
                            }
                        }
                    }
                }
            } catch (emitErr) {
                log.debug("discovery-hb", `Socket heartbeat emit skipped for monitor ${monitorBean.id}: ${emitErr.message}`);
            }
        }

        try {
            const promClient = require("prom-client");
            if (promClient.register && promClient.register.getSingleMetric("monitor_status")) {
                new Prometheus(monitorBean, await monitorBean.getTags()).update(bean, undefined);
            }
        } catch (promErr) {
            log.debug("discovery-hb", `Prometheus update skipped for monitor ${monitorBean.id}: ${promErr.message}`);
        }

        return {
            beat: bean,
            important: Boolean(bean.important),
            notified,
        };
    }

    /**
     * Ensure an inventory-linked deployed ONU monitor is driven by native `push`
     * rather than active ICMP `ping` (which cannot reach management subnets behind
     * MikroTik and would overwrite discovery heartbeats with DOWN every 60s).
     *
     * Stops any active ping timer in `server.monitorList` and replaces it with
     * the push monitor configured with `interval = 660s` (11 minutes) and
     * `maxretries = 0`. Never modifies non-`ping` monitor types or group monitors.
     *
     * @param {number} monitorId
     * @param {{ io?: object|null, server?: object|null, assetId?: number|null, startPushTimer?: boolean }} [options={}]
     * @returns {Promise<{ monitorBean: object|null, converted: boolean }>}
     */
    static async ensureMonitorPushDriven(monitorId, options = {}) {
        const numericId = Number(monitorId);
        if (!numericId) {
            return { monitorBean: null, converted: false };
        }

        const monitorBean = await R.findOne("monitor", " id = ? ", [numericId]);
        if (!monitorBean || monitorBean.type === "group") {
            return { monitorBean: null, converted: false };
        }

        let regionName = options.region || "";
        if (!regionName && options.asset) {
            regionName = resolveAssetRegion(options.asset);
        }
        if (!regionName && options.assetId) {
            try {
                const assetMeta = await R.getRow(
                    "SELECT warehouse_location, custom_json FROM inventory_assets WHERE id = ?",
                    [options.assetId]
                );
                if (assetMeta) {
                    regionName = resolveAssetRegion(assetMeta);
                }
            } catch { /* ignore */ }
        }
        const staleConfig = options.staleConfig || await DiscoveryHeartbeatService.getStaleThresholdConfig();
        const targetIntervalSeconds = resolveStaleThresholdSecondsFromConfig(regionName, staleConfig);

        let converted = false;

        if (monitorBean.type === "ping") {
            monitorBean.type = "push";
            if (!monitorBean.push_token) {
                monitorBean.push_token = crypto.randomBytes(10).toString("hex");
            }
            monitorBean.interval = targetIntervalSeconds;
            monitorBean.retryInterval = targetIntervalSeconds;
            monitorBean.maxretries = 0;
            await R.store(monitorBean);
            converted = true;
            log.info(
                "discovery-hb",
                `Converted discovery-driven ONU monitor #${monitorBean.id} ('${monitorBean.name}') from ping -> push (region=${regionName || "default"}, interval=${targetIntervalSeconds}s)`
            );

            // Sync custom_json.monitor_type metadata on linked inventory asset if known
            if (options.assetId) {
                try {
                    const assetRow = await R.getRow("SELECT custom_json FROM inventory_assets WHERE id = ?", [options.assetId]);
                    if (assetRow) {
                        const cfg = safeParseJson(assetRow.custom_json, {});
                        if (cfg.monitor_type !== "push") {
                            cfg.monitor_type = "push";
                            await R.exec("UPDATE inventory_assets SET custom_json = ? WHERE id = ?", [
                                JSON.stringify(cfg),
                                options.assetId,
                            ]);
                        }
                    }
                } catch (metaErr) {
                    log.debug("discovery-hb", `Asset monitor_type metadata sync skipped: ${metaErr.message}`);
                }
            }
        }
        // Note: if monitorBean.type === "push" already, NEVER overwrite monitorBean.interval here —
        // respect user edits made on the Edit Monitor page.

        if (converted) {
            const server = options.server ?? UptimeKumaServer.instance ?? null;
            const io = options.io ?? server?.io ?? null;
            if (server && server.monitorList) {
                const running = server.monitorList[monitorBean.id];
                if (running && typeof running.stop === "function") {
                    try {
                        await running.stop();
                    } catch (stopErr) {
                        log.warn("discovery-hb", `Failed to stop old monitor #${monitorBean.id}: ${stopErr.message}`);
                    }
                }
                if (Number(monitorBean.active) === 1) {
                    server.monitorList[monitorBean.id] = monitorBean;
                    if (options.startPushTimer !== false && io && typeof monitorBean.start === "function") {
                        try {
                            await monitorBean.start(io);
                        } catch (startErr) {
                            log.warn("discovery-hb", `Failed to start push monitor #${monitorBean.id}: ${startErr.message}`);
                        }
                    }
                }
            }
        }

        return { monitorBean, converted };
    }

    /**
     * Drive a deployed Hotspot ONU monitor to UP when matched in a MikroTik
     * discovery report. Converts legacy `ping` ONU monitors to `push` first so
     * unreachable ICMP probes cannot overwrite the UP heartbeat.
     *
     * @param {object} asset Inventory asset row (must be deployed with current_monitor_id)
     * @param {{ ip: string, mac: string, region: string }} info
     * @param {{ io?: object|null, server?: object|null, now?: Date|number|string|null }} [options={}]
     * @returns {Promise<{ updated: boolean, converted: boolean, monitorId: number|null }>}
     */
    static async recordOnuDiscoveryOnline(asset, info, options = {}) {
        if (!asset || asset.lifecycle_state !== "deployed" || !asset.current_monitor_id) {
            return { updated: false, converted: false, monitorId: null };
        }

        const resolvedRegion = (info?.region && info.region !== "default")
            ? info.region
            : resolveAssetRegion(asset);

        const { monitorBean, converted } = await DiscoveryHeartbeatService.ensureMonitorPushDriven(
            asset.current_monitor_id,
            {
                io: options.io,
                server: options.server,
                assetId: asset.id,
                asset,
                region: resolvedRegion,
            }
        );

        if (!monitorBean || Number(monitorBean.active) !== 1) {
            return { updated: false, converted, monitorId: monitorBean ? Number(monitorBean.id) : null };
        }

        const parts = ["MikroTik Discovery Online"];
        if (info?.ip) parts.push(`IP: ${info.ip}`);
        if (info?.mac) parts.push(`MAC: ${info.mac}`);
        if (info?.region && info.region !== "default") parts.push(`Region: ${info.region}`);

        await DiscoveryHeartbeatService.recordPushHeartbeat(monitorBean, true, parts.join(" | "), {
            io: options.io,
            now: options.now,
        });

        return {
            updated: true,
            converted,
            monitorId: Number(monitorBean.id),
        };
    }

    /**
     * Startup backfill:
     *   1. Converts pre-existing deployed inventory ONU monitors that have already
     *      been discovered (`custom_json.last_seen_at` present, not `TEST-DATA`)
     *      from `ping` -> `push` (`interval = 660s`, `maxretries = 0`) BEFORE
     *      `startMonitors()` spawns active ping timers.
     *   2. Aligns pre-existing `pppoe_customer` push monitors with `interval < 660`
     *      to `660s` (11 minutes).
     *
     * Never modifies manually created non-inventory monitors.
     *
     * @returns {Promise<{ scanned: number, converted: number, alignedPppoe: number }>}
     */
    static async backfillDiscoveryDrivenMonitors() {
        const rows = await R.getAll(
            `SELECT ia.id AS asset_id, ia.device_type, ia.warehouse_location, ia.tags_json, ia.custom_json,
                    m.id AS monitor_id, m.type AS monitor_type, m.interval AS monitor_interval
             FROM inventory_assets ia
             JOIN monitor m ON m.id = ia.current_monitor_id
             WHERE ia.lifecycle_state = 'deployed'
               AND ia.current_monitor_id IS NOT NULL
               AND m.type != 'group'
             ORDER BY m.id ASC`
        );

        const staleConfig = await DiscoveryHeartbeatService.getStaleThresholdConfig();
        let converted = 0;
        let alignedPppoe = 0;
        let alignedIntervals = 0;

        for (const row of rows) {
            const cfg = safeParseJson(row.custom_json, {});
            if (isTestDataAsset(row, cfg)) {
                continue;
            }

            const region = resolveAssetRegion(row, cfg);
            const targetInterval = resolveStaleThresholdSecondsFromConfig(region, staleConfig);
            const hasOverride = hasCustomRegionOverrideInConfig(region, staleConfig);
            const currentInterval = Number(row.monitor_interval);

            if (row.device_type === PPPOE_DEVICE_TYPE) {
                // Only migrate legacy default (660s) for regions with an explicit override (e.g. Brookside -> 90s);
                // never overwrite user-customized intervals or lower non-override regions.
                if (row.monitor_type === "push" && hasOverride && currentInterval === STALE_THRESHOLD_SECONDS && targetInterval !== currentInterval) {
                    await R.exec(
                        "UPDATE monitor SET interval = ?, retry_interval = ? WHERE id = ?",
                        [targetInterval, targetInterval, row.monitor_id]
                    );
                    alignedPppoe++;
                }
                continue;
            }

            // Deployed ONU that has been reported by MikroTik discovery -> convert ping -> push
            if (row.monitor_type === "ping" && (cfg.last_seen_at || cfg.discovery_region)) {
                const res = await DiscoveryHeartbeatService.ensureMonitorPushDriven(row.monitor_id, {
                    assetId: row.asset_id,
                    asset: row,
                    region,
                    staleConfig,
                    startPushTimer: false, // server.js calls startMonitors() right after startup backfill
                });
                if (res.converted) {
                    converted++;
                }
            } else if (
                row.monitor_type === "push" &&
                hasOverride &&
                currentInterval === STALE_THRESHOLD_SECONDS &&
                targetInterval !== currentInterval
            ) {
                // Migrate legacy 660s Brookside push monitors to the configured regional default (e.g. 90s)
                // without touching other regions or user-customized intervals.
                await R.exec(
                    "UPDATE monitor SET interval = ?, retry_interval = ? WHERE id = ?",
                    [targetInterval, targetInterval, row.monitor_id]
                );
                alignedIntervals++;
            }
        }

        if (converted > 0 || alignedPppoe > 0 || alignedIntervals > 0) {
            apicache.clear();
            log.info(
                "discovery-hb",
                `Startup backfill completed: converted=${converted} ONU ping->push, alignedPppoe=${alignedPppoe}, alignedIntervals=${alignedIntervals}`
            );
        }

        return { scanned: rows.length, converted, alignedPppoe, alignedIntervals };
    }

    /**
     * Sweep all discovery-tracked deployed inventory assets (both Hotspot ONUs and
     * PPPoE customers, excluding `TEST-DATA` fixtures) and mark any device whose
     * `last_seen_at` exceeds `staleThresholdMs` (default 11 minutes = 660,000 ms)
     * as DOWN, triggering Uptime Kuma's normal notification path.
     *
     * Because this strictly checks `now - last_seen_at > threshold` rather than
     * single-batch absence, multi-batch ONU reports never cause false DOWN alerts,
     * while both individual device dropouts and full regional reporter outages
     * are detected reliably after > 11 minutes.
     *
     * @param {{ now?: Date|number|string, staleThresholdMs?: number, io?: object|null }} [options={}]
     * @returns {Promise<{ checked: number, markedDown: number, notified: number, monitorIds: number[] }>}
     */
    static async sweepStaleMonitors(options = {}) {
        const nowDayjs = options.now ? dayjs.utc(options.now) : dayjs.utc();
        const nowMs = nowDayjs.valueOf();
        const nowStr = R.isoDateTime(nowDayjs);
        const explicitThresholdMs = Number(options.staleThresholdMs) > 0
            ? Number(options.staleThresholdMs)
            : null;

        const staleConfig = await DiscoveryHeartbeatService.getStaleThresholdConfig();

        const rows = await R.getAll(
            `SELECT ia.id AS asset_id, ia.device_type, ia.warehouse_location, ia.tags_json, ia.custom_json,
                    m.id AS monitor_id, m.type AS monitor_type, m.active AS monitor_active, m.interval AS monitor_interval
             FROM inventory_assets ia
             JOIN monitor m ON m.id = ia.current_monitor_id
             WHERE ia.lifecycle_state = 'deployed'
               AND ia.current_monitor_id IS NOT NULL
               AND m.type != 'group'
               AND m.active = 1
             ORDER BY ia.id ASC`
        );

        let checked = 0;
        let markedDown = 0;
        let notified = 0;
        const monitorIds = [];

        for (const row of rows) {
            const cfg = safeParseJson(row.custom_json, {});
            if (isTestDataAsset(row, cfg)) {
                continue;
            }
            if (!cfg.last_seen_at) {
                continue;
            }
            // Only sweep push-driven monitors (discovery-backed ONUs & PPPoE customers)
            if (row.monitor_type !== "push") {
                continue;
            }

            const lastSeenMs = parseUtcTimestampMs(cfg.last_seen_at);
            if (lastSeenMs === null) {
                continue;
            }

            const region = resolveAssetRegion(row, cfg);
            const monitorIntervalSec = Number(row.monitor_interval);
            // Sweep threshold respects the monitor's own configured interval first; falls back to regional setting.
            const rowThresholdMs = explicitThresholdMs ?? (
                Number.isFinite(monitorIntervalSec) && monitorIntervalSec > 0
                    ? monitorIntervalSec * 1000
                    : resolveStaleThresholdSecondsFromConfig(region, staleConfig) * 1000
            );
            const rowThresholdSeconds = Math.round(rowThresholdMs / 1000);

            checked++;
            const ageMs = nowMs - lastSeenMs;
            if (ageMs <= rowThresholdMs) {
                continue;
            }

            const isPppoe = row.device_type === PPPOE_DEVICE_TYPE;
            let cfgChanged = false;
            if (cfg.discovery_online !== false) {
                cfg.discovery_online = false;
                cfgChanged = true;
            }
            if (isPppoe && cfg.pppoe_online !== false) {
                cfg.pppoe_online = false;
                cfg.pppoe_uptime = null;
                cfgChanged = true;
            }
            if (cfgChanged) {
                await R.exec(
                    "UPDATE inventory_assets SET custom_json = ?, updated_at = ? WHERE id = ?",
                    [JSON.stringify(cfg), nowStr, row.asset_id]
                );
            }

            const monitorBean = await R.findOne("monitor", " id = ? ", [row.monitor_id]);
            if (!monitorBean) {
                continue;
            }

            const prevBeat = await Monitor.getPreviousHeartbeat(monitorBean.id);
            if (prevBeat && prevBeat.status === DOWN) {
                // Already DOWN; avoid spamming redundant DOWN beats on every sweep
                continue;
            }

            const staleSeconds = Math.floor(ageMs / 1000);
            const staleMinutes = Math.floor(ageMs / 60000);
            const label = isPppoe ? "PPPoE" : "ONU";
            const msg = rowThresholdSeconds < 120
                ? `${label} Offline: no discovery report for ${staleSeconds}s (> ${rowThresholdSeconds}s, last seen ${cfg.last_seen_at})`
                : `${label} Offline: no discovery report for ${staleMinutes}m (> ${Math.round(rowThresholdSeconds / 60)}m, last seen ${cfg.last_seen_at})`;

            const hbRes = await DiscoveryHeartbeatService.recordPushHeartbeat(monitorBean, false, msg, {
                io: options.io,
                now: nowDayjs,
            });
            markedDown++;
            monitorIds.push(Number(monitorBean.id));
            if (hbRes?.notified) {
                notified++;
            }
        }

        if (markedDown > 0) {
            log.info(
                "discovery-hb",
                `Stale watchdog marked ${markedDown} monitor(s) DOWN (checked=${checked}, notified=${notified})`
            );
        }

        return { checked, markedDown, notified, monitorIds };
    }

    /**
     * Start the periodic 60s staleness watchdog timer.
     *
     * @param {{ io?: object|null, intervalMs?: number }} [options={}]
     */
    static startWatchdog(options = {}) {
        DiscoveryHeartbeatService.stopWatchdog();
        const intervalMs = Number(options.intervalMs) > 0 ? Number(options.intervalMs) : WATCHDOG_INTERVAL_MS;

        _watchdogTimer = setInterval(async () => {
            if (_sweepInFlight) return;
            _sweepInFlight = true;
            try {
                await DiscoveryHeartbeatService.sweepStaleMonitors({
                    io: options.io ?? UptimeKumaServer.instance?.io ?? null,
                });
            } catch (err) {
                log.warn("discovery-hb", `Watchdog sweep error: ${err.message}`);
            } finally {
                _sweepInFlight = false;
            }
        }, intervalMs);

        if (typeof _watchdogTimer.unref === "function") {
            _watchdogTimer.unref();
        }
        log.info("discovery-hb", `Started discovery heartbeat staleness watchdog (threshold=${STALE_THRESHOLD_SECONDS}s, interval=${intervalMs}ms)`);
    }

    /**
     * Stop the periodic staleness watchdog timer.
     */
    static stopWatchdog() {
        if (_watchdogTimer) {
            clearInterval(_watchdogTimer);
            _watchdogTimer = null;
        }
    }
}

DiscoveryHeartbeatService.STALE_THRESHOLD_SECONDS = STALE_THRESHOLD_SECONDS;
DiscoveryHeartbeatService.STALE_THRESHOLD_MS = STALE_THRESHOLD_MS;
DiscoveryHeartbeatService.SETTING_KEY_DEFAULT_SECONDS = SETTING_KEY_DEFAULT_SECONDS;
DiscoveryHeartbeatService.SETTING_KEY_REGION_OVERRIDES = SETTING_KEY_REGION_OVERRIDES;
DiscoveryHeartbeatService.DEFAULT_REGION_STALE_OVERRIDES = DEFAULT_REGION_STALE_OVERRIDES;
DiscoveryHeartbeatService.REGION_STALE_THRESHOLDS_SECONDS = REGION_STALE_THRESHOLDS_SECONDS;
DiscoveryHeartbeatService.WATCHDOG_INTERVAL_MS = WATCHDOG_INTERVAL_MS;
DiscoveryHeartbeatService.sanitizeThresholdSeconds = sanitizeThresholdSeconds;
DiscoveryHeartbeatService.sanitizeRegionOverrides = sanitizeRegionOverrides;
DiscoveryHeartbeatService.resolveStaleThresholdSecondsFromConfig = resolveStaleThresholdSecondsFromConfig;
DiscoveryHeartbeatService.resolveAssetRegion = resolveAssetRegion;
DiscoveryHeartbeatService.parseUtcTimestampMs = parseUtcTimestampMs;

module.exports = DiscoveryHeartbeatService;
