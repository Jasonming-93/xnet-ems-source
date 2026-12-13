/**
 * InventoryDeployPreset.js
 * ============================================================
 * X-NET EMS — Deploy-from-Inventory Monitor Auto-Fill Helper
 *
 * Computes default monitor form fields when deploying an inventory asset
 * via `/add?inventoryAssetId=<id>` or selecting an asset in InventoryPickerPanel:
 *   1. name           = "<intranetIp>" (IP only; region is conveyed by group & region tag)
 *   2. url            = "http://<intranetIp>"
 *   3. type           = "ping" (placeholder until management tunnel is reachable; user can override)
 *   4. hostname       = "<intranetIp>"
 *   5. interval       = 60 (seconds)
 *   6. maxretries     = 2
 *   7. timeout        = 10 (seconds)
 *   8. resendInterval = 0
 *   9. latitude / longitude = asset coordinates (when valid)
 */

import {
    DEFAULT_DATA_CABLE_TYPE,
    DEFAULT_POWER_CABLE_TYPE,
} from "../constants/cableTypes.js";

const IPV4_REGEX = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

export const INVENTORY_DEPLOY_MONITOR_DEFAULTS = Object.freeze({
    interval: 60,
    maxretries: 2,
    timeout: 10,
    resendInterval: 0,
});

/**
 * Safely parse custom_json from an inventory asset.
 * @param {*} raw
 * @returns {object}
 */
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

/**
 * Strip http(s):// scheme, trailing path, and optional port from a host/URL string.
 * @param {string|null|undefined} value
 * @returns {string}
 */
function extractBareHost(value) {
    if (!value || typeof value !== "string") {
        return "";
    }
    const trimmed = value.trim();
    if (!trimmed) {
        return "";
    }
    if (IPV4_REGEX.test(trimmed)) {
        return trimmed;
    }
    const noScheme = trimmed.replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
    // Strip :port for IPv4 or simple hostname (preserve raw IPv6)
    if (/^[a-zA-Z0-9.-]+:\d{1,5}$/.test(noScheme)) {
        return noScheme.replace(/:\d+$/, "");
    }
    return noScheme;
}

/**
 * Resolve region display name and optional matching Group Monitor ID.
 * @param {object} asset
 * @param {object} preConfig
 * @param {Array<object>} groupList
 * @returns {{ region: string, groupId: number|null }}
 */
function resolveRegion(asset, preConfig, groupList) {
    const groups = Array.isArray(groupList) ? groupList : [];

    // 1. Prefer explicit group_id if that group monitor exists
    if (preConfig.group_id) {
        const matchedById = groups.find((g) => g && g.id === preConfig.group_id);
        if (matchedById && matchedById.name) {
            return { region: String(matchedById.name).trim(), groupId: matchedById.id };
        }
    }

    // 2. Fallback to asset.warehouse_location / custom_json.region / custom_json.discovery_region
    const candidates = [
        asset.warehouse_location,
        preConfig.region,
        preConfig.discovery_region,
    ];
    let region = "";
    for (const c of candidates) {
        if (c && String(c).trim() && String(c).trim().toLowerCase() !== "default") {
            region = String(c).trim();
            break;
        }
    }

    // 3. Try matching group monitor by region name (case-insensitive)
    let groupId = null;
    if (region) {
        const lower = region.toLowerCase();
        const matchedByName = groups.find(
            (g) => g && g.name && String(g.name).trim().toLowerCase() === lower
        );
        if (matchedByName) {
            groupId = matchedByName.id;
        }
    }

    return { region, groupId };
}

/**
 * Resolve the device's intranet IP (bare IP/host) from asset fields.
 * @param {object} asset
 * @param {object} preConfig
 * @returns {string}
 */
function resolveIntranetIp(asset, preConfig) {
    const assetCode = (asset.asset_code || "").trim();
    if (IPV4_REGEX.test(assetCode)) {
        return assetCode;
    }

    const lastKnownIp = extractBareHost(preConfig.last_known_ip);
    if (lastKnownIp) {
        return lastKnownIp;
    }

    const hostFromConfig = extractBareHost(preConfig.hostname);
    if (hostFromConfig) {
        return hostFromConfig;
    }

    // Extract embedded IPv4 from legacy "<Region> <IP>" asset_code if present
    const embeddedIpMatch = assetCode.match(/\b((?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3})\b/);
    if (embeddedIpMatch) {
        return embeddedIpMatch[1];
    }

    if (assetCode && !/\s/.test(assetCode)) {
        return extractBareHost(assetCode);
    }

    return "";
}

function parsePresetCoord(value, type) {
    if (value === null || value === undefined || value === "") {
        return null;
    }
    const num = Number(value);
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

/**
 * Build monitor form preset values from an inventory asset.
 *
 * @param {object} asset Inventory asset object from `getInventoryAsset`
 * @param {Array<object>} [groupList=[]] Available Group Monitor objects `{ id, name }`
 * @returns {object}
 */
export function buildInventoryDeployPreset(asset, groupList = []) {
    if (!asset || typeof asset !== "object") {
        return {
            type: "ping",
            name: "",
            hostname: "",
            url: "",
            ...INVENTORY_DEPLOY_MONITOR_DEFAULTS,
            device_role: "",
            macAddress: "",
            district: "",
            latitude: null,
            longitude: null,
            data_cable_type: DEFAULT_DATA_CABLE_TYPE,
            power_cable_type: DEFAULT_POWER_CABLE_TYPE,
            parent: null,
            tagIds: [],
        };
    }

    const preConfig = parseCustomJson(asset.custom_json ?? asset.customJson);
    const normalizedAsset = {
        ...asset,
        asset_code: asset.asset_code ?? asset.assetCode ?? "",
        mac_address: asset.mac_address ?? asset.macAddress ?? "",
        device_type: asset.device_type ?? asset.deviceType ?? "",
        warehouse_location: asset.warehouse_location ?? asset.warehouseLocation ?? null,
    };
    const { region, groupId } = resolveRegion(normalizedAsset, preConfig, groupList);
    const intranetIp = resolveIntranetIp(normalizedAsset, preConfig);
    const fallbackLabel = (normalizedAsset.asset_code || normalizedAsset.mac_address || "").trim();
    const isPppoeCustomer = normalizedAsset.device_type === "pppoe_customer";
    const name = isPppoeCustomer
        ? ((preConfig.pppoe_username || normalizedAsset.asset_code || intranetIp || fallbackLabel).trim())
        : (intranetIp || fallbackLabel);

    let url = "";
    if (intranetIp) {
        url = `http://${intranetIp}`;
    } else if (preConfig.hostname && String(preConfig.hostname).trim()) {
        const h = String(preConfig.hostname).trim();
        url = /^https?:\/\//i.test(h) ? h : `http://${h}`;
    }

    const latitude = parsePresetCoord(asset.latitude ?? preConfig.latitude ?? preConfig.lat, "lat");
    const longitude = parsePresetCoord(asset.longitude ?? preConfig.longitude ?? preConfig.lng, "lng");

    return {
        type: isPppoeCustomer ? "push" : "ping",
        name,
        hostname: intranetIp,
        url,
        ...INVENTORY_DEPLOY_MONITOR_DEFAULTS,
        device_role: normalizedAsset.device_type || "",
        macAddress: normalizedAsset.mac_address || preConfig.pppoe_caller_id || "",
        district: region,
        latitude,
        longitude,
        data_cable_type: preConfig.data_cable_type || DEFAULT_DATA_CABLE_TYPE,
        power_cable_type: preConfig.power_cable_type || DEFAULT_POWER_CABLE_TYPE,
        parent: groupId,
        tagIds: Array.isArray(preConfig.tag_ids) ? preConfig.tag_ids : [],
    };
}
