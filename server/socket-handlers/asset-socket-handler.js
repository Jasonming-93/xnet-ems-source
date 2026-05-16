/**
 * asset-socket-handler.js
 * ─────────────────────────────────────────
 * X-NET EMS — Phase 5: Device Asset Socket 处理器
 */

const { R } = require("redbean-node");
const DeviceAssetService = require("../services/DeviceAssetService");

/**
 * @param {import("socket.io").Socket} socket
 * @param {object} deps 依赖注入 { checkLogin, server }
 */
function assetSocketHandler(socket, { checkLogin, server }) {

    socket.on("getAsset", async (monitorId, callback) => {
        try {
            checkLogin(socket);
            const asset = await DeviceAssetService.getAssetByMonitorId(monitorId);
            callback({ ok: true, asset });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    socket.on("upsertAsset", async (monitorId, payload, callback) => {
        try {
            checkLogin(socket);
            // Get user info for audit log
            const user = await R.findOne("user", " id = ? ", [socket.userID]);
            const userInfo = user ? { id: user.id, username: user.username, ip_address: socket.handshake.address, source: "UI" } : {};
            
            const newAsset = await DeviceAssetService.upsertAsset(monitorId, payload, userInfo);
            
            // 通知客户端数据更新（如果前端需要刷新列表，可按需发送）
            socket.emit("assetUpdated", monitorId, newAsset);
            
            callback({ ok: true, asset: newAsset });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    socket.on("importAssets", async (rows, dryRun = false, callback) => {
        try {
            checkLogin(socket);
            const user = await R.findOne("user", " id = ? ", [socket.userID]);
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
            const metrics = await DeviceAssetService.getMetrics();
            callback({ ok: true, metrics });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });
}

module.exports = { assetSocketHandler };
