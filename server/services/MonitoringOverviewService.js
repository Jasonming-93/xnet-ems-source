const { R } = require("redbean-node");
const DiscoveryHeartbeatService = require("./DiscoveryHeartbeatService");

function parseCustomJson(raw) {
    if (!raw) {
        return {};
    }
    if (typeof raw === "object") {
        return raw;
    }
    try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
        return {};
    }
}

function parseTimestampMs(ts) {
    if (!ts) {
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
    const ms = Date.parse(normalized);
    if (Number.isFinite(ms)) {
        return ms;
    }
    const fallback = Date.parse(raw);
    return Number.isFinite(fallback) ? fallback : null;
}

function resolveRegionName(asset, cfg) {
    const candidates = [asset.warehouse_location, cfg.region, cfg.discovery_region];
    for (const c of candidates) {
        if (c && String(c).trim() && String(c).trim().toLowerCase() !== "default") {
            return String(c).trim();
        }
    }
    return "";
}

/**
 * Pure computation of stale/silent regions from inventory asset rows.
 * A region is considered stale if it has at least one discovery-reported device
 * (with `custom_json.last_seen_at`) and the MOST RECENT `last_seen_at` across
 * the entire region is older than `thresholdMs` (default 11 minutes).
 *
 * @param {Array<object>} assets inventory_assets rows
 * @param {object} [opts]
 * @param {number} [opts.nowMs] current epoch ms
 * @param {number} [opts.thresholdMs] staleness threshold ms
 * @returns {Array<object>} stale region summaries sorted by staleness desc
 */
function computeStaleRegions(assets, { nowMs = Date.now(), thresholdMs = null, staleConfig = null } = {}) {
    const byRegion = new Map();

    for (const asset of assets || []) {
        const cfg = parseCustomJson(asset.custom_json);
        const lastSeenMs = parseTimestampMs(cfg.last_seen_at);
        if (lastSeenMs == null) {
            continue;
        }
        const region = resolveRegionName(asset, cfg);
        if (!region) {
            continue;
        }

        const key = region.toLowerCase();
        let entry = byRegion.get(key);
        if (!entry) {
            entry = {
                region,
                latestSeenMs: lastSeenMs,
                latestSeenAt: cfg.last_seen_at,
                deviceCount: 0,
                deployedCount: 0,
            };
            byRegion.set(key, entry);
        }

        entry.deviceCount += 1;
        if (asset.lifecycle_state === "deployed" && asset.current_monitor_id) {
            entry.deployedCount += 1;
        }
        if (lastSeenMs > entry.latestSeenMs) {
            entry.latestSeenMs = lastSeenMs;
            entry.latestSeenAt = cfg.last_seen_at;
        }
    }

    const stale = [];
    for (const entry of byRegion.values()) {
        const regionThresholdMs = thresholdMs ?? (
            DiscoveryHeartbeatService.resolveStaleThresholdSecondsFromConfig(entry.region, staleConfig) * 1000
        );
        const ageMs = nowMs - entry.latestSeenMs;
        if (ageMs >= regionThresholdMs) {
            stale.push({
                region: entry.region,
                latestSeenAt: entry.latestSeenAt,
                staleMinutes: Math.max(1, Math.floor(ageMs / 60000)),
                thresholdSeconds: Math.round(regionThresholdMs / 1000),
                deviceCount: entry.deviceCount,
                deployedCount: entry.deployedCount,
            });
        }
    }

    stale.sort((a, b) => b.staleMinutes - a.staleMinutes || a.region.localeCompare(b.region));
    return stale;
}

class MonitoringOverviewService {
    /**
     * Build lightweight monitoring overview for UI badges and stale-region alerts.
     * Read-only; never modifies upstream tables or state.
     * @param {object} [opts]
     * @param {number} [opts.nowMs]
     * @param {number} [opts.thresholdMs]
     * @returns {Promise<object>}
     */
    static async getOverview(opts = {}) {
        const nowMs = opts.nowMs ?? Date.now();
        const staleConfig = opts.staleConfig ?? await DiscoveryHeartbeatService.getStaleThresholdConfig();
        const explicitThresholdMs = opts.thresholdMs ?? null;
        const defaultThresholdMs = explicitThresholdMs ?? (staleConfig.defaultSeconds * 1000);
        const allowedSet = Array.isArray(opts.allowedRegions)
            ? new Set(opts.allowedRegions.map((r) => String(r || "").trim().toLowerCase()).filter(Boolean))
            : null;

        let assets = [];
        try {
            assets = await R.getAll(
                "SELECT id, lifecycle_state, current_monitor_id, warehouse_location, custom_json FROM inventory_assets"
            );
        } catch {
            assets = [];
        }

        if (allowedSet) {
            assets = assets.filter((a) => {
                const cfg = parseCustomJson(a.custom_json);
                const reg = resolveRegionName(a, cfg).toLowerCase();
                return Boolean(reg && allowedSet.has(reg));
            });
        }

        let undeployedCount = 0;
        for (const a of assets) {
            if (a.lifecycle_state === "inventory" || a.lifecycle_state === "staging") {
                undeployedCount += 1;
            }
        }

        let pendingDiscoveryCount = 0;
        try {
            if (allowedSet) {
                const pendingRows = await R.getAll(
                    "SELECT region FROM discovered_assets WHERE status = 'pending'"
                );
                for (const row of pendingRows) {
                    const reg = String(row.region || "").trim().toLowerCase();
                    if (reg && allowedSet.has(reg)) {
                        pendingDiscoveryCount += 1;
                    }
                }
            } else {
                const pendingRow = await R.getRow(
                    "SELECT COUNT(*) AS cnt FROM discovered_assets WHERE status = 'pending'"
                );
                pendingDiscoveryCount = Number(pendingRow?.cnt || 0);
            }
        } catch {
            pendingDiscoveryCount = 0;
        }

        const staleRegions = computeStaleRegions(assets, { nowMs, thresholdMs: explicitThresholdMs, staleConfig });

        let regionOverrides = staleConfig.regionOverrides || {};
        if (allowedSet) {
            const scopedOverrides = {};
            for (const [k, v] of Object.entries(regionOverrides)) {
                if (allowedSet.has(String(k || "").trim().toLowerCase())) {
                    scopedOverrides[k] = v;
                }
            }
            regionOverrides = scopedOverrides;
        }

        return {
            undeployedCount,
            pendingDiscoveryCount,
            staleRegions,
            staleConfig: {
                defaultSeconds: staleConfig.defaultSeconds,
                regionOverrides,
            },
            thresholdMinutes: Math.round(defaultThresholdMs / 60000),
            checkedAt: new Date(nowMs).toISOString(),
        };
    }
}

MonitoringOverviewService.computeStaleRegions = computeStaleRegions;
MonitoringOverviewService.parseTimestampMs = parseTimestampMs;

module.exports = MonitoringOverviewService;
