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

dayjs.extend(utc);

const STALE_THRESHOLD_SECONDS = 660; // 11 minutes (2x 5m report interval + 1m grace)
const STALE_THRESHOLD_MS = STALE_THRESHOLD_SECONDS * 1000;
const WATCHDOG_INTERVAL_MS = 60 * 1000; // Sweep every 60 seconds
const PPPOE_DEVICE_TYPE = "pppoe_customer";

let _watchdogTimer = null;
let _sweepInFlight = false;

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
                io.to(monitorBean.user_id).emit("heartbeat", bean.toJSON());
                Monitor.sendStats(io, monitorBean.id, monitorBean.user_id);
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

        let converted = false;
        let updatedInterval = false;

        if (monitorBean.type === "ping") {
            monitorBean.type = "push";
            if (!monitorBean.push_token) {
                monitorBean.push_token = crypto.randomBytes(10).toString("hex");
            }
            monitorBean.interval = STALE_THRESHOLD_SECONDS;
            monitorBean.retryInterval = STALE_THRESHOLD_SECONDS;
            monitorBean.maxretries = 0;
            await R.store(monitorBean);
            converted = true;
            log.info(
                "discovery-hb",
                `Converted discovery-driven ONU monitor #${monitorBean.id} ('${monitorBean.name}') from ping -> push (interval=${STALE_THRESHOLD_SECONDS}s)`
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
        } else if (monitorBean.type === "push" && Number(monitorBean.interval) < STALE_THRESHOLD_SECONDS) {
            monitorBean.interval = STALE_THRESHOLD_SECONDS;
            monitorBean.retryInterval = STALE_THRESHOLD_SECONDS;
            await R.store(monitorBean);
            updatedInterval = true;
        }

        if (converted || updatedInterval) {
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

        const { monitorBean, converted } = await DiscoveryHeartbeatService.ensureMonitorPushDriven(
            asset.current_monitor_id,
            {
                io: options.io,
                server: options.server,
                assetId: asset.id,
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
            `SELECT ia.id AS asset_id, ia.device_type, ia.tags_json, ia.custom_json,
                    m.id AS monitor_id, m.type AS monitor_type, m.interval AS monitor_interval
             FROM inventory_assets ia
             JOIN monitor m ON m.id = ia.current_monitor_id
             WHERE ia.lifecycle_state = 'deployed'
               AND ia.current_monitor_id IS NOT NULL
               AND m.type != 'group'
             ORDER BY m.id ASC`
        );

        let converted = 0;
        let alignedPppoe = 0;

        for (const row of rows) {
            const cfg = safeParseJson(row.custom_json, {});
            if (isTestDataAsset(row, cfg)) {
                continue;
            }

            if (row.device_type === PPPOE_DEVICE_TYPE) {
                if (row.monitor_type === "push" && Number(row.monitor_interval) < STALE_THRESHOLD_SECONDS) {
                    await R.exec(
                        "UPDATE monitor SET interval = ?, retry_interval = ? WHERE id = ?",
                        [STALE_THRESHOLD_SECONDS, STALE_THRESHOLD_SECONDS, row.monitor_id]
                    );
                    alignedPppoe++;
                }
                continue;
            }

            // Deployed ONU that has been reported by MikroTik discovery -> convert ping -> push
            if (row.monitor_type === "ping" && (cfg.last_seen_at || cfg.discovery_region)) {
                const res = await DiscoveryHeartbeatService.ensureMonitorPushDriven(row.monitor_id, {
                    assetId: row.asset_id,
                    startPushTimer: false, // server.js calls startMonitors() right after startup backfill
                });
                if (res.converted) {
                    converted++;
                }
            }
        }

        if (converted > 0 || alignedPppoe > 0) {
            apicache.clear();
            log.info(
                "discovery-hb",
                `Startup backfill completed: converted=${converted} ONU ping->push, alignedPppoe=${alignedPppoe}`
            );
        }

        return { scanned: rows.length, converted, alignedPppoe };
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
        const thresholdMs = Number(options.staleThresholdMs) > 0
            ? Number(options.staleThresholdMs)
            : STALE_THRESHOLD_MS;
        const thresholdMins = Math.round(thresholdMs / 60000);

        const rows = await R.getAll(
            `SELECT ia.id AS asset_id, ia.device_type, ia.tags_json, ia.custom_json,
                    m.id AS monitor_id, m.type AS monitor_type, m.active AS monitor_active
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

            checked++;
            const ageMs = nowMs - lastSeenMs;
            if (ageMs <= thresholdMs) {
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
                // Already DOWN; avoid spamming redundant DOWN beats on every 60s sweep
                continue;
            }

            const staleMinutes = Math.floor(ageMs / 60000);
            const label = isPppoe ? "PPPoE" : "ONU";
            const msg = `${label} Offline: no discovery report for ${staleMinutes}m (> ${thresholdMins}m, last seen ${cfg.last_seen_at})`;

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
DiscoveryHeartbeatService.WATCHDOG_INTERVAL_MS = WATCHDOG_INTERVAL_MS;
DiscoveryHeartbeatService.parseUtcTimestampMs = parseUtcTimestampMs;

module.exports = DiscoveryHeartbeatService;
