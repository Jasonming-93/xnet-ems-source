import { formatRelativeReportTime } from "./monitoringHelpers.js";

/**
 * Check whether a topology link value (data/power cable) is configured.
 * Returns false for empty, null, undefined, or "none" (case-insensitive).
 * @param {string|null|undefined} linkVal
 * @returns {boolean}
 */
export function hasConfiguredLink(linkVal) {
    if (linkVal == null) {
        return false;
    }
    const normalized = String(linkVal).trim().toLowerCase();
    return normalized.length > 0 && normalized !== "none";
}

/**
 * Map numeric monitor status to semantic key & visual badge class.
 * Uses existing Uptime Kuma i18n keys without modifying language packs.
 * @param {number|string|null|undefined} status
 * @returns {{ i18nKey: string, fallback: string, cls: string, isOffline: boolean }}
 */
export function getPopupStatusInfo(status) {
    const code = status === null || status === undefined || status === "" ? null : Number(status);
    if (code === 1) {
        return { i18nKey: "Up", fallback: "Up", cls: "status-up", isOffline: false };
    }
    if (code === 0) {
        return { i18nKey: "Down", fallback: "Down", cls: "status-down", isOffline: true };
    }
    if (code === 2) {
        return { i18nKey: "Pending", fallback: "Pending", cls: "status-pending", isOffline: false };
    }
    if (code === 3) {
        return { i18nKey: "Maintenance", fallback: "Maintenance", cls: "status-maintenance", isOffline: false };
    }
    return { i18nKey: "Unknown", fallback: "Unknown", cls: "status-unknown", isOffline: false };
}

/**
 * Format coordinates as clean read-only string ("lat, lng").
 * @param {number|string|null|undefined} lat
 * @param {number|string|null|undefined} lng
 * @param {number} [digits=5]
 * @returns {string}
 */
export function formatPopupCoords(lat, lng, digits = 5) {
    const latNum = lat !== null && lat !== undefined && lat !== "" ? Number(lat) : NaN;
    const lngNum = lng !== null && lng !== undefined && lng !== "" ? Number(lng) : NaN;
    if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) {
        return "—";
    }
    return `${latNum.toFixed(digits)}, ${lngNum.toFixed(digits)}`;
}

/**
 * Format monitor lastSeen timestamp for MapPopup display.
 * @param {string|number|null|undefined} lastSeen
 * @param {object} [opts]
 * @param {number|null} [opts.status]
 * @param {boolean} [opts.isZh]
 * @param {number} [opts.nowMs]
 * @returns {{ relative: string, raw: string, isAlert: boolean } | null}
 */
export function formatPopupLastSeen(lastSeen, { status = null, region = null, thresholdMs = null, staleConfig = null, isZh = true, nowMs = Date.now() } = {}) {
    if (!lastSeen) {
        return null;
    }
    const rel = formatRelativeReportTime(lastSeen, { nowMs, thresholdMs, region, staleConfig, isZh });
    if (!rel) {
        return null;
    }
    const raw = String(lastSeen).replace("T", " ").replace(/\.\d+Z$/, "");
    return {
        relative: rel.label,
        raw,
        isAlert: rel.stale || Number(status) === 0,
    };
}
