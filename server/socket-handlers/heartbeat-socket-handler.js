/**
 * heartbeat-socket-handler.js
 * ─────────────────────────────────────────
 * X-NET EMS — Heartbeat 查询 Socket 处理器
 * 从 server.js 解耦，职责：心跳事件列表查询（带分页、清空操作）。
 */

const { R } = require("redbean-node");
const { log } = require("../../src/util");
const { UptimeCalculator } = require("../uptime-calculator");
const { sendHeartbeatList } = require("../client");
const EmployeeAuthService = require("../services/EmployeeAuthService");
const EmployeeAuditService = require("../services/EmployeeAuditService");

/**
 * @param {import("socket.io").Socket} socket
 * @param {object} deps 依赖注入 { checkLogin, server, restartMonitor }
 */
function heartbeatSocketHandler(socket, { checkLogin, server, restartMonitor }) {

    socket.on("monitorImportantHeartbeatListCount", async (monitorID, callback) => {
        try {
            checkLogin(socket);
            let count;
            if (monitorID == null) {
                EmployeeAuthService.assertAdmin(socket);
                count = await R.count("heartbeat", "important = 1");
            } else {
                await EmployeeAuthService.assertMonitorRegionAllowed(socket, monitorID);
                count = await R.count("heartbeat", "monitor_id = ? AND important = 1", [monitorID]);
            }
            callback({ ok: true, count });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    socket.on("monitorImportantHeartbeatListPaged", async (monitorID, offset, count, callback) => {
        try {
            checkLogin(socket);
            let list;
            if (monitorID == null) {
                EmployeeAuthService.assertAdmin(socket);
                list = await R.find("heartbeat", `important = 1 ORDER BY time DESC LIMIT ? OFFSET ?`, [count, offset]);
            } else {
                await EmployeeAuthService.assertMonitorRegionAllowed(socket, monitorID);
                list = await R.find("heartbeat", `monitor_id = ? AND important = 1 ORDER BY time DESC LIMIT ? OFFSET ?`, [monitorID, count, offset]);
            }
            callback({ ok: true, data: list });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    socket.on("clearEvents", async (monitorID, callback) => {
        try {
            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);
            log.info("manage", `Clear Events Monitor: ${monitorID} User ID: ${socket.userID}`);
            await R.exec("UPDATE heartbeat SET msg = ?, important = ? WHERE monitor_id = ? ", ["", "0", monitorID]);
            await EmployeeAuditService.record({
                actor: socket,
                action: "heartbeat.clear_events",
                targetType: "monitor",
                targetId: monitorID,
                summary: `Cleared events for monitor #${monitorID}`,
            });
            callback({ ok: true });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    socket.on("clearHeartbeats", async (monitorID, callback) => {
        try {
            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);
            log.info("manage", `Clear Heartbeats Monitor: ${monitorID} User ID: ${socket.userID}`);
            await UptimeCalculator.clearStatistics(monitorID);
            if (monitorID in server.monitorList) {
                const monitor = server.monitorList[monitorID];
                if (monitor.active) {
                    await restartMonitor(socket.userID, monitorID);
                }
            }
            await sendHeartbeatList(socket, monitorID, true, true);
            await EmployeeAuditService.record({
                actor: socket,
                action: "heartbeat.clear_heartbeats",
                targetType: "monitor",
                targetId: monitorID,
                summary: `Cleared heartbeats for monitor #${monitorID}`,
            });
            callback({ ok: true });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    socket.on("clearStatistics", async (callback) => {
        try {
            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);
            log.info("manage", `Clear Statistics User ID: ${socket.userID}`);
            await UptimeCalculator.clearAllStatistics();
            for (let monitorID in server.monitorList) {
                const monitor = server.monitorList[monitorID];
                if (monitor.active) {
                    await restartMonitor(socket.userID, monitorID);
                }
            }
            await EmployeeAuditService.record({
                actor: socket,
                action: "heartbeat.clear_statistics",
                targetType: "system",
                summary: "Cleared all statistics",
            });
            callback({ ok: true });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });
}

module.exports = { heartbeatSocketHandler };
