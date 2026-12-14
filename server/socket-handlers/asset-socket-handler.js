/**
 * asset-socket-handler.js
 * ─────────────────────────────────────────
 * X-NET EMS — Phase 5: Device Asset Socket 处理器
 */

const { R } = require("redbean-node");
const DeviceAssetService = require("../services/DeviceAssetService");
const EmployeeAuthService = require("../services/EmployeeAuthService");
const EmployeeAuditService = require("../services/EmployeeAuditService");

/**
 * @param {import("socket.io").Socket} socket
 * @param {object} deps 依赖注入 { checkLogin, server }
 */
function assetSocketHandler(socket, { checkLogin, server }) {

    socket.on("getAsset", async (monitorId, callback) => {
        try {
            checkLogin(socket);
            await EmployeeAuthService.assertMonitorRegionAllowed(socket, monitorId);
            const asset = await DeviceAssetService.getAssetByMonitorId(monitorId);
            callback({ ok: true, asset });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    socket.on("upsertAsset", async (monitorId, payload, callback) => {
        try {
            checkLogin(socket);
            EmployeeAuthService.assertCanWrite(socket);
            const region = await EmployeeAuthService.assertMonitorRegionAllowed(socket, monitorId);
            const actorId = socket.actorUserId || socket.userID;
            const user = await R.findOne("user", " id = ? ", [actorId]);
            const userInfo = user ? { id: user.id, username: user.username, ip_address: socket.handshake.address, source: "UI" } : {};

            const newAsset = await DeviceAssetService.upsertAsset(monitorId, payload, userInfo);
            await EmployeeAuditService.record({
                actor: socket,
                action: "asset.upsert",
                targetType: "monitor",
                targetId: monitorId,
                region: region || null,
                summary: `Updated device asset for monitor #${monitorId}`,
            });

            socket.emit("assetUpdated", monitorId, newAsset);
            callback({ ok: true, asset: newAsset });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    socket.on("importAssets", async (rows, dryRun = false, callback) => {
        try {
            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);
            const actorId = socket.actorUserId || socket.userID;
            const user = await R.findOne("user", " id = ? ", [actorId]);
            const userInfo = user ? { id: user.id, username: user.username, ip_address: socket.handshake.address } : {};

            const result = await DeviceAssetService.importAssets(rows, userInfo, dryRun);
            callback({ ok: true, result });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    socket.on("getAssetMetrics", async (callback) => {
        try {
            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);
            const metrics = await DeviceAssetService.getMetrics();
            callback({ ok: true, metrics });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });
}

module.exports = { assetSocketHandler };
