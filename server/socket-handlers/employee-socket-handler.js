/**
 * employee-socket-handler.js
 * ============================================================
 * X-NET EMS — Employee Accounts & Audit Log Socket Handler (Admin-only)
 */

const { R } = require("redbean-node");
const { log } = require("../../src/util");
const EmployeeAuthService = require("../services/EmployeeAuthService");
const EmployeeAuditService = require("../services/EmployeeAuditService");

const ALLOWED_LANGUAGES = new Set(["en", "zh-CN", "sw-KE"]);

function employeeSocketHandler(socket, server, io, { checkLogin }) {
    socket.on("listEmployees", async (callback) => {
        const respond = typeof callback === "function" ? callback : () => {};
        try {
            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);
            const [employees, regions] = await Promise.all([
                EmployeeAuthService.listEmployees(),
                EmployeeAuthService.listAvailableRegions(),
            ]);
            respond({ ok: true, data: employees, regions });
        } catch (e) {
            log.warn("employee", `listEmployees denied/error: ${e.message}`);
            respond({ ok: false, msg: e.message });
        }
    });

    socket.on("createEmployee", async (payload, callback) => {
        const respond = typeof callback === "function" ? callback : () => {};
        try {
            checkLogin(socket);
            const created = await EmployeeAuthService.createEmployee(payload || {}, socket);
            respond({ ok: true, data: created });
        } catch (e) {
            log.warn("employee", `createEmployee error: ${e.message}`);
            respond({ ok: false, msg: e.message });
        }
    });

    socket.on("updateEmployee", async (payload, callback) => {
        const respond = typeof callback === "function" ? callback : () => {};
        try {
            checkLogin(socket);
            const updated = await EmployeeAuthService.updateEmployee(payload || {}, socket, server);
            respond({ ok: true, data: updated });
        } catch (e) {
            log.warn("employee", `updateEmployee error: ${e.message}`);
            respond({ ok: false, msg: e.message });
        }
    });

    socket.on("resetEmployeePassword", async (payload, callback) => {
        const respond = typeof callback === "function" ? callback : () => {};
        try {
            checkLogin(socket);
            const res = await EmployeeAuthService.resetEmployeePassword(payload || {}, socket, server);
            respond({ ok: true, data: res });
        } catch (e) {
            log.warn("employee", `resetEmployeePassword error: ${e.message}`);
            respond({ ok: false, msg: e.message });
        }
    });

    socket.on("deleteEmployee", async (payload, callback) => {
        const respond = typeof callback === "function" ? callback : () => {};
        try {
            checkLogin(socket);
            const normalized = (payload && typeof payload === "object") ? payload : { id: payload };
            const res = await EmployeeAuthService.deleteEmployee(normalized, socket, server);
            respond({ ok: true, data: res });
        } catch (e) {
            log.warn("employee", `deleteEmployee error: ${e.message}`);
            respond({ ok: false, msg: e.message });
        }
    });

    socket.on("listEmployeeAuditLogs", async (filters, callback) => {
        const respond = typeof callback === "function" ? callback : () => {};
        try {
            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);
            const logs = await EmployeeAuditService.listLogs(filters || {});
            respond({ ok: true, data: logs });
        } catch (e) {
            log.warn("employee", `listEmployeeAuditLogs error: ${e.message}`);
            respond({ ok: false, msg: e.message });
        }
    });

    // Any logged-in user (admin / operator / viewer) can set their OWN account language
    socket.on("setMyLanguage", async (lang, callback) => {
        const respond = typeof callback === "function" ? callback : () => {};
        try {
            checkLogin(socket);
            const cleanLang = String(lang || "").trim();
            if (!ALLOWED_LANGUAGES.has(cleanLang)) {
                throw new Error("Unsupported language.");
            }
            const selfId = Number(socket.actorUserId || socket.userID);
            if (!selfId) {
                throw new Error("User account not identified.");
            }
            await R.exec("UPDATE `user` SET preferred_language = ? WHERE id = ?", [cleanLang, selfId]);
            respond({ ok: true, language: cleanLang });
        } catch (e) {
            log.warn("employee", `setMyLanguage error: ${e.message}`);
            respond({ ok: false, msg: e.message });
        }
    });
}

module.exports = { employeeSocketHandler };
