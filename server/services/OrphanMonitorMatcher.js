/**
 * OrphanMonitorMatcher.js
 * ============================================================
 * X-NET EMS — Same-Region & Same-IP Unbound (Orphan) Monitor Matcher
 *
 * When deploying an unbound inventory asset, finds an existing unbound
 * monitor belonging to the same user with matching region + IP so deploy
 * reuses and takes over the orphan monitor instead of creating a duplicate.
 *
 * Additive helper; does not alter upstream Uptime Kuma behavior when no
 * inventory asset is involved.
 */

const { R } = require("redbean-node");
const RegionTagService = require("./RegionTagService");

const IPV4_REGEX = /\b(\d{1,3}(?:\.\d{1,3}){3})\b/;

function safeParseJson(raw, fallback) {
    if (!raw) return fallback;
    if (typeof raw === "object") return raw;
    try {
        const parsed = JSON.parse(raw);
        return parsed ?? fallback;
    } catch {
        return fallback;
    }
}

function normalizeHostOrIp(raw) {
    if (raw === null || raw === undefined) return null;
    let s = String(raw).trim();
    if (!s) return null;

    // Strip protocol if URL
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(s)) {
        try {
            const parsed = new URL(s);
            if (parsed.hostname) {
                return parsed.hostname.trim().toLowerCase();
            }
        } catch {
            s = s.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, "");
        }
    }

    // Strip path/query and port if present
    s = s.split("/")[0].split("?")[0].trim();
    if (s.includes(":") && !s.startsWith("[")) {
        s = s.split(":")[0].trim();
    }

    return s ? s.toLowerCase() : null;
}

function extractIpFromName(name) {
    if (!name) return null;
    const match = String(name).match(IPV4_REGEX);
    return match ? match[1].toLowerCase() : null;
}

function extractAssetIp(asset, monitorPayload = null) {
    const cfg = safeParseJson(asset?.custom_json ?? asset?.customJson, {});
    const candidates = [
        cfg.ip,
        cfg.management_ip,
        cfg.hostname,
        cfg.url,
        monitorPayload?.hostname,
        monitorPayload?.url,
        asset?.asset_code,
    ];
    for (const c of candidates) {
        const norm = normalizeHostOrIp(c);
        if (norm) return norm;
    }
    return null;
}

function normalizeRegion(raw) {
    if (raw === null || raw === undefined) return null;
    const s = String(raw).trim();
    if (!s || s.toLowerCase() === "default") return null;
    return s.toLowerCase();
}

async function getMonitorRegionSignals(monitorRow) {
    const regions = new Set();

    // 1) Tags on monitor (RegionTagService applies region tags here)
    try {
        const tags = await R.getAll(
            `SELECT t.name
             FROM monitor_tag mt
             INNER JOIN tag t ON t.id = mt.tag_id
             WHERE mt.monitor_id = ?`,
            [monitorRow.id]
        );
        for (const t of tags) {
            const norm = normalizeRegion(t.name);
            if (norm) regions.add(norm);
        }
    } catch { /* ignore */ }

    // 2) Parent group monitor name
    if (monitorRow.parent) {
        try {
            const parentName = await R.getCell(
                "SELECT name FROM monitor WHERE id = ? AND type = 'group'",
                [monitorRow.parent]
            );
            const norm = normalizeRegion(parentName);
            if (norm) regions.add(norm);
        } catch { /* ignore */ }
    }

    // 3) Status page group name
    try {
        const spGroups = await R.getAll(
            `SELECT g.name
             FROM monitor_group mg
             INNER JOIN \`group\` g ON g.id = mg.group_id
             WHERE mg.monitor_id = ?`,
            [monitorRow.id]
        );
        for (const g of spGroups) {
            const norm = normalizeRegion(g.name);
            if (norm) regions.add(norm);
        }
    } catch { /* ignore */ }

    // 4) monitor_assets.district
    try {
        const district = await R.getCell(
            "SELECT district FROM monitor_assets WHERE monitor_id = ?",
            [monitorRow.id]
        );
        const norm = normalizeRegion(district);
        if (norm) regions.add(norm);
    } catch { /* ignore */ }

    return regions;
}

class OrphanMonitorMatcher {
    /**
     * Find an unbound (orphan) monitor for the given user that matches
     * the inventory asset's region and IP.
     *
     * @param {object} params
     * @param {number|string} params.userId
     * @param {object} params.asset
     * @param {object|null} [params.monitorPayload]
     * @returns {Promise<object|null>} Matching monitor row or null
     */
    static async findReusableOrphanMonitor({ userId, asset, monitorPayload = null } = {}) {
        if (!userId || !asset) return null;

        const targetIp = extractAssetIp(asset, monitorPayload);
        if (!targetIp) return null;

        let assetRegionRaw = await RegionTagService.resolveAssetRegion(asset);
        if (!assetRegionRaw && monitorPayload?.district) {
            assetRegionRaw = monitorPayload.district;
        }
        const targetRegion = normalizeRegion(assetRegionRaw);

        // Fetch unbound non-group monitors owned by this user, oldest first (preserve longest history)
        const candidates = await R.getAll(
            `SELECT m.id, m.name, m.type, m.hostname, m.url, m.parent
             FROM monitor m
             WHERE m.user_id = ?
               AND m.type != 'group'
               AND m.id NOT IN (
                   SELECT current_monitor_id
                   FROM inventory_assets
                   WHERE current_monitor_id IS NOT NULL
               )
             ORDER BY m.id ASC`,
            [userId]
        );

        if (!candidates || candidates.length === 0) {
            return null;
        }

        // Exclude regional MikroTik root monitors if table exists
        let rootMonitorIds = new Set();
        try {
            const roots = await R.getAll(
                "SELECT monitor_id FROM regional_mikrotik_roots WHERE monitor_id IS NOT NULL"
            );
            rootMonitorIds = new Set(roots.map((r) => Number(r.monitor_id)));
        } catch {
            // Table may not exist in older minimal DBs
        }

        for (const m of candidates) {
            if (rootMonitorIds.has(Number(m.id))) {
                continue;
            }

            // 1) IP match check
            const monitorIps = new Set(
                [
                    normalizeHostOrIp(m.hostname),
                    normalizeHostOrIp(m.url),
                    normalizeHostOrIp(m.name),
                    extractIpFromName(m.name),
                ].filter(Boolean)
            );
            if (!monitorIps.has(targetIp)) {
                continue;
            }

            // 2) Region match check
            const monitorRegions = await getMonitorRegionSignals(m);
            const nameLower = String(m.name || "").trim().toLowerCase();

            if (targetRegion) {
                const regionMatched =
                    monitorRegions.has(targetRegion) ||
                    nameLower.startsWith(`${targetRegion} `);
                if (regionMatched) {
                    return m;
                }
            } else if (monitorRegions.size === 0) {
                // Both asset and orphan monitor have no region: safe exact IP reuse
                return m;
            }
        }

        return null;
    }
}

OrphanMonitorMatcher.normalizeHostOrIp = normalizeHostOrIp;
OrphanMonitorMatcher.extractAssetIp = extractAssetIp;

module.exports = OrphanMonitorMatcher;
