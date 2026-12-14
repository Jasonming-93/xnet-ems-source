/**
 * X-NET EMS — Audit Log Localization & Billing Region Name Normalizer
 *
 * Translates audit action types & summaries into the active UI language
 * (en / zh-CN / sw-KE) and normalizes region names to the billing system
 * canonical spelling (e.g. ATHI RIVER, Brookside, KAWANGWARE).
 */

const BILLING_CANONICAL_REGIONS = {
    "athi river": "ATHI RIVER",
    "brookside": "Brookside",
    "kawangware": "KAWANGWARE",
};

function safeParseJson(raw) {
    if (!raw) return null;
    if (typeof raw === "object") return raw;
    try {
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

/**
 * Normalize a region string (or comma-separated region list) to billing system canonical spelling.
 * Dynamically respects knownRegions from DB while enforcing billing canonical casing for known sites.
 *
 * @param {string|null|undefined} rawRegion
 * @param {Function} [t]
 * @param {string[]} [knownRegions]
 * @returns {string}
 */
export function formatAuditRegion(rawRegion, t = null, knownRegions = []) {
    const trimmed = String(rawRegion || "").trim();
    if (!trimmed) {
        return "-";
    }
    if (trimmed.toUpperCase() === "ALL") {
        return typeof t === "function" ? t("All Regions") : "All Regions";
    }

    const dynamicMap = new Map();
    for (const r of (knownRegions || [])) {
        const clean = String(r || "").trim();
        if (clean) {
            dynamicMap.set(clean.toLowerCase(), clean);
        }
    }
    for (const [k, v] of Object.entries(BILLING_CANONICAL_REGIONS)) {
        dynamicMap.set(k, v);
    }

    return trimmed
        .split(",")
        .map((part) => {
            const p = part.trim();
            if (!p) return "";
            if (p.toUpperCase() === "ALL") {
                return typeof t === "function" ? t("All Regions") : "All Regions";
            }
            return dynamicMap.get(p.toLowerCase()) || p;
        })
        .filter(Boolean)
        .join(", ");
}

const ACTION_KEY_MAP = {
    "monitor.create": "audit_action_monitor_create",
    "monitor.update": "audit_action_monitor_update",
    "monitor.delete": "audit_action_monitor_delete",
    "monitor.pause": "audit_action_monitor_pause",
    "monitor.resume": "audit_action_monitor_resume",
    "monitor.coords": "audit_action_monitor_coords",
    "monitor.cable_path": "audit_action_monitor_cable_path",
    "inventory.create": "audit_action_inventory_create",
    "inventory.update": "audit_action_inventory_update",
    "inventory.delete": "audit_action_inventory_delete",
    "inventory.bind": "audit_action_inventory_bind",
    "inventory.unbind": "audit_action_inventory_unbind",
    "inventory.lifecycle": "audit_action_inventory_lifecycle",
    "inventory.csv_import": "audit_action_inventory_csv_import",
    "inventory.kml_import": "audit_action_inventory_kml_import",
    "discovery.confirm": "audit_action_discovery_confirm",
    "discovery.ignore": "audit_action_discovery_ignore",
    "discovery.restore": "audit_action_discovery_restore",
    "discovery.rotate_secret": "audit_action_discovery_rotate_secret",
    "mikrotik.save": "audit_action_mikrotik_save",
    "mikrotik.delete": "audit_action_mikrotik_delete",
    "asset.upsert": "audit_action_asset_upsert",
    "employee.create": "audit_action_employee_create",
    "employee.update": "audit_action_employee_update",
    "employee.toggle": "audit_action_employee_toggle",
    "employee.delete": "audit_action_employee_delete",
    "employee.reset_password": "audit_action_employee_reset_password",
    "auth.change_password": "audit_action_auth_change_password",
    "settings.update": "audit_action_settings_update",
    "settings.offline_defaults": "audit_action_settings_offline_defaults",
    "heartbeat.clear_events": "audit_action_heartbeat_clear_events",
    "heartbeat.clear_heartbeats": "audit_action_heartbeat_clear_heartbeats",
    "heartbeat.clear_statistics": "audit_action_heartbeat_clear_statistics",
    "testdata.generate": "audit_action_testdata_generate",
    "testdata.clear": "audit_action_testdata_clear",
};

/**
 * Translate an audit action code into the active system language.
 *
 * @param {string} action
 * @param {Function} t
 * @returns {string}
 */
export function formatAuditAction(action, t) {
    const key = ACTION_KEY_MAP[action];
    if (key && typeof t === "function") {
        const translated = t(key);
        if (translated && translated !== key) {
            return translated;
        }
    }
    return action || "-";
}

function localizedRole(role, t) {
    if (role === "admin") return t("employeeRoleAdmin");
    if (role === "viewer") return t("employeeRoleViewer");
    if (role === "operator") return t("employeeRoleOperator");
    return role || "";
}

/**
 * Translate an audit log entry's summary into the active system language using
 * structured fields (after_json / before_json / target_id) with fallback parsing
 * of historical English summary text.
 *
 * @param {object} item
 * @param {Function} t
 * @param {string[]} [knownRegions]
 * @returns {string}
 */
export function formatAuditSummary(item, t, knownRegions = []) {
    if (!item || typeof t !== "function") {
        return item?.summary || "-";
    }

    const action = item.action || "";
    const raw = String(item.summary || "");
    const targetId = item.target_id != null ? String(item.target_id) : "";
    const after = safeParseJson(item.after_json);
    const before = safeParseJson(item.before_json);
    const region = formatAuditRegion(item.region, t, knownRegions);

    switch (action) {
        case "monitor.create": {
            const name = after?.name || after?.hostname || raw.match(/^Created monitor (.+)$/)?.[1] || `#${targetId}`;
            return t("audit_summary_monitor_create", { name });
        }
        case "monitor.update": {
            const name = after?.name || raw.match(/^Updated monitor (.+)$/)?.[1] || `#${targetId}`;
            return t("audit_summary_monitor_update", { name });
        }
        case "monitor.delete": {
            const name = before?.name || raw.match(/^Deleted monitor (.+)$/)?.[1] || `#${targetId}`;
            return t("audit_summary_monitor_delete", { name });
        }
        case "monitor.pause":
            return t("audit_summary_monitor_pause", { id: targetId || raw.match(/#(\d+)/)?.[1] || "" });
        case "monitor.resume":
            return t("audit_summary_monitor_resume", { id: targetId || raw.match(/#(\d+)/)?.[1] || "" });
        case "monitor.coords": {
            const lat = after?.lat != null ? Number(after.lat).toFixed(5) : null;
            const lng = after?.lng != null ? Number(after.lng).toFixed(5) : null;
            if (lat && lng) {
                return t("audit_summary_monitor_coords_xy", { id: targetId, lat, lng });
            }
            return t("audit_summary_monitor_coords", { id: targetId });
        }
        case "monitor.cable_path":
            return t("audit_summary_monitor_cable_path", { id: targetId });
        case "asset.upsert":
            return t("audit_summary_asset_upsert", { id: targetId });
        case "inventory.create": {
            const name = after?.asset_code || after?.mac_address || raw.match(/^Created asset (.+)$/)?.[1] || `#${targetId}`;
            return t("audit_summary_inventory_create", { name });
        }
        case "inventory.update": {
            const name = after?.asset_code || after?.mac_address || raw.match(/^Updated asset (.+)$/)?.[1] || `#${targetId}`;
            return t("audit_summary_inventory_update", { name });
        }
        case "inventory.delete": {
            const name = before?.assetCode || before?.asset_code || before?.macAddress || raw.match(/^Deleted asset (.+)$/)?.[1] || `#${targetId}`;
            return t("audit_summary_inventory_delete", { name });
        }
        case "inventory.bind": {
            const m = raw.match(/monitor #(\d+)/i);
            const monitorId = after?.monitorId || m?.[1] || "";
            return t("audit_summary_inventory_bind", { id: targetId, monitorId });
        }
        case "inventory.unbind": {
            const monitorId = before?.monitorId || raw.match(/monitor #(\d+)/i)?.[1] || "-";
            return t("audit_summary_inventory_unbind", { id: targetId, monitorId });
        }
        case "inventory.lifecycle": {
            const state = after?.lifecycle_state || after?.state || raw.match(/->\s*(\S+)/)?.[1] || "";
            return t("audit_summary_inventory_lifecycle", { id: targetId, state });
        }
        case "inventory.csv_import": {
            const created = after?.created ?? raw.match(/created=(\d+)/)?.[1] ?? 0;
            const skipped = after?.skipped ?? raw.match(/skipped=(\d+)/)?.[1] ?? 0;
            return t("audit_summary_inventory_csv_import", { created, skipped });
        }
        case "inventory.kml_import": {
            const created = after?.created ?? raw.match(/created=(\d+)/)?.[1] ?? 0;
            const updated = after?.updated ?? raw.match(/updated=(\d+)/)?.[1] ?? 0;
            return t("audit_summary_inventory_kml_import", { region, created, updated });
        }
        case "discovery.confirm": {
            const target = after?.ip || after?.mac || raw.match(/^Confirmed discovered ONU (.+)$/)?.[1] || `#${targetId}`;
            return t("audit_summary_discovery_confirm", { target });
        }
        case "discovery.ignore": {
            const target = raw.match(/^Ignored discovered ONU (.+)$/)?.[1] || `#${targetId}`;
            return t("audit_summary_discovery_ignore", { target });
        }
        case "discovery.restore": {
            const target = raw.match(/^Restored discovered ONU (.+)$/)?.[1] || `#${targetId}`;
            return t("audit_summary_discovery_restore", { target });
        }
        case "discovery.rotate_secret":
            return t("audit_summary_discovery_rotate_secret");
        case "mikrotik.save": {
            const name = after?.name || raw.match(/^Saved MikroTik root (.+?)(?:\s*\(|$)/)?.[1] || `#${targetId}`;
            return t("audit_summary_mikrotik_save", { name, region });
        }
        case "mikrotik.delete": {
            const name = raw.match(/^Deleted MikroTik root (.+)$/)?.[1] || `#${targetId}`;
            return t("audit_summary_mikrotik_delete", { name });
        }
        case "employee.create": {
            const username = after?.username || raw.match(/'([^']+)'/)?.[1] || `#${targetId}`;
            const role = localizedRole(after?.role || raw.match(/^Created (\w+) account/)?.[1], t);
            return t("audit_summary_employee_create", { username, role });
        }
        case "employee.update":
        case "employee.toggle": {
            const username = after?.username || raw.match(/'([^']+)'/)?.[1] || `#${targetId}`;
            const role = localizedRole(after?.role || raw.match(/role=(\w+)/)?.[1], t);
            const activeBool = after?.active != null ? Boolean(after.active) : raw.includes("active=true");
            const status = activeBool ? t("Active") : t("Disabled");
            return t("audit_summary_employee_update", { username, role, status });
        }
        case "employee.reset_password": {
            const username = raw.match(/'([^']+)'/)?.[1] || `#${targetId}`;
            return t("audit_summary_employee_reset_password", { username });
        }
        case "employee.delete": {
            const username = before?.username || raw.match(/'([^']+)'/)?.[1] || `#${targetId}`;
            return t("audit_summary_employee_delete", { username });
        }
        case "auth.change_password": {
            const username = raw.match(/'([^']+)'/)?.[1] || item.actor_username || "";
            return t("audit_summary_auth_change_password", { username });
        }
        case "settings.update":
            return t("audit_summary_settings_update");
        case "settings.offline_defaults": {
            const seconds = after?.xnetDiscoveryStaleDefaultSeconds ?? raw.match(/\((\d+)s\)/)?.[1] ?? "";
            return t("audit_summary_settings_offline_defaults", { seconds });
        }
        case "heartbeat.clear_events":
            return t("audit_summary_heartbeat_clear_events", { id: targetId });
        case "heartbeat.clear_heartbeats":
            return t("audit_summary_heartbeat_clear_heartbeats", { id: targetId });
        case "heartbeat.clear_statistics":
            return t("audit_summary_heartbeat_clear_statistics");
        case "testdata.generate":
            return t("audit_summary_testdata_generate");
        case "testdata.clear":
            return t("audit_summary_testdata_clear");
        default:
            return raw || "-";
    }
}
