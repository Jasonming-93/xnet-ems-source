/**
 * Pure monitoring UX helper functions (ES module, zero side effects).
 * Used for offline-first sorting, prominent last-report time formatting,
 * and client-side stale-region detection.
 */

export const STALE_THRESHOLD_MS = 11 * 60 * 1000;
export const REGION_STALE_THRESHOLDS_MS = Object.freeze({
    brookside: 90 * 1000,
    kawangware: 90 * 1000,
});

export function getRegionStaleThresholdMs(region, staleConfig = null) {
    const defaultMs = (staleConfig && Number(staleConfig.defaultSeconds) >= 30)
        ? Number(staleConfig.defaultSeconds) * 1000
        : STALE_THRESHOLD_MS;

    if (!region) {
        return defaultMs;
    }
    const key = String(region).trim().toLowerCase();
    if (!key || key === "default") {
        return defaultMs;
    }

    if (staleConfig && staleConfig.regionOverrides && typeof staleConfig.regionOverrides === "object") {
        for (const [k, v] of Object.entries(staleConfig.regionOverrides)) {
            if (String(k).trim().toLowerCase() === key && Number(v) >= 30) {
                return Number(v) * 1000;
            }
        }
        return defaultMs;
    }

    if (Object.prototype.hasOwnProperty.call(REGION_STALE_THRESHOLDS_MS, key)) {
        return REGION_STALE_THRESHOLDS_MS[key];
    }
    return defaultMs;
}

/**
 * Parse a heartbeat/discovery timestamp string or epoch ms into epoch ms.
 * Handles both ISO-8601 (`2026-12-13T10:00:00Z`) and SQLite UTC (`2026-12-13 10:00:00`).
 * @param {string|number|null|undefined} ts
 * @returns {number|null}
 */
export function parseReportTimestampMs(ts) {
    if (ts == null || ts === "") {
        return null;
    }
    if (typeof ts === "number" && Number.isFinite(ts)) {
        return ts;
    }
    const raw = String(ts).trim();
    if (!raw) {
        return null;
    }
    const normalized = raw.includes("T") ? raw : raw.replace(" ", "T") + (raw.endsWith("Z") ? "" : "Z");
    const parsed = Date.parse(normalized);
    if (Number.isFinite(parsed)) {
        return parsed;
    }
    const fallback = Date.parse(raw);
    return Number.isFinite(fallback) ? fallback : null;
}

/**
 * Return effective numeric status for a monitor (0=DOWN, 1=UP, 2=PENDING, 3=MAINTENANCE).
 * @param {object} monitor
 * @param {object} lastHeartbeatList
 * @returns {number|null}
 */
export function getEffectiveMonitorStatus(monitor, lastHeartbeatList = {}) {
    if (!monitor) {
        return null;
    }
    const hb = lastHeartbeatList?.[monitor.id];
    if (hb && hb.status !== undefined && hb.status !== null) {
        return Number(hb.status);
    }
    if (monitor.status !== undefined && monitor.status !== null) {
        return Number(monitor.status);
    }
    return null;
}

/**
 * Compute sort priority for a monitor (lower number = shown higher in list).
 * Priority order:
 *   0: Active DOWN (or active group containing any active DOWN child)
 *   1: Active PENDING / unknown (or group with PENDING child)
 *   2: Active UP
 *   3: Active MAINTENANCE
 *   4: Paused / inactive
 * @param {object} monitor
 * @param {object} lastHeartbeatList
 * @param {object} monitorList
 * @returns {number}
 */
export function getMonitorSortPriority(monitor, lastHeartbeatList = {}, monitorList = {}) {
    if (!monitor || monitor.active === false) {
        return 4;
    }

    if (monitor.type === "group") {
        let bestChild = null;
        for (const m of Object.values(monitorList || {})) {
            if (m && m.parent === monitor.id && m.active !== false) {
                const p = getMonitorSortPriority(m, lastHeartbeatList, monitorList);
                if (bestChild === null || p < bestChild) {
                    bestChild = p;
                }
            }
        }
        if (bestChild !== null) {
            return bestChild;
        }
    }

    const status = getEffectiveMonitorStatus(monitor, lastHeartbeatList);
    if (status === 0) {
        return 0; // DOWN first
    }
    if (status === 2) {
        return 1; // PENDING second
    }
    if (status === 1) {
        return 2; // UP third
    }
    if (status === 3) {
        return 3; // MAINTENANCE fourth
    }
    return 2;
}

/**
 * Compute sort priority for an inventory asset (lower = shown higher in list).
 * Priority order:
 *   0: Deployed & Offline (DOWN)
 *   1: Deployed & Pending
 *   2: Undeployed (inventory / staging)
 *   3: Deployed & Online (UP)
 *   4: Other (maintenance / retired)
 * @param {object} asset
 * @param {object} lastHeartbeatList
 * @returns {number}
 */
export function getAssetSortPriority(asset, lastHeartbeatList = {}) {
    if (!asset) {
        return 4;
    }
    if (asset.lifecycle_state === "deployed") {
        const s = asset.current_monitor_id ? lastHeartbeatList?.[asset.current_monitor_id]?.status : undefined;
        if (s === 0) {
            return 0;
        }
        if (s === 1) {
            return 3;
        }
        if (asset.device_type === "pppoe_customer") {
            const cfg = parseAssetConfig(asset);
            if (cfg.pppoe_online === false) {
                return 0;
            }
            if (cfg.pppoe_online === true) {
                return 3;
            }
        }
        return 1;
    }
    if (asset.lifecycle_state === "inventory" || asset.lifecycle_state === "staging") {
        return 2;
    }
    return 4;
}

function parseAssetConfig(asset) {
    const raw = asset?.custom_json;
    if (!raw) {
        return {};
    }
    if (typeof raw === "object") {
        return raw;
    }
    try {
        return JSON.parse(raw) || {};
    } catch {
        return {};
    }
}

/**
 * Format a report/heartbeat timestamp as a concise, prominent relative time label.
 * @param {string|number|null|undefined} ts
 * @param {object} [opts]
 * @param {number} [opts.nowMs]
 * @param {number} [opts.thresholdMs]
 * @param {boolean} [opts.isZh]
 * @returns {{ label: string, stale: boolean, ageMinutes: number } | null}
 */
export function formatRelativeReportTime(
    ts,
    { nowMs = Date.now(), thresholdMs = null, region = null, staleConfig = null, isZh = true } = {}
) {
    const ms = parseReportTimestampMs(ts);
    if (ms == null) {
        return null;
    }
    const effectiveThresholdMs = thresholdMs ?? getRegionStaleThresholdMs(region, staleConfig);
    const diffMs = Math.max(0, nowMs - ms);
    const ageMinutes = Math.floor(diffMs / 60000);
    const stale = diffMs >= effectiveThresholdMs;

    let label;
    if (diffMs < 60000) {
        label = isZh ? "刚刚" : "Just now";
    } else if (ageMinutes < 60) {
        label = isZh ? `${ageMinutes}分钟前` : `${ageMinutes}m ago`;
    } else if (ageMinutes < 1440) {
        const hours = Math.floor(ageMinutes / 60);
        label = isZh ? `${hours}小时前` : `${hours}h ago`;
    } else {
        const days = Math.floor(ageMinutes / 1440);
        label = isZh ? `${days}天前` : `${days}d ago`;
    }

    return { label, stale, ageMinutes };
}

/**
 * Client-side stale-region detector from loaded inventory assets.
 * @param {Array<object>} assets
 * @param {object} [opts]
 * @returns {Array<{ region: string, latestSeenAt: string, staleMinutes: number, deviceCount: number }>}
 */
export function computeStaleRegionsFromAssets(
    assets,
    { nowMs = Date.now(), thresholdMs = null, staleConfig = null } = {}
) {
    const byRegion = new Map();
    for (const asset of assets || []) {
        const cfg = parseAssetConfig(asset);
        const ms = parseReportTimestampMs(cfg.last_seen_at);
        if (ms == null) {
            continue;
        }
        const candidates = [asset.warehouse_location, cfg.region, cfg.discovery_region];
        let region = "";
        for (const c of candidates) {
            if (c && String(c).trim() && String(c).trim().toLowerCase() !== "default") {
                region = String(c).trim();
                break;
            }
        }
        if (!region) {
            continue;
        }
        const key = region.toLowerCase();
        const existing = byRegion.get(key);
        if (!existing) {
            byRegion.set(key, {
                region,
                latestSeenMs: ms,
                latestSeenAt: cfg.last_seen_at,
                deviceCount: 1,
            });
        } else {
            existing.deviceCount += 1;
            if (ms > existing.latestSeenMs) {
                existing.latestSeenMs = ms;
                existing.latestSeenAt = cfg.last_seen_at;
            }
        }
    }

    const result = [];
    for (const item of byRegion.values()) {
        const regionThresholdMs = thresholdMs ?? getRegionStaleThresholdMs(item.region, staleConfig);
        const ageMs = nowMs - item.latestSeenMs;
        if (ageMs >= regionThresholdMs) {
            result.push({
                region: item.region,
                latestSeenAt: item.latestSeenAt,
                staleMinutes: Math.max(1, Math.floor(ageMs / 60000)),
                deviceCount: item.deviceCount,
            });
        }
    }
    result.sort((a, b) => b.staleMinutes - a.staleMinutes || a.region.localeCompare(b.region));
    return result;
}
