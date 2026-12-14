/**
 * tag-socket-handler.js
 * ─────────────────────────────────────────
 * X-NET EMS — Tag CRUD Socket 处理器
 * 从 server.js 解耦，职责：标签的增删改查，以及标签与 Monitor 的关联操作。
 */

const { R } = require("redbean-node");
const EmployeeAuthService = require("../services/EmployeeAuthService");

/**
 * @param {import("socket.io").Socket} socket
 * @param {object} deps 依赖注入 { checkLogin, server }
 */
function tagSocketHandler(socket, { checkLogin, server }) {

    socket.on("getTags", async (callback) => {
        try {
            checkLogin(socket);
            const list = await R.findAll("tag");
            callback({ ok: true, tags: list.map((bean) => bean.toJSON()) });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    socket.on("addTag", async (tag, callback) => {
        try {
            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);
            let bean = R.dispense("tag");
            bean.name = tag.name;
            bean.color = tag.color;
            await R.store(bean);
            callback({ ok: true, tag: await bean.toJSON() });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    socket.on("editTag", async (tag, callback) => {
        try {
            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);
            let bean = await R.findOne("tag", " id = ? ", [tag.id]);
            if (bean == null) {
                callback({ ok: false, msg: "tagNotFound", msgi18n: true });
                return;
            }
            bean.name = tag.name;
            bean.color = tag.color;
            await R.store(bean);
            callback({ ok: true, msg: "Saved.", msgi18n: true, tag: await bean.toJSON() });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    socket.on("deleteTag", async (tagID, callback) => {
        try {
            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);
            await R.exec("DELETE FROM tag WHERE id = ? ", [tagID]);
            callback({ ok: true, msg: "successDeleted", msgi18n: true });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    socket.on("addMonitorTag", async (tagID, monitorID, value, callback) => {
        try {
            checkLogin(socket);
            const actor = EmployeeAuthService.assertCanWrite(socket);
            await EmployeeAuthService.assertMonitorRegionAllowed(socket, monitorID);
            if (!actor.isAdmin) {
                const tagName = await R.getCell("SELECT name FROM tag WHERE id = ?", [tagID]);
                if (!tagName) {
                    throw new Error("Tag not found.");
                }
                const knownRegions = await EmployeeAuthService.listAvailableRegions();
                const knownSet = new Set(knownRegions.map((r) => String(r).trim().toLowerCase()));
                const normTag = String(tagName).trim().toLowerCase();
                if (knownSet.has(normTag) && !EmployeeAuthService.isRegionAllowed(socket, tagName)) {
                    throw new Error(`Permission denied: cannot attach region tag '${tagName}' outside your allowed regions.`);
                }
            }
            const val = (value === undefined || value === "") ? null : value;
            const exists = await R.getCell("SELECT 1 FROM monitor_tag WHERE tag_id = ? AND monitor_id = ?", [tagID, monitorID]);
            if (!exists) {
                await R.exec("INSERT INTO monitor_tag (tag_id, monitor_id, value) VALUES (?, ?, ?)", [tagID, monitorID, val]);
            }
            await server.sendUpdateMonitorIntoList(socket, monitorID);
            callback({ ok: true, msg: "successAdded", msgi18n: true });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    socket.on("editMonitorTag", async (tagID, monitorID, value, callback) => {
        try {
            checkLogin(socket);
            EmployeeAuthService.assertCanWrite(socket);
            await EmployeeAuthService.assertMonitorRegionAllowed(socket, monitorID);
            await R.exec("UPDATE monitor_tag SET value = ? WHERE tag_id = ? AND monitor_id = ?", [value, tagID, monitorID]);
            await server.sendUpdateMonitorIntoList(socket, monitorID);
            callback({ ok: true, msg: "successEdited", msgi18n: true });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    socket.on("deleteMonitorTag", async (tagID, monitorID, value, callback) => {
        try {
            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);
            await R.exec("DELETE FROM monitor_tag WHERE tag_id = ? AND monitor_id = ? AND value = ?", [tagID, monitorID, value]);
            await server.sendUpdateMonitorIntoList(socket, monitorID);
            callback({ ok: true, msg: "successDeleted", msgi18n: true });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });
}

module.exports = { tagSocketHandler };
