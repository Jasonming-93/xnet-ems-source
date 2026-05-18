const { log } = require("../../src/util");
const InventoryAssetService = require("../services/InventoryAssetService");

/**
 * Inventory Socket Handler
 * 处理极简的资产只读接口
 */
function inventorySocketHandler(socket, server, io, { checkLogin }) {

    socket.on("listInventoryAssets", async (filters, callback) => {
        try {
            checkLogin(socket);
            const list = await InventoryAssetService.listAssets(filters || {});
            
            // Return summary counts alongside list
            let deployed = 0;
            let inventory = 0;
            let maintenance = 0;
            let retired = 0;
            
            for (const asset of list) {
                switch(asset.lifecycle_state) {
                    case "deployed": deployed++; break;
                    case "inventory":
                    case "staging": inventory++; break;
                    case "maintenance": maintenance++; break;
                    case "retired": retired++; break;
                }
            }
            
            callback({
                ok: true,
                data: list,
                summary: { total: list.length, deployed, inventory, maintenance, retired }
            });
        } catch (e) {
            log.error("inventory", e);
            callback({ ok: false, msg: e.message });
        }
    });

    socket.on("getInventoryAsset", async (id, callback) => {
        try {
            checkLogin(socket);
            const asset = await InventoryAssetService.getAsset(id);
            if (!asset) {
                return callback({ ok: false, msg: "Asset not found" });
            }
            callback({ ok: true, data: asset });
        } catch (e) {
            log.error("inventory", e);
            callback({ ok: false, msg: e.message });
        }
    });
}

module.exports = { inventorySocketHandler };
