/**
 * notification-socket-handler.js
 * ─────────────────────────────────────────
 * X-NET EMS — Notification Socket 处理器
 * 从 server.js 解耦，职责：通知渠道的增删改测及 Web Push 密钥获取。
 */

const { log } = require("../../src/util");
const { Notification } = require("../notification");
const { sendNotificationList } = require("../client");
const { Settings } = require("../settings");
const webpush = require("web-push");
const EmployeeAuthService = require("../services/EmployeeAuthService");

/**
 * @param {import("socket.io").Socket} socket
 * @param {object} deps 依赖注入 { checkLogin }
 */
function notificationSocketHandler(socket, { checkLogin }) {

    socket.on("addNotification", async (notification, notificationID, callback) => {
        try {
            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);
            let notificationBean = await Notification.save(notification, notificationID, socket.userID);
            await sendNotificationList(socket);
            callback({ ok: true, msg: "Saved.", msgi18n: true, id: notificationBean.id });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    socket.on("deleteNotification", async (notificationID, callback) => {
        try {
            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);
            await Notification.delete(notificationID, socket.userID);
            await sendNotificationList(socket);
            callback({ ok: true, msg: "successDeleted", msgi18n: true });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    socket.on("testNotification", async (notification, callback) => {
        try {
            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);
            let msg = await Notification.send(notification, notification.name + " Testing");
            callback({ ok: true, msg });
        } catch (e) {
            log.error("server", e);
            callback({ ok: false, msg: e.message });
        }
    });

    socket.on("checkApprise", async (callback) => {
        try {
            checkLogin(socket);
            callback(await Notification.checkApprise());
        } catch (e) {
            callback(false);
        }
    });

    socket.on("getWebpushVapidPublicKey", async (callback) => {
        try {
            let publicVapidKey = await Settings.get("webpushPublicVapidKey");
            if (!publicVapidKey) {
                log.debug("webpush", "Generating new VAPID keys");
                const vapidKeys = webpush.generateVAPIDKeys();
                await Settings.set("webpushPublicVapidKey", vapidKeys.publicKey);
                await Settings.set("webpushPrivateVapidKey", vapidKeys.privateKey);
                publicVapidKey = vapidKeys.publicKey;
            }
            callback({ ok: true, msg: publicVapidKey });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });
}

module.exports = { notificationSocketHandler };
