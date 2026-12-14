/**
 * EmployeeAuthService.js
 * ============================================================
 * X-NET EMS — Employee Accounts, RBAC & Regional Access Control
 *
 * Shared-data model (NO native multi-user isolation):
 *   - All operational data (monitors, inventory, status pages, MikroTik roots)
 *     lives under the primary admin owner user ID (`getPrimaryOwnerUserId()`).
 *   - Roles:
 *       * admin    : full access across all regions, delete, settings, account management, audit logs.
 *       * operator : view & edit ONLY within assigned `allowed_regions` (ONU/map/topology/inventory);
 *                    cannot delete data, cannot modify system settings, cannot manage accounts.
 *       * viewer   : strictly read-only within assigned `allowed_regions`; WinBox/WebFig hidden & stripped.
 *   - All checks are enforced server-side (never UI-only).
 */

const { R } = require("redbean-node");
const passwordHash = require("../password-hash");
const { log } = require("../../src/util");
const EmployeeAuditService = require("./EmployeeAuditService");

const VALID_ROLES = new Set(["admin", "operator", "viewer"]);
const PERM_PUSH_URL = "push_url";
const PERM_OFFLINE_DEFAULTS = "offline_defaults";
const VALID_PERMISSIONS = new Set([PERM_PUSH_URL, PERM_OFFLINE_DEFAULTS]);
const RESERVED_NON_REGION_TAGS = new Set(["test-data", "pppoe"]);
const MIN_PASSWORD_LENGTH = 6;

function normalizeRole(rawRole) {
    if (!rawRole) return "viewer";
    const r = String(rawRole).trim().toLowerCase();
    return VALID_ROLES.has(r) ? r : "viewer";
}

function normalizeRegionName(raw) {
    if (raw === null || raw === undefined) return "";
    const s = String(raw).trim();
    if (!s || s.toLowerCase() === "default") return "";
    return s;
}

function parseAllowedRegions(raw, role = "admin") {
    if (normalizeRole(role) === "admin") {
        return null; // Admin has unrestricted access to all regions
    }
    if (!raw) return [];
    let arr = raw;
    if (typeof raw === "string") {
        try {
            arr = JSON.parse(raw);
        } catch {
            arr = raw.split(",");
        }
    }
    if (!Array.isArray(arr)) return [];
    const seen = new Set();
    const result = [];
    for (const item of arr) {
        const name = normalizeRegionName(item);
        if (!name) continue;
        const lower = name.toLowerCase();
        if (!seen.has(lower)) {
            seen.add(lower);
            result.push(name);
        }
    }
    return result;
}

function parsePermissions(raw, role = "admin") {
    const normRole = normalizeRole(role);
    if (normRole === "admin") {
        return Array.from(VALID_PERMISSIONS);
    }
    if (!raw) return [];
    let arr = raw;
    if (typeof raw === "string") {
        try {
            arr = JSON.parse(raw);
        } catch {
            arr = raw.split(",");
        }
    }
    if (!Array.isArray(arr)) return [];
    const seen = new Set();
    const result = [];
    for (const item of arr) {
        const key = String(item || "").trim().toLowerCase();
        // Viewer is strictly read-only: never grant push_url (bearer token allows writing heartbeats)
        if (normRole === "viewer" && key === PERM_PUSH_URL) continue;
        if (VALID_PERMISSIONS.has(key) && !seen.has(key)) {
            seen.add(key);
            result.push(key);
        }
    }
    return result;
}

function safeParseJson(raw, fallback = {}) {
    if (!raw) return fallback;
    if (typeof raw === "object") return raw;
    try {
        return JSON.parse(raw) ?? fallback;
    } catch {
        return fallback;
    }
}

function getActorContext(actorSource) {
    // Fail-closed: missing or invalid actorSource defaults to viewer with zero regions & zero permissions
    if (!actorSource || typeof actorSource !== "object") {
        return {
            actorUserId: null,
            actorUsername: "anonymous",
            role: "viewer",
            isAdmin: false,
            isOperator: false,
            isViewer: true,
            allowedRegions: [],
            allowedRegionsLower: new Set(),
            permissions: [],
            permissionsSet: new Set(),
            canManagePushUrl: false,
            canManageOfflineDefaults: false,
        };
    }

    let role;
    let rawRoleValue;
    let rawRegions;
    let rawPermissions;
    let actorUserId;
    let actorUsername;

    if ("actorRole" in actorSource) {
        rawRoleValue = actorSource.actorRole;
        role = normalizeRole(rawRoleValue);
        rawRegions = actorSource.allowedRegions;
        rawPermissions = actorSource.actorPermissions ?? actorSource.permissions;
        actorUserId = actorSource.actorUserId ?? actorSource.userID ?? null;
        actorUsername = actorSource.actorUsername || "anonymous";
    } else if ("role" in actorSource || "allowed_regions" in actorSource || "permissions" in actorSource) {
        rawRoleValue = actorSource.role;
        role = normalizeRole(rawRoleValue);
        rawRegions = actorSource.allowed_regions ?? actorSource.allowedRegions;
        rawPermissions = actorSource.permissions;
        actorUserId = actorSource.id ?? actorSource.userId ?? null;
        actorUsername = actorSource.username || "anonymous";
    } else {
        // Fail-closed: any object without explicit role/actorRole is treated as unprivileged viewer
        rawRoleValue = null;
        role = "viewer";
        rawRegions = [];
        rawPermissions = [];
        actorUserId = actorSource.userID ?? null;
        actorUsername = "anonymous";
    }

    // Strictly fail-closed: if rawRoleValue is missing/empty/unknown (not in VALID_ROLES),
    // strip ALL regions and ALL permissions (including post-logout sockets where actorRole === null).
    const isRecognizedRole = Boolean(rawRoleValue && VALID_ROLES.has(String(rawRoleValue).trim().toLowerCase()));
    if (!isRecognizedRole) {
        role = "viewer";
        rawRegions = [];
        rawPermissions = [];
    }

    const isAdmin = role === "admin";
    const allowedRegions = parseAllowedRegions(rawRegions, role);
    const allowedRegionsLower = isAdmin
        ? null
        : new Set((allowedRegions || []).map((r) => r.toLowerCase()));
    const permissions = parsePermissions(rawPermissions, role);
    const permissionsSet = new Set(permissions);

    return {
        actorUserId,
        actorUsername,
        role,
        isAdmin,
        isOperator: role === "operator",
        isViewer: role === "viewer",
        allowedRegions,
        allowedRegionsLower,
        permissions,
        permissionsSet,
        canManagePushUrl: isAdmin || permissionsSet.has(PERM_PUSH_URL),
        canManageOfflineDefaults: isAdmin || permissionsSet.has(PERM_OFFLINE_DEFAULTS),
    };
}

class EmployeeAuthService {
    static PERM_PUSH_URL = PERM_PUSH_URL;
    static PERM_OFFLINE_DEFAULTS = PERM_OFFLINE_DEFAULTS;
    static VALID_PERMISSIONS = VALID_PERMISSIONS;
    static normalizeRole = normalizeRole;
    static parseAllowedRegions = parseAllowedRegions;
    static parsePermissions = parsePermissions;
    static getActorContext = getActorContext;

    /**
     * Primary shared data owner ID (lowest active admin user id, fallback lowest user id).
     * All employees share this owner's monitors/tags/status pages while RBAC filters their view.
     */
    static async getPrimaryOwnerUserId() {
        try {
            const adminId = await R.getCell(
                "SELECT id FROM `user` WHERE active = 1 AND (role = 'admin' OR role IS NULL OR role = '') ORDER BY id ASC"
            );
            if (adminId) return Number(adminId);
        } catch {
            // Older minimal DB without role column
        }
        const anyId = await R.getCell("SELECT id FROM `user` ORDER BY id ASC");
        return anyId ? Number(anyId) : 1;
    }

    static assertAdmin(actorSource) {
        const ctx = getActorContext(actorSource);
        if (!ctx.isAdmin) {
            throw new Error("Permission denied: admin privileges required.");
        }
        return ctx;
    }

    static assertCanWrite(actorSource) {
        const ctx = getActorContext(actorSource);
        if (ctx.isViewer) {
            throw new Error("Permission denied: viewer account is read-only.");
        }
        return ctx;
    }

    static assertCanDelete(actorSource) {
        const ctx = getActorContext(actorSource);
        if (!ctx.isAdmin) {
            throw new Error("Permission denied: only admin can delete data.");
        }
        return ctx;
    }

    static hasPermission(actorSource, perm) {
        const ctx = getActorContext(actorSource);
        if (ctx.isAdmin) return true;
        return ctx.permissionsSet.has(String(perm || "").trim().toLowerCase());
    }

    static assertPermission(actorSource, perm) {
        const ctx = getActorContext(actorSource);
        const key = String(perm || "").trim().toLowerCase();
        if (!ctx.isAdmin && !ctx.permissionsSet.has(key)) {
            throw new Error(`Permission denied: '${key}' permission required.`);
        }
        return ctx;
    }

    static isRegionAllowed(actorSource, region) {
        const ctx = getActorContext(actorSource);
        if (ctx.isAdmin) return true;
        const norm = normalizeRegionName(region).toLowerCase();
        if (!norm) return false;
        return ctx.allowedRegionsLower.has(norm);
    }

    static assertRegionAllowed(actorSource, region) {
        const ctx = getActorContext(actorSource);
        if (ctx.isAdmin) return ctx;
        const norm = normalizeRegionName(region);
        if (!norm || !ctx.allowedRegionsLower.has(norm.toLowerCase())) {
            throw new Error(`Permission denied: region '${norm || "unassigned"}' is not in your allowed regions.`);
        }
        return ctx;
    }

    /**
     * Resolve region name from an inventory_assets row.
     */
    static extractAssetRegion(asset) {
        if (!asset || typeof asset !== "object") return "";
        const cfg = safeParseJson(asset.custom_json, {});
        for (const c of [asset.warehouse_location, cfg.region, cfg.discovery_region]) {
            const norm = normalizeRegionName(c);
            if (norm) return norm;
        }
        return "";
    }

    /**
     * Resolve region candidates from a serialized monitor JSON object (from Monitor.toJSON()).
     * Authoritative sources (mikrotikRegion, district, group name) take precedence;
     * tags are ONLY consulted as a fallback when no authoritative region exists,
     * preventing arbitrary user tags from bypassing regional isolation.
     */
    static extractMonitorRegionsFromJson(mon) {
        const regions = new Set();
        if (!mon || typeof mon !== "object") return regions;
        for (const c of [mon.mikrotikRegion, mon.district]) {
            const norm = normalizeRegionName(c);
            if (norm) regions.add(norm.toLowerCase());
        }
        if (mon.type === "group") {
            const gName = normalizeRegionName(mon.name);
            if (gName) regions.add(gName.toLowerCase());
        }
        if (regions.size === 0 && Array.isArray(mon.tags)) {
            for (const t of mon.tags) {
                const name = normalizeRegionName(typeof t === "string" ? t : t?.name);
                if (name && !RESERVED_NON_REGION_TAGS.has(name.toLowerCase())) {
                    regions.add(name.toLowerCase());
                }
            }
        }
        return regions;
    }

    /**
     * Async DB lookup of a monitor's region(s) for server-side authorization checks.
     * Authoritative sources (MikroTik root, linked inventory asset, monitor_assets.district,
     * group / parent group name) take precedence; monitor_tag is ONLY used as a fallback
     * when no authoritative region exists.
     */
    static async resolveMonitorRegionsById(monitorId) {
        const id = Number(monitorId);
        const regions = new Set();
        if (!id) return regions;

        // 1) Regional MikroTik root
        try {
            const rootRegion = await R.getCell(
                "SELECT region FROM regional_mikrotik_roots WHERE monitor_id = ?",
                [id]
            );
            const norm = normalizeRegionName(rootRegion);
            if (norm) regions.add(norm.toLowerCase());
        } catch { /* optional table */ }

        // 2) Linked inventory asset
        try {
            const asset = await R.getRow(
                "SELECT warehouse_location, custom_json FROM inventory_assets WHERE current_monitor_id = ?",
                [id]
            );
            if (asset) {
                const r = EmployeeAuthService.extractAssetRegion(asset);
                if (r) regions.add(r.toLowerCase());
            }
        } catch { /* optional table */ }

        // 3) monitor_assets.district
        try {
            const district = await R.getCell(
                "SELECT district FROM monitor_assets WHERE monitor_id = ?",
                [id]
            );
            const norm = normalizeRegionName(district);
            if (norm) regions.add(norm.toLowerCase());
        } catch { /* optional table */ }

        // 4) Own group name or parent group name
        try {
            const monRow = await R.getRow("SELECT type, name, parent FROM monitor WHERE id = ?", [id]);
            if (monRow) {
                if (monRow.type === "group") {
                    const norm = normalizeRegionName(monRow.name);
                    if (norm) regions.add(norm.toLowerCase());
                } else if (monRow.parent) {
                    const parentName = await R.getCell("SELECT name FROM monitor WHERE id = ? AND type = 'group'", [monRow.parent]);
                    const norm = normalizeRegionName(parentName);
                    if (norm) regions.add(norm.toLowerCase());
                }
            }
        } catch { /* ignore */ }

        // 5) Tags fallback ONLY if no authoritative region was found
        if (regions.size === 0) {
            try {
                const tags = await R.getAll(
                    `SELECT t.name FROM monitor_tag mt INNER JOIN tag t ON t.id = mt.tag_id WHERE mt.monitor_id = ?`,
                    [id]
                );
                for (const t of tags) {
                    const norm = normalizeRegionName(t.name);
                    if (norm && !RESERVED_NON_REGION_TAGS.has(norm.toLowerCase())) {
                        regions.add(norm.toLowerCase());
                    }
                }
            } catch { /* ignore */ }
        }

        return regions;
    }

    /**
     * Assert that actor can access a specific monitor ID (by region).
     */
    static async assertMonitorRegionAllowed(actorSource, monitorId) {
        const ctx = getActorContext(actorSource);
        const regions = await EmployeeAuthService.resolveMonitorRegionsById(monitorId);
        if (ctx.isAdmin) {
            return regions.size > 0 ? Array.from(regions)[0] : null;
        }
        for (const r of regions) {
            if (ctx.allowedRegionsLower.has(r)) {
                // Return original-case allowed region if present
                const orig = (ctx.allowedRegions || []).find((x) => x.toLowerCase() === r);
                return orig || r;
            }
        }
        throw new Error(`Permission denied: monitor #${monitorId} is outside your allowed regions.`);
    }

    /**
     * Strip sensitive fields from a monitor JSON object based on actor role & permissions:
     * - Viewer: strips WinBox/WebFig
     * - Without `push_url` permission: strips `pushToken`
     */
    static sanitizeMonitorForActor(mon, actorSource) {
        const ctx = getActorContext(actorSource);
        if (!mon) return mon;
        const stripWinbox = ctx.isViewer;
        const stripPushToken = !ctx.canManagePushUrl;
        if (!stripWinbox && !stripPushToken) return mon;
        const copy = { ...mon };
        if (stripWinbox) {
            delete copy.mikrotikWinbox;
            delete copy.mikrotikWebfig;
        }
        if (stripPushToken) {
            delete copy.pushToken;
        }
        return copy;
    }

    /**
     * Filter a monitorList dictionary ({ [id]: monitorJson }) to only monitors
     * visible to the given actor, stripping WinBox/WebFig for viewer.
     */
    static filterMonitorListForActor(monitorListObj, actorSource) {
        const ctx = getActorContext(actorSource);
        if (ctx.isAdmin || !monitorListObj) {
            return monitorListObj || {};
        }

        const visible = {};
        const visibleParentIds = new Set();

        // First pass: non-group monitors matching allowed regions
        for (const [id, mon] of Object.entries(monitorListObj)) {
            if (!mon || mon.type === "group") continue;
            const regions = EmployeeAuthService.extractMonitorRegionsFromJson(mon);
            let allowed = false;
            for (const r of regions) {
                if (ctx.allowedRegionsLower.has(r)) {
                    allowed = true;
                    break;
                }
            }
            if (allowed) {
                visible[id] = EmployeeAuthService.sanitizeMonitorForActor(mon, ctx);
                if (mon.parent) visibleParentIds.add(String(mon.parent));
            }
        }

        // Second pass: include group monitors that are allowed regions or have visible children
        for (const [id, mon] of Object.entries(monitorListObj)) {
            if (!mon || mon.type !== "group") continue;
            const gName = normalizeRegionName(mon.name).toLowerCase();
            if (visibleParentIds.has(String(id)) || (gName && ctx.allowedRegionsLower.has(gName))) {
                visible[id] = EmployeeAuthService.sanitizeMonitorForActor(mon, ctx);
            }
        }

        return visible;
    }

    static filterInventoryAssetsForActor(assets, actorSource) {
        const ctx = getActorContext(actorSource);
        if (ctx.isAdmin) return assets || [];
        return (assets || []).filter((a) => {
            const region = EmployeeAuthService.extractAssetRegion(a);
            return Boolean(region && ctx.allowedRegionsLower.has(region.toLowerCase()));
        });
    }

    static filterMikrotikRootsForActor(roots, actorSource) {
        const ctx = getActorContext(actorSource);
        if (ctx.isAdmin) return roots || [];
        return (roots || [])
            .filter((r) => {
                const norm = normalizeRegionName(r?.region).toLowerCase();
                return Boolean(norm && ctx.allowedRegionsLower.has(norm));
            })
            .map((r) => (ctx.isViewer
                ? { ...r, winbox_addr: null, webfig_url: null }
                : r));
    }

    // ─── Admin Account Management ────────────────────────────────────────────

    static async listEmployees() {
        const rows = await R.getAll(
            "SELECT id, username, active, role, allowed_regions, permissions FROM `user` ORDER BY id ASC"
        );
        return rows.map((row) => {
            const role = normalizeRole(row.role);
            return {
                id: Number(row.id),
                username: row.username,
                active: Number(row.active) === 1,
                role,
                allowedRegions: parseAllowedRegions(row.allowed_regions, role),
                permissions: parsePermissions(row.permissions, role),
            };
        });
    }

    static async listAvailableRegions() {
        const seen = new Map();
        const add = (raw) => {
            const norm = normalizeRegionName(raw);
            if (!norm) return;
            const key = norm.toLowerCase();
            if (!seen.has(key)) seen.set(key, norm);
        };

        try {
            const invRows = await R.getAll("SELECT DISTINCT warehouse_location FROM inventory_assets WHERE warehouse_location IS NOT NULL");
            for (const r of invRows) add(r.warehouse_location);
        } catch { /* ignore */ }

        try {
            const rootRows = await R.getAll("SELECT DISTINCT region FROM regional_mikrotik_roots WHERE region IS NOT NULL");
            for (const r of rootRows) add(r.region);
        } catch { /* ignore */ }

        try {
            const discRows = await R.getAll("SELECT DISTINCT region FROM discovered_assets WHERE region IS NOT NULL");
            for (const r of discRows) add(r.region);
        } catch { /* ignore */ }

        try {
            const { Settings } = require("../settings");
            const overrides = await Settings.get("xnetStaleRegionOverrides");
            if (overrides && typeof overrides === "object") {
                for (const k of Object.keys(overrides)) add(k);
            }
        } catch { /* ignore */ }

        return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
    }

    static disconnectEmployeeSockets(server, actorUserId, excludeSocketId = null) {
        const io = server?.io || server;
        if (!io?.sockets?.sockets) return;
        const targetId = Number(actorUserId);
        for (const s of io.sockets.sockets.values()) {
            const sActorId = Number(s.actorUserId || s.userID);
            if (sActorId === targetId && (!excludeSocketId || s.id !== excludeSocketId)) {
                try {
                    s.emit("refresh");
                    s.disconnect();
                } catch { /* ignore */ }
            }
        }
    }

    static async createEmployee({ username, password, role, allowedRegions, permissions }, actor) {
        EmployeeAuthService.assertAdmin(actor);

        const cleanUsername = String(username || "").trim();
        if (!cleanUsername || cleanUsername.length < 2 || cleanUsername.length > 64) {
            throw new Error("Username must be between 2 and 64 characters.");
        }
        if (!password || String(password).length < MIN_PASSWORD_LENGTH) {
            throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
        }
        const normalizedRole = String(role || "").trim().toLowerCase();
        if (!VALID_ROLES.has(normalizedRole)) {
            throw new Error("Invalid role. Must be admin, operator, or viewer.");
        }

        const existing = await R.getRow("SELECT id FROM `user` WHERE LOWER(username) = LOWER(?)", [cleanUsername]);
        if (existing) {
            throw new Error(`Username '${cleanUsername}' already exists.`);
        }

        const regions = parseAllowedRegions(allowedRegions, normalizedRole);
        const perms = normalizedRole === "admin" ? null : parsePermissions(permissions, normalizedRole);
        const hashedPassword = await passwordHash.generate(String(password));

        await R.exec(
            "INSERT INTO `user` (username, password, active, role, allowed_regions, permissions) VALUES (?, ?, 1, ?, ?, ?)",
            [
                cleanUsername,
                hashedPassword,
                normalizedRole,
                regions === null ? null : JSON.stringify(regions),
                perms === null ? null : JSON.stringify(perms),
            ]
        );
        const created = await R.getRow("SELECT id, username, active, role, allowed_regions, permissions FROM `user` WHERE username = ?", [cleanUsername]);

        const out = {
            id: Number(created.id),
            username: created.username,
            active: Number(created.active) === 1,
            role: normalizeRole(created.role),
            allowedRegions: parseAllowedRegions(created.allowed_regions, created.role),
            permissions: parsePermissions(created.permissions, created.role),
        };

        await EmployeeAuditService.record({
            actor,
            action: "employee.create",
            targetType: "user",
            targetId: out.id,
            region: Array.isArray(out.allowedRegions) ? out.allowedRegions.join(", ") : "ALL",
            summary: `Created ${out.role} account '${out.username}'`,
            after: out,
        });

        log.info("employee", `Admin created employee '${out.username}' (id=${out.id}, role=${out.role})`);
        return out;
    }

    static async updateEmployee({ id, role, allowedRegions, permissions, active }, actor, server = null) {
        const actorCtx = EmployeeAuthService.assertAdmin(actor);
        const numericId = Number(id);
        if (!numericId) throw new Error("Employee id is required.");

        const existing = await R.getRow(
            "SELECT id, username, active, role, allowed_regions, permissions FROM `user` WHERE id = ?",
            [numericId]
        );
        if (!existing) throw new Error("Employee account not found.");

        const before = {
            id: Number(existing.id),
            username: existing.username,
            active: Number(existing.active) === 1,
            role: normalizeRole(existing.role),
            allowedRegions: parseAllowedRegions(existing.allowed_regions, existing.role),
            permissions: parsePermissions(existing.permissions, existing.role),
        };

        const nextRole = role !== undefined ? String(role).trim().toLowerCase() : before.role;
        if (!VALID_ROLES.has(nextRole)) {
            throw new Error("Invalid role. Must be admin, operator, or viewer.");
        }
        const nextActive = active !== undefined ? (active ? 1 : 0) : (before.active ? 1 : 0);

        // Protect against disabling or demoting self / last active admin
        if (Number(actorCtx.actorUserId) === numericId && (nextActive === 0 || nextRole !== "admin")) {
            throw new Error("Cannot disable or demote your own admin account.");
        }
        if (before.role === "admin" && before.active && (nextRole !== "admin" || nextActive === 0)) {
            const activeAdmins = await R.getCell(
                "SELECT COUNT(*) FROM `user` WHERE active = 1 AND (role = 'admin' OR role IS NULL OR role = '') AND id != ?",
                [numericId]
            );
            if (Number(activeAdmins) < 1) {
                throw new Error("Cannot disable or demote the last active admin account.");
            }
        }

        const nextRegions = parseAllowedRegions(
            allowedRegions !== undefined ? allowedRegions : before.allowedRegions,
            nextRole
        );
        const nextPermsRaw = permissions !== undefined ? permissions : before.permissions;
        const nextPerms = parsePermissions(nextPermsRaw, nextRole);

        await R.exec(
            "UPDATE `user` SET role = ?, allowed_regions = ?, permissions = ?, active = ? WHERE id = ?",
            [
                nextRole,
                nextRegions === null ? null : JSON.stringify(nextRegions),
                nextRole === "admin" ? null : JSON.stringify(nextPerms),
                nextActive,
                numericId,
            ]
        );

        const after = {
            id: numericId,
            username: existing.username,
            active: nextActive === 1,
            role: nextRole,
            allowedRegions: nextRegions,
            permissions: nextPerms,
        };

        // Disconnect employee sockets immediately if disabled or permissions changed
        if (
            nextActive === 0 ||
            before.role !== after.role ||
            JSON.stringify(before.allowedRegions) !== JSON.stringify(after.allowedRegions) ||
            JSON.stringify(before.permissions) !== JSON.stringify(after.permissions)
        ) {
            EmployeeAuthService.disconnectEmployeeSockets(server, numericId);
        }

        await EmployeeAuditService.record({
            actor,
            action: nextActive !== (before.active ? 1 : 0) ? "employee.toggle" : "employee.update",
            targetType: "user",
            targetId: numericId,
            region: Array.isArray(after.allowedRegions) ? after.allowedRegions.join(", ") : "ALL",
            summary: `Updated account '${after.username}' (role=${after.role}, active=${after.active})`,
            before,
            after,
        });

        return after;
    }

    static async resetEmployeePassword({ id, newPassword }, actor, server = null) {
        EmployeeAuthService.assertAdmin(actor);
        const numericId = Number(id);
        if (!numericId) throw new Error("Employee id is required.");
        if (!newPassword || String(newPassword).length < MIN_PASSWORD_LENGTH) {
            throw new Error(`New password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
        }

        const existing = await R.getRow("SELECT id, username, role FROM `user` WHERE id = ?", [numericId]);
        if (!existing) throw new Error("Employee account not found.");

        const hashed = await passwordHash.generate(String(newPassword));
        await R.exec("UPDATE `user` SET password = ? WHERE id = ?", [hashed, numericId]);

        // Disconnect active sockets so old JWT (tied to old password hash) is dropped immediately
        EmployeeAuthService.disconnectEmployeeSockets(server, numericId);

        await EmployeeAuditService.record({
            actor,
            action: "employee.reset_password",
            targetType: "user",
            targetId: numericId,
            summary: `Reset password for '${existing.username}'`,
        });

        return { ok: true, id: numericId, username: existing.username };
    }

    static async deleteEmployee({ id }, actor, server = null) {
        const actorCtx = EmployeeAuthService.assertAdmin(actor);
        const numericId = Number(id);
        if (!numericId) throw new Error("Employee id is required.");
        if (Number(actorCtx.actorUserId) === numericId) {
            throw new Error("Cannot delete your own admin account.");
        }

        const existing = await R.getRow(
            "SELECT id, username, active, role, allowed_regions FROM `user` WHERE id = ?",
            [numericId]
        );
        if (!existing) throw new Error("Employee account not found.");

        const existingRole = normalizeRole(existing.role);
        if (existingRole === "admin" && Number(existing.active) === 1) {
            const otherAdmins = await R.getCell(
                "SELECT COUNT(*) FROM `user` WHERE active = 1 AND (role = 'admin' OR role IS NULL OR role = '') AND id != ?",
                [numericId]
            );
            if (Number(otherAdmins) < 1) {
                throw new Error("Cannot delete the last active admin account.");
            }
        }

        EmployeeAuthService.disconnectEmployeeSockets(server, numericId);
        await R.exec("DELETE FROM `user` WHERE id = ?", [numericId]);

        await EmployeeAuditService.record({
            actor,
            action: "employee.delete",
            targetType: "user",
            targetId: numericId,
            summary: `Deleted ${existingRole} account '${existing.username}'`,
            before: {
                id: numericId,
                username: existing.username,
                role: existingRole,
                allowedRegions: parseAllowedRegions(existing.allowed_regions, existingRole),
            },
        });

        return { ok: true, id: numericId };
    }
}

module.exports = EmployeeAuthService;
