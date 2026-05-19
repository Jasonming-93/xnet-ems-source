/**
 * X-NET EMS — Monitor Socket Handler
 * ============================================================
 * 职责：封装所有与 Monitor 增删改查相关的 Socket 事件处理器。
 * 从 server.js 中剥离，保持主入口文件纯净。
 *
 * 使用方式：在 server.js 的 io.on("connection") 回调中调用：
 *   monitorSocketHandler(socket, server, io);
 */

const { R } = require("redbean-node");
const { log } = require("../../src/util");
const Monitor = require("../model/monitor");
const Database = require("../database");
const {
    extractPhysicalAssetData,
    cleanPhysicalFieldsFromMonitor,
    insertMonitorAsset,
    upsertMonitorAsset,
    deleteMonitorAsset,
} = require("../service/MonitorAssetsService");
const apicache = require("../modules/apicache");
const InventoryAssetService = require("../services/InventoryAssetService");
const StatusPage = require("../model/status_page");

// ─────────────────────────────────────────────────────────────
// 内部引用（通过参数注入避免循环依赖）
// ─────────────────────────────────────────────────────────────

/**
 * Ensures that a group monitor has its associated Status Page and Tag created.
 * @param {object} bean RedBean monitor object
 * @returns {Promise<string|null>} Created Status Page slug, or null
 */
// Auto-generated marker stored in status_page.description
const AUTO_GEN_MARKER = "__xnet_auto_generated__";
// Auto-generated tag color — used as a safe-deletion fingerprint
const AUTO_GEN_TAG_COLOR = "#2563EB";

async function ensureGroupStatusPageAndTag(bean) {
    let autoCreatedStatusPageSlug = null;
    if (bean.type === "group" && bean.name) {
        // 1. Auto-create Status Page (marked with description for safe deletion)
        try {
            const slug = bean.name
                .toLowerCase()
                .replace(/[^a-z0-9-]/g, "-")
                .replace(/-+/g, "-")
                .replace(/^-|-$/g, "");
            if (slug) {
                const existingStatusPage = await R.findOne("status_page", "slug = ?", [slug]);
                if (!existingStatusPage) {
                    let statusPage = R.dispense("status_page");
                    statusPage.slug = slug;
                    statusPage.title = bean.name;
                    statusPage.description = AUTO_GEN_MARKER; // safe-delete fingerprint
                    statusPage.theme = "auto";
                    statusPage.icon = "";
                    statusPage.autoRefreshInterval = 300;
                    await R.store(statusPage);

                    let groupBean = R.dispense("group");
                    groupBean.status_page_id = statusPage.id;
                    groupBean.name = bean.name;
                    groupBean.public = true;
                    groupBean.weight = 1;
                    await R.store(groupBean);

                    let relationBean = R.dispense("monitor_group");
                    relationBean.weight = 1;
                    relationBean.group_id = groupBean.id;
                    relationBean.monitor_id = bean.id;
                    await R.store(relationBean);

                    autoCreatedStatusPageSlug = slug;
                    log.info("monitor", `Auto-created Status Page '${slug}' for Group Monitor '${bean.name}'`);
                }
            }
        } catch (groupErr) {
            log.error("monitor", `Failed to auto-create Status Page for Group Monitor: ${groupErr.message}`);
        }

        // 2. Auto-create Tag (color #2563EB = fingerprint for safe deletion)
        try {
            const existingTag = await R.findOne("tag", "name = ?", [bean.name]);
            if (!existingTag) {
                let tagBean = R.dispense("tag");
                tagBean.name = bean.name;
                tagBean.color = AUTO_GEN_TAG_COLOR;
                await R.store(tagBean);
                log.info("monitor", `Auto-created Tag '${bean.name}' for Group Monitor`);
            }
        } catch (tagErr) {
            log.error("monitor", `Failed to auto-create Tag for Group Monitor: ${tagErr.message}`);
        }
    }
    return autoCreatedStatusPageSlug;
}

/**
 * Deletes the associated Status Page and Tag for a group monitor.
 * @param {string} groupName Name of the group monitor
 */
async function deleteGroupStatusPageAndTag(groupName) {
    if (!groupName) return false;
    let deleted = false;

    const slug = groupName
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "");

    // 1. Delete Tag by name (raw SQL — avoids ORM frozen-mode issues)
    try {
        const tagRows = await R.getAll("SELECT id FROM tag WHERE name = ?", [groupName]);
        for (const tagRow of tagRows) {
            await R.exec("DELETE FROM monitor_tag WHERE tag_id = ?", [tagRow.id]);
            await R.exec("DELETE FROM tag WHERE id = ?", [tagRow.id]);
            log.info("monitor", `Auto-deleted Tag '${groupName}' id=${tagRow.id}`);
        }
    } catch (tagErr) {
        console.error("[deleteGroupStatusPageAndTag] Tag error:", tagErr);
        log.error("monitor", `Failed to auto-delete Tag '${groupName}': ${tagErr.message}`);
    }

    // 2. Delete Status Page (raw SQL — match by slug+marker OR slug+title fallback)
    if (slug) {
        try {
            const spRows = await R.getAll(
                "SELECT id, slug, title FROM status_page WHERE slug = ? AND (description = ? OR title = ?)",
                [slug, AUTO_GEN_MARKER, groupName]
            );
            log.info("monitor", `deleteGroupStatusPageAndTag: slug='${slug}', found ${spRows.length} status page(s)`);

            for (const sp of spRows) {
                const statusPageID = sp.id;
                await R.exec(
                    "DELETE FROM monitor_group WHERE group_id IN (SELECT id FROM `group` WHERE status_page_id = ?)",
                    [statusPageID]
                );
                await R.exec("DELETE FROM incident WHERE status_page_id = ?", [statusPageID]);
                await R.exec("DELETE FROM `group` WHERE status_page_id = ?", [statusPageID]);
                await R.exec("DELETE FROM status_page WHERE id = ?", [statusPageID]);
                log.info("monitor", `Auto-deleted Status Page slug='${sp.slug}' id=${statusPageID}`);
                deleted = true;
            }
        } catch (spErr) {
            console.error("[deleteGroupStatusPageAndTag] Status Page error:", spErr);
            log.error("monitor", `Failed to auto-delete Status Page '${slug}': ${spErr.message}`);
        }
    }
    return deleted;
}

/**
 * Renames Tag and Status Page when a Group Monitor is renamed.
 * Only touches auto-generated resources (fingerprint check).
 * @param {string} oldName Old group name
 * @param {string} newName New group name
 */
async function renameGroupStatusPageAndTag(oldName, newName) {
    if (!oldName || !newName || oldName === newName) return;

    // 1. Rename Tag (only if auto-generated color)
    try {
        const tag = await R.findOne("tag", "name = ? AND color = ?", [oldName, AUTO_GEN_TAG_COLOR]);
        if (tag) {
            // Also ensure no tag with newName already exists
            const conflict = await R.findOne("tag", "name = ?", [newName]);
            if (!conflict) {
                await R.exec("UPDATE tag SET name = ? WHERE id = ?", [newName, tag.id]);
                log.info("monitor", `Renamed Tag '${oldName}' → '${newName}'`);
            }
        }
    } catch (e) {
        log.error("monitor", `Failed to rename Tag: ${e.message}`);
    }

    // 2. Rename Status Page (only if auto-generated marker)
    try {
        const oldSlug = oldName.toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
        const newSlug = newName.toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
        const statusPage = await R.findOne("status_page", "slug = ? AND description = ?", [oldSlug, AUTO_GEN_MARKER]);
        if (statusPage && newSlug) {
            const conflict = await R.findOne("status_page", "slug = ?", [newSlug]);
            if (!conflict) {
                statusPage.slug = newSlug;
                statusPage.title = newName;
                await R.store(statusPage);
                // Also rename the group inside the status page
                await R.exec("UPDATE `group` SET name = ? WHERE status_page_id = ?", [newName, statusPage.id]);
                log.info("monitor", `Renamed Status Page '${oldSlug}' → '${newSlug}'`);
            }
        }
    } catch (e) {
        log.error("monitor", `Failed to rename Status Page: ${e.message}`);
    }
}

/**
 * 注册所有与 Monitor 相关的 Socket 事件
 * @param {object} socket - Socket.io socket 实例
 * @param {object} server - UptimeKumaServer 实例
 * @param {object} io     - Socket.io server 实例
 * @param {Function} checkLogin - 登录校验函数
 * @param {Function} startMonitor - 启动监控函数
 * @param {Function} pauseMonitor - 暂停监控函数
 * @param {Function} restartMonitor - 重启监控函数
 * @param {Function} updateMonitorNotification - 更新通知绑定函数
 */
function monitorSocketHandler(socket, server, io, {
    checkLogin,
    startMonitor,
    pauseMonitor,
    restartMonitor,
    updateMonitorNotification,
}) {

    // ─── 新增 Monitor ───────────────────────────────────────
    socket.on("add", async (monitor, callback) => {
        try {
            checkLogin(socket);
            let bean = R.dispense("monitor");

            let notificationIDList = monitor.notificationIDList;
            delete monitor.notificationIDList;

            // Ensure status code ranges are strings
            if (!monitor.accepted_statuscodes.every((code) => typeof code === "string")) {
                throw new Error("Accepted status codes are not all strings");
            }
            monitor.accepted_statuscodes_json = JSON.stringify(monitor.accepted_statuscodes);
            delete monitor.accepted_statuscodes;

            monitor.kafkaProducerBrokers = JSON.stringify(monitor.kafkaProducerBrokers);
            monitor.kafkaProducerSaslOptions = JSON.stringify(monitor.kafkaProducerSaslOptions);
            monitor.conditions = JSON.stringify(monitor.conditions);
            monitor.rabbitmqNodes = JSON.stringify(monitor.rabbitmqNodes);

            // 提取物理资产字段（在 ORM import 前）
            const physicalAssetData = extractPhysicalAssetData(monitor);
            // 清洗物理资产字段（防止 ORM 写入 monitor 主表）
            cleanPhysicalFieldsFromMonitor(monitor);

            bean.import(monitor);
            if (monitor.retryOnlyOnStatusCodeFailure !== undefined) {
                bean.retry_only_on_status_code_failure = monitor.retryOnlyOnStatusCodeFailure;
            }
            bean.user_id = socket.userID;
            bean.validate();
            await R.store(bean);

            // [Feature] 为新创建的 Group Monitor 自动创建 Status Page 和 关联标签 (Tag)
            const autoCreatedStatusPageSlug = await ensureGroupStatusPageAndTag(bean);
            if (autoCreatedStatusPageSlug) {
                await StatusPage.sendStatusPageList(io, socket);
            }

            // 写入物理资产数据到 monitor_assets 表
            await insertMonitorAsset(bean.id, physicalAssetData);
            await updateMonitorNotification(bean.id, notificationIDList);
            await server.sendUpdateMonitorIntoList(socket, bean.id);

            if (monitor.active !== false) {
                await startMonitor(socket.userID, bean.id);
            }

            log.info("monitor", `Added Monitor: ${bean.id} User ID: ${socket.userID}`);

            // [Inventory Design Principle: DO NOT AUTO-BIND HERE]
            // We intentionally do not auto-bind inventory assets purely based on MAC or hostname during Monitor creation.
            // Monitor creation and online status must remain fully independent of inventory state.
            // Linking should be a manual or explicitly triggered optional step.
            callback({
                ok: true,
                msg: "successAdded",
                msgi18n: true,
                monitorID: bean.id,
                statusPageSlug: autoCreatedStatusPageSlug,
            });
        } catch (e) {
            log.error("monitor", `Error adding Monitor: ${monitor.id} User ID: ${socket.userID}`);
            callback({
                ok: false,
                msg: e.message,
            });
        }
    });

    // ─── 编辑 Monitor ───────────────────────────────────────
    socket.on("editMonitor", async (monitor, callback) => {
        try {
            let removeGroupChildren = false;
            checkLogin(socket);

            let bean = await R.findOne("monitor", " id = ? ", [monitor.id]);
            const oldName = bean?.name;
            const oldType = bean?.type;

            if (bean.user_id !== socket.userID) {
                throw new Error("Permission denied.");
            }

            // 检测父节点是否为自身的后代（避免循环）
            if (monitor.parent !== null) {
                const childIDs = await Monitor.getAllChildrenIDs(monitor.id);
                if (childIDs.includes(monitor.parent)) {
                    throw new Error("Invalid Monitor Group");
                }
            }

            if (bean.type === "group" && monitor.type !== bean.type) {
                removeGroupChildren = true;
            }

            if (!monitor.accepted_statuscodes.every((code) => typeof code === "string")) {
                throw new Error("Accepted status codes are not all strings");
            }

            bean.name = monitor.name;
            bean.description = monitor.description;
            bean.parent = monitor.parent;
            bean.type = monitor.type;
            bean.subtype = monitor.subtype;
            bean.url = monitor.url;
            bean.wsIgnoreSecWebsocketAcceptHeader = monitor.wsIgnoreSecWebsocketAcceptHeader;
            bean.wsSubprotocol = monitor.wsSubprotocol;
            bean.method = monitor.method;
            bean.body = monitor.body;
            bean.ipFamily = monitor.ipFamily;
            bean.headers = monitor.headers;
            bean.basic_auth_user = monitor.basic_auth_user;
            bean.basic_auth_pass = monitor.basic_auth_pass;
            bean.timeout = monitor.timeout;
            bean.oauth_client_id = monitor.oauth_client_id;
            bean.oauth_client_secret = monitor.oauth_client_secret;
            bean.oauth_auth_method = monitor.oauth_auth_method;
            bean.oauth_token_url = monitor.oauth_token_url;
            bean.oauth_scopes = monitor.oauth_scopes;
            bean.oauth_audience = monitor.oauth_audience;
            bean.tlsCa = monitor.tlsCa;
            bean.tlsCert = monitor.tlsCert;
            bean.tlsKey = monitor.tlsKey;
            bean.interval = monitor.interval;
            bean.retryInterval = monitor.retryInterval;
            bean.resendInterval = monitor.resendInterval;
            bean.hostname = monitor.hostname;
            bean.game = monitor.game;
            bean.maxretries = monitor.maxretries;
            bean.port = parseInt(monitor.port);
            bean.location = monitor.location;
            bean.protocol = monitor.protocol;

            if (isNaN(bean.port)) {
                bean.port = null;
            }

            bean.keyword = monitor.keyword;
            bean.invertKeyword = monitor.invertKeyword;
            bean.ignoreTls = monitor.ignoreTls;
            bean.expiryNotification = monitor.expiryNotification;
            bean.domainExpiryNotification = monitor.domainExpiryNotification;
            bean.upsideDown = monitor.upsideDown;
            bean.packetSize = monitor.packetSize;
            bean.maxredirects = monitor.maxredirects;
            bean.accepted_statuscodes_json = JSON.stringify(monitor.accepted_statuscodes);
            bean.save_response = monitor.saveResponse;
            bean.save_error_response = monitor.saveErrorResponse;
            bean.response_max_length = monitor.responseMaxLength;
            bean.dns_resolve_type = monitor.dns_resolve_type;
            bean.dns_resolve_server = monitor.dns_resolve_server;
            bean.pushToken = monitor.pushToken;
            bean.docker_container = monitor.docker_container;
            bean.docker_host = monitor.docker_host;
            bean.proxyId = Number.isInteger(monitor.proxyId) ? monitor.proxyId : null;
            bean.mqttUsername = monitor.mqttUsername;
            bean.mqttPassword = monitor.mqttPassword;
            bean.mqttTopic = monitor.mqttTopic;
            bean.mqttSuccessMessage = monitor.mqttSuccessMessage;
            bean.mqttCheckType = monitor.mqttCheckType;
            bean.mqttWebsocketPath = monitor.mqttWebsocketPath;
            bean.databaseConnectionString = monitor.databaseConnectionString;
            bean.databaseQuery = monitor.databaseQuery;
            bean.authMethod = monitor.authMethod;
            bean.authWorkstation = monitor.authWorkstation;
            bean.authDomain = monitor.authDomain;
            bean.grpcUrl = monitor.grpcUrl;
            bean.grpcProtobuf = monitor.grpcProtobuf;
            bean.grpcServiceName = monitor.grpcServiceName;
            bean.grpcMethod = monitor.grpcMethod;
            bean.grpcBody = monitor.grpcBody;
            bean.grpcMetadata = monitor.grpcMetadata;
            bean.grpcEnableTls = monitor.grpcEnableTls;
            bean.radiusUsername = monitor.radiusUsername;
            bean.radiusPassword = monitor.radiusPassword;
            bean.radiusCalledStationId = monitor.radiusCalledStationId;
            bean.radiusCallingStationId = monitor.radiusCallingStationId;
            bean.radiusSecret = monitor.radiusSecret;
            bean.httpBodyEncoding = monitor.httpBodyEncoding;
            bean.expectedValue = monitor.expectedValue;
            bean.jsonPath = monitor.jsonPath;
            bean.kafkaProducerTopic = monitor.kafkaProducerTopic;
            bean.kafkaProducerBrokers = JSON.stringify(monitor.kafkaProducerBrokers);
            bean.kafkaProducerAllowAutoTopicCreation = monitor.kafkaProducerAllowAutoTopicCreation;
            bean.kafkaProducerSaslOptions = JSON.stringify(monitor.kafkaProducerSaslOptions);
            bean.kafkaProducerMessage = monitor.kafkaProducerMessage;
            bean.cacheBust = monitor.cacheBust;
            bean.kafkaProducerSsl = monitor.kafkaProducerSsl;
            bean.kafkaProducerAllowAutoTopicCreation = monitor.kafkaProducerAllowAutoTopicCreation;
            bean.gamedigGivenPortOnly = monitor.gamedigGivenPortOnly;
            bean.remote_browser = monitor.remote_browser;
            bean.smtpSecurity = monitor.smtpSecurity;
            bean.snmpVersion = monitor.snmpVersion;
            bean.snmpOid = monitor.snmpOid;
            bean.jsonPathOperator = monitor.jsonPathOperator;
            bean.retry_only_on_status_code_failure = Boolean(monitor.retryOnlyOnStatusCodeFailure);
            bean.timeout = monitor.timeout;
            bean.rabbitmqNodes = JSON.stringify(monitor.rabbitmqNodes);
            bean.rabbitmqUsername = monitor.rabbitmqUsername;
            bean.rabbitmqPassword = monitor.rabbitmqPassword;
            bean.conditions = JSON.stringify(monitor.conditions);
            bean.manual_status = monitor.manual_status;
            bean.system_service_name = monitor.system_service_name;
            bean.expected_tls_alert = monitor.expectedTlsAlert;
            bean.ping_numeric = monitor.ping_numeric;
            bean.ping_count = monitor.ping_count;
            bean.ping_per_request_timeout = monitor.ping_per_request_timeout;

            bean.validate();
            await R.store(bean);

            // [Feature] Group 重命名：原地 Rename Tag + Status Page（保留历史数据）
            let listUpdated = false;
            if (oldType === "group" && bean.type === "group" && oldName && oldName !== bean.name) {
                await renameGroupStatusPageAndTag(oldName, bean.name);
                listUpdated = true;
            }

            // [Feature] 为修改的 Group Monitor 自动创建 Status Page 和 关联标签 (Tag)
            const autoCreatedStatusPageSlug = await ensureGroupStatusPageAndTag(bean);
            if (autoCreatedStatusPageSlug || listUpdated) {
                await StatusPage.sendStatusPageList(io, socket);
            }

            // UPSERT 物理资产数据
            await upsertMonitorAsset(bean.id, monitor);

            if (removeGroupChildren) {
                await Monitor.unlinkAllChildren(monitor.id);
            }

            await updateMonitorNotification(bean.id, monitor.notificationIDList);

            if (await Monitor.isActive(bean.id, bean.active)) {
                await restartMonitor(socket.userID, bean.id);
            }

            await server.sendMonitorList(socket);

            // ── Inventory sync ────────────────────────────────────────────────
            // If this monitor is linked to an inventory asset, push the updated
            // URL/hostname/type/name back so the inventory record stays current.
            await InventoryAssetService.syncFromMonitor(bean.id, monitor, String(socket.userID));

            if (typeof callback === "function") {
                callback({
                    ok: true,
                    msg: "Saved successfully!",
                    statusPageSlug: autoCreatedStatusPageSlug,
                });
            }
        } catch (e) {
            // 完整堆栈输出，便于在开发日志中定位根因（SQLite 列不存在、类型错误等）
            console.error("[editMonitor] 保存失败:", e.stack || e);
            log.error("monitor", e);
            if (typeof callback === "function") {
                callback({
                    ok: false,
                    msg: e.message,
                });
            }
        }
    });

    // ─── 快速更新设备坐标（地图 Popup 中一键定位保存，或拖拽更新）───────
    // [安全] 两个别名接口统一鉴权后交给内部 handler
    socket.on("updateMonitorPosition", async (monitorID, lat, lng, callback) => {
        return await updateMonitorCoordsHandler(monitorID, lat, lng, callback);
    });

    socket.on("updateMonitorCoords", async (monitorID, lat, lng, callback) => {
        return await updateMonitorCoordsHandler(monitorID, lat, lng, callback);
    });

    async function updateMonitorCoordsHandler(monitorID, lat, lng, callback) {
        try {
            // [FIX-Critical-1] 强制鉴权：未登录客户端直接拒绝
            checkLogin(socket);

            const parsedLat = parseFloat(lat);
            const parsedLng = parseFloat(lng);

            if (
                isNaN(parsedLat) || isNaN(parsedLng) ||
                parsedLat < -90 || parsedLat > 90 ||
                parsedLng < -180 || parsedLng > 180
            ) {
                throw new Error("Invalid coordinates");
            }

            // [FIX-Critical-2] 所有权校验：只有 monitor 的归属用户才能更新坐标
            const ownership = await R.findOne(
                "monitor",
                "id = ? AND user_id = ?",
                [monitorID, socket.userID]
            );
            if (!ownership) {
                throw new Error("Permission denied: monitor not found or access forbidden");
            }

            await R.exec(
                "UPDATE monitor_assets SET lat=?, lng=? WHERE monitor_id=?",
                [parsedLat, parsedLng, monitorID]
            );

            // [FIX-Critical-3] Delta广播替代全量 sendMonitorList
            // 只推送 {id, lat, lng} ~50字节，而非几MB的全量JSON
            // 广播给 userID 房间内所有在线客户端，修复多客户端幽灵状态问题
            io.to(socket.userID).emit("monitorPositionDelta", {
                monitorID: String(monitorID),
                lat: parsedLat,
                lng: parsedLng,
            });

            if (typeof callback === "function") {
                callback({ ok: true, msg: "Saved successfully!" });
            }
        } catch (e) {
            log.error("monitor", e);
            if (typeof callback === "function") {
                callback({ ok: false, msg: e.message });
            }
        }
    }

    // [接口 B] 快速更新线路路径
    socket.on("updateLinePath", async (monitorID, pathData, callback) => {
        try {
            // [FIX-Critical-1] 强制鉴权
            checkLogin(socket);

            // [FIX-Critical-2] 所有权校验
            const ownership = await R.findOne(
                "monitor",
                "id = ? AND user_id = ?",
                [monitorID, socket.userID]
            );
            if (!ownership) {
                throw new Error("Permission denied: monitor not found or access forbidden");
            }

            // pathData 合法性校验
            if (!Array.isArray(pathData)) {
                throw new Error("Invalid pathData: expected Array");
            }

            const { updateLinePath } = require("../service/MonitorAssetsService");
            await updateLinePath(monitorID, pathData);

            // [FIX-Critical-3] Delta广播替代全量 sendMonitorList
            // 只推送修改的线缆路径，广播给全部在线客户端同步视图
            io.to(socket.userID).emit("monitorPathDelta", {
                monitorID: String(monitorID),
                cablePath: pathData,
            });

            if (typeof callback === "function") {
                callback({ ok: true, msg: "Path saved successfully!" });
            }
        } catch (e) {
            log.error("monitor", e);
            if (typeof callback === "function") {
                callback({ ok: false, msg: e.message });
            }
        }
    });

    // ─── 获取 Monitor 列表 ──────────────────────────────────
    socket.on("getMonitorList", async (callback) => {
        try {
            checkLogin(socket);
            await server.sendMonitorList(socket);
            callback({ ok: true });
        } catch (e) {
            log.error("monitor", e);
            callback({ ok: false, msg: e.message });
        }
    });

    // ─── 获取单个 Monitor 详情 ──────────────────────────────
    socket.on("getMonitor", async (monitorID, callback) => {
        try {
            checkLogin(socket);
            log.info("monitor", `Get Monitor: ${monitorID} User ID: ${socket.userID}`);
            let monitor = await R.findOne("monitor", " id = ? AND user_id = ? ", [monitorID, socket.userID]);
            const monitorData = [{ id: monitor.id, active: monitor.active }];
            const preloadData = await Monitor.preparePreloadData(monitorData);
            callback({
                ok: true,
                monitor: monitor.toJSON(preloadData),
            });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    // ─── 获取心跳历史 ───────────────────────────────────────
    socket.on("getMonitorBeats", async (monitorID, period, callback) => {
        try {
            checkLogin(socket);
            log.info("monitor", `Get Monitor Beats: ${monitorID} User ID: ${socket.userID}`);

            if (period == null) {
                throw new Error("Invalid period.");
            }

            const sqlHourOffset = Database.sqlHourOffset();
            let list = await R.getAll(
                `SELECT * FROM heartbeat WHERE monitor_id = ? AND time > ${sqlHourOffset} ORDER BY time ASC`,
                [monitorID, -period]
            );

            callback({ ok: true, data: list });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    // ─── 启动/恢复 Monitor ──────────────────────────────────
    socket.on("resumeMonitor", async (monitorID, callback) => {
        try {
            checkLogin(socket);
            await startMonitor(socket.userID, monitorID);
            await server.sendUpdateMonitorIntoList(socket, monitorID);
            callback({ ok: true, msg: "successResumed", msgi18n: true });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    // ─── 暂停 Monitor ───────────────────────────────────────
    socket.on("pauseMonitor", async (monitorID, callback) => {
        try {
            checkLogin(socket);
            await pauseMonitor(socket.userID, monitorID);
            await server.sendUpdateMonitorIntoList(socket, monitorID);
            callback({ ok: true, msg: "successPaused", msgi18n: true });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    // ─── 删除 Monitor ───────────────────────────────────────
    socket.on("deleteMonitor", async (monitorID, deleteChildren, callback) => {
        try {
            // 向后兼容：如果 deleteChildren 被省略，第二个参数就是 callback
            if (typeof deleteChildren === "function") {
                callback = deleteChildren;
                deleteChildren = false;
            }

            checkLogin(socket);
            const startTime = Date.now();

            const monitor = await R.findOne("monitor", " id = ? AND user_id = ? ", [monitorID, socket.userID]);

            if (monitor && monitor.type === "group") {
                const children = await Monitor.getChildren(monitorID);

                if (deleteChildren) {
                    log.info("manage", `Delete Group and Children: ${monitorID} User ID: ${socket.userID}`);
                    if (children && children.length > 0) {
                        for (const child of children) {
                            await Monitor.deleteMonitorRecursively(child.id, socket.userID);
                            await server.sendDeleteMonitorFromList(socket, child.id);
                        }
                    }
                } else {
                    log.info("manage", `Delete Group (unlink children): ${monitorID} User ID: ${socket.userID}`);
                    await Monitor.unlinkAllChildren(monitorID);
                    if (children && children.length > 0) {
                        for (const child of children) {
                            await server.sendUpdateMonitorIntoList(socket, child.id);
                        }
                    }
                }
            } else {
                log.info("manage", `Delete Monitor: ${monitorID} User ID: ${socket.userID}`);
            }

            // ── Auto-delete associated tag and status page if it is a group ─────
            if (monitor && monitor.type === "group" && monitor.name) {
                await deleteGroupStatusPageAndTag(monitor.name);
                // Always broadcast — UI must reflect the deletion regardless
                await StatusPage.sendStatusPageList(io, socket);
            }

            await Monitor.deleteMonitor(monitorID, socket.userID);
            apicache.clear();

            const elapsed = Date.now() - startTime;
            log.info("DB", `Delete Monitor completed in: ${elapsed} ms`);

            callback({ ok: true, msg: "successDeleted", msgi18n: true });
            await server.sendDeleteMonitorFromList(socket, monitorID);

            // ── Inventory auto-unbind ─────────────────────────────────────────
            // When a monitor is deleted, any linked inventory asset must revert
            // to 'staging' so it can be redeployed. This never blocks deletion.
            await InventoryAssetService.unbindMonitorByMonitorId(monitorID, String(socket.userID));

        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    // ─── 域名有效性检查 ─────────────────────────────────────
    socket.on("checkDomain", async (partial, callback) => {
        try {
            checkLogin(socket);
            const DomainExpiry = require("../model/domain_expiry");
            const supportInfo = await DomainExpiry.checkSupport(partial);
            callback({
                ok: true,
                domain: supportInfo.domain,
                tld: supportInfo.tld,
            });
        } catch (e) {
            callback({
                ok: false,
                msg: e.message,
                msgi18n: !!e.msgi18n,
                meta: e.meta ?? {},
            });
        }
    });
    // ─── 同步所有 Group Monitor 的 Status Page（补建历史遗漏）───────────
    socket.on("syncGroupStatusPages", async (callback) => {
        try {
            checkLogin(socket);
            const groups = await R.find("monitor", " type = 'group' AND user_id = ? ", [socket.userID]);
            let created = 0;
            for (const bean of groups) {
                const slug = await ensureGroupStatusPageAndTag(bean);
                if (slug) created++;
            }
            if (created > 0) {
                await StatusPage.sendStatusPageList(io, socket);
            }
            callback({ ok: true, created });
        } catch (e) {
            log.error("monitor", `syncGroupStatusPages error: ${e.message}`);
            callback({ ok: false, msg: e.message });
        }
    });
}

module.exports = { monitorSocketHandler };
