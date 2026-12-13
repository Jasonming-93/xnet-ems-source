/**
 * Pure helper functions for X-NET Topology Upstream Selector.
 * Supports region filtering, MikroTik root prioritization, and IP suffix / name search.
 */

const SYSTEM_TAG_NAMES = new Set(["test-data", "pppoe"]);

/**
 * Resolve a monitor's logical region name from its explicit fields, parent group, or region tags.
 * @param {object|null|undefined} monitor
 * @param {object} [monitorList={}]
 * @returns {string}
 */
export function resolveMonitorRegion(monitor, monitorList = {}) {
    if (!monitor || typeof monitor !== "object") {
        return "";
    }

    const directCandidates = [monitor.mikrotikRegion, monitor.district];
    for (const c of directCandidates) {
        if (c && String(c).trim() && String(c).trim().toLowerCase() !== "default") {
            return String(c).trim();
        }
    }

    if (monitor.parent != null && monitorList?.[monitor.parent]?.name) {
        const parentName = String(monitorList[monitor.parent].name).trim();
        if (parentName && parentName.toLowerCase() !== "default") {
            return parentName;
        }
    }

    if (Array.isArray(monitor.tags)) {
        for (const tag of monitor.tags) {
            const name = String(tag?.name || "").trim();
            if (name && !SYSTEM_TAG_NAMES.has(name.toLowerCase())) {
                return name;
            }
        }
    }

    return "";
}

/**
 * Determine whether a monitor is a regional MikroTik / router root node.
 * @param {object|null|undefined} monitor
 * @returns {boolean}
 */
export function isMikrotikOrRouterNode(monitor) {
    if (!monitor || typeof monitor !== "object") {
        return false;
    }
    if (monitor.isMikrotikRoot) {
        return true;
    }
    if (monitor.device_role === "router") {
        return true;
    }
    return /mikrotik/i.test(String(monitor.name || ""));
}

/**
 * Match a candidate upstream monitor against a user search query.
 * Supports IP suffix search (e.g. "41", ".41", "11.41" matches "172.16.11.41"),
 * full IP/hostname, device name, MikroTik name, or MAC address.
 * @param {object} monitor
 * @param {string} query
 * @returns {boolean}
 */
export function matchesUpstreamQuery(monitor, query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) {
        return true;
    }

    const normalizedDigits = q.startsWith(".") ? q.slice(1) : q;
    const fields = [
        monitor?.name,
        monitor?.hostname,
        monitor?.url,
        monitor?.macAddress,
        monitor?.mikrotikRegion,
        monitor?.district,
    ]
        .filter(Boolean)
        .map((v) => String(v).toLowerCase());

    for (const f of fields) {
        if (f.includes(q)) {
            return true;
        }
        // IP suffix convenience: ".41" or "41" matches ".41" at the end of an IPv4 address
        if (normalizedDigits && /^\d{1,3}(\.\d{1,3})*$/.test(normalizedDigits)) {
            if (f.endsWith(`.${normalizedDigits}`) || f === normalizedDigits) {
                return true;
            }
        }
    }

    return false;
}

function naturalCompare(a, b) {
    return String(a || "").localeCompare(String(b || ""), undefined, { numeric: true, sensitivity: "base" });
}

/**
 * Build filtered, grouped upstream candidates for TopologyRelationForm.
 * Always prioritizes regional MikroTik root nodes ahead of regular devices,
 * and preserves an already-selected upstream ID even when filters narrow the list.
 *
 * @param {object} params
 * @param {object} params.monitorList
 * @param {object} params.currentMonitor
 * @param {string} [params.selectedRegion=""]
 * @param {string} [params.searchQuery=""]
 * @param {number|string|null} [params.selectedId=null]
 * @returns {{
 *   availableRegions: string[],
 *   mikrotikRoots: Array<object>,
 *   devicesByRegion: Record<string, Array<object>>,
 *   totalMatches: number,
 * }}
 */
export function buildUpstreamCandidates({
    monitorList = {},
    currentMonitor = {},
    selectedRegion = "",
    searchQuery = "",
    selectedId = null,
} = {}) {
    const regionSet = new Map();
    const allEligible = [];

    for (const m of Object.values(monitorList || {})) {
        if (!m || m.id == null) {
            continue;
        }
        if (currentMonitor?.id != null && Number(m.id) === Number(currentMonitor.id)) {
            continue;
        }
        if (m.type === "group") {
            continue;
        }

        const region = resolveMonitorRegion(m, monitorList);
        if (region) {
            const key = region.toLowerCase();
            if (!regionSet.has(key)) {
                regionSet.set(key, region);
            }
        }
        allEligible.push({ monitor: m, region, isRoot: isMikrotikOrRouterNode(m) });
    }

    const currentRegion = resolveMonitorRegion(currentMonitor, monitorList);
    if (currentRegion && !regionSet.has(currentRegion.toLowerCase())) {
        regionSet.set(currentRegion.toLowerCase(), currentRegion);
    }

    const availableRegions = Array.from(regionSet.values()).sort(naturalCompare);
    const regionFilterLower = String(selectedRegion || "").trim().toLowerCase();

    const mikrotikRoots = [];
    const devicesByRegion = {};

    for (const item of allEligible) {
        const isCurrentlySelected = selectedId != null && Number(item.monitor.id) === Number(selectedId);
        const matchesRegion = !regionFilterLower || item.region.toLowerCase() === regionFilterLower;
        const matchesSearch = matchesUpstreamQuery(item.monitor, searchQuery);

        if (!isCurrentlySelected && (!matchesRegion || !matchesSearch)) {
            continue;
        }

        const entry = {
            ...item.monitor,
            _region: item.region,
            _isRoot: item.isRoot,
        };

        if (item.isRoot) {
            mikrotikRoots.push(entry);
        } else {
            const groupKey = item.region || "__UNGROUPED__";
            if (!devicesByRegion[groupKey]) {
                devicesByRegion[groupKey] = [];
            }
            devicesByRegion[groupKey].push(entry);
        }
    }

    mikrotikRoots.sort((a, b) => {
        // Same-region MikroTik first
        const aSame = regionFilterLower && a._region.toLowerCase() === regionFilterLower ? 0 : 1;
        const bSame = regionFilterLower && b._region.toLowerCase() === regionFilterLower ? 0 : 1;
        if (aSame !== bSame) {
            return aSame - bSame;
        }
        return naturalCompare(a.name, b.name);
    });

    const sortedDevicesByRegion = {};
    const keys = Object.keys(devicesByRegion).sort((a, b) => {
        if (a === "__UNGROUPED__") return 1;
        if (b === "__UNGROUPED__") return -1;
        return naturalCompare(a, b);
    });
    for (const key of keys) {
        sortedDevicesByRegion[key] = devicesByRegion[key].sort((a, b) => naturalCompare(a.name, b.name));
    }

    const deviceCount = Object.values(sortedDevicesByRegion).reduce((acc, arr) => acc + arr.length, 0);

    return {
        availableRegions,
        mikrotikRoots,
        devicesByRegion: sortedDevicesByRegion,
        totalMatches: mikrotikRoots.length + deviceCount,
    };
}
