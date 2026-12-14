/**
 * EmployeeAuditService.js
 * ============================================================
 * X-NET EMS — Operation Audit Log Service
 *
 * Records WHO (actor_user_id, actor_username, actor_role) changed WHAT
 * (action, target_type, target_id, region, summary, before_json, after_json)
 * while automatically redacting sensitive keys (passwords, secrets, tokens).
 */

const { R } = require("redbean-node");
const { log } = require("../../src/util");

const SENSITIVE_KEYS = new Set([
    "password",
    "newPassword",
    "currentPassword",
    "password_hash",
    "token",
    "secret",
    "jwtSecret",
    "xnetDiscoverySecret",
    "push_token",
    "pushToken",
]);

function redactSensitive(value, depth = 0) {
    if (value === null || value === undefined) return null;
    if (depth > 4) return "[truncated]";
    if (Array.isArray(value)) {
        return value.slice(0, 50).map((item) => redactSensitive(item, depth + 1));
    }
    if (typeof value === "object") {
        const out = {};
        for (const [k, v] of Object.entries(value)) {
            if (SENSITIVE_KEYS.has(k)) {
                out[k] = "[REDACTED]";
            } else {
                out[k] = redactSensitive(v, depth + 1);
            }
        }
        return out;
    }
    if (typeof value === "string" && value.length > 500) {
        return value.slice(0, 500) + "...";
    }
    return value;
}

function extractActor(actorSource) {
    if (!actorSource || typeof actorSource !== "object") {
        return { userId: null, username: "system", role: "admin" };
    }
    // Socket object
    if ("actorUserId" in actorSource || "actorUsername" in actorSource) {
        return {
            userId: actorSource.actorUserId ?? actorSource.userID ?? null,
            username: actorSource.actorUsername || "admin",
            role: actorSource.actorRole || "admin",
        };
    }
    // Express req.user / RedBean user
    if ("username" in actorSource) {
        return {
            userId: actorSource.id ?? actorSource.userId ?? null,
            username: actorSource.username || "unknown",
            role: actorSource.role || "admin",
        };
    }
    return {
        userId: actorSource.userId ?? null,
        username: actorSource.username || "system",
        role: actorSource.role || "admin",
    };
}

class EmployeeAuditService {
    /**
     * Record an audit log entry. Never throws (non-blocking for business ops).
     */
    static async record({
        actor,
        action,
        targetType = null,
        targetId = null,
        region = null,
        summary = null,
        before = null,
        after = null,
    } = {}) {
        try {
            const a = extractActor(actor);
            const beforeStr = before != null ? JSON.stringify(redactSensitive(before)) : null;
            const afterStr = after != null ? JSON.stringify(redactSensitive(after)) : null;
            const createdAt = R.isoDateTime(new Date());

            await R.exec(
                `INSERT INTO employee_audit_log
                    (actor_user_id, actor_username, actor_role, action, target_type, target_id, region, summary, before_json, after_json, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    a.userId != null ? Number(a.userId) : null,
                    String(a.username || "system").slice(0, 100),
                    String(a.role || "admin").slice(0, 32),
                    String(action || "unknown").slice(0, 64),
                    targetType ? String(targetType).slice(0, 64) : null,
                    targetId != null ? String(targetId).slice(0, 64) : null,
                    region ? String(region).slice(0, 120) : null,
                    summary ? String(summary).slice(0, 500) : null,
                    beforeStr,
                    afterStr,
                    createdAt,
                ]
            );
        } catch (err) {
            if (!String(err?.message || "").includes("no such table")) {
                log.warn("audit", `Failed to write employee_audit_log (${action}): ${err.message}`);
            }
        }
    }

    /**
     * List recent operation audit log entries.
     */
    static async listLogs({ limit = 100, actorUserId = null, action = null } = {}) {
        const safeLimit = Math.max(1, Math.min(500, Number(limit) || 100));
        let sql = "SELECT * FROM employee_audit_log WHERE 1=1";
        const params = [];

        if (actorUserId != null && actorUserId !== "") {
            sql += " AND actor_user_id = ?";
            params.push(Number(actorUserId));
        }
        if (action && String(action).trim()) {
            sql += " AND action LIKE ?";
            params.push(`%${String(action).trim()}%`);
        }

        sql += " ORDER BY id DESC LIMIT ?";
        params.push(safeLimit);

        try {
            return await R.getAll(sql, params);
        } catch (err) {
            if (String(err?.message || "").includes("no such table")) {
                return [];
            }
            throw err;
        }
    }
}

EmployeeAuditService.redactSensitive = redactSensitive;

module.exports = EmployeeAuditService;
