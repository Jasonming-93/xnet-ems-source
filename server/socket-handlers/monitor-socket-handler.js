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
const { log, genSecret } = require("../../src/util");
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
const OrphanMonitorMatcher = require("../services/OrphanMonitorMatcher");
const StatusPage = require("../model/status_page");
// ─── [Domain Isolation] 生命周期编排器 ───────────────────────────────
const LifecycleOrchestrator = require("../core/LifecycleOrchestrator");
// ─── [PHASE 3 TASK 1] StatusPage 跨域逻辑已迁移到 StatusPageService ──
const StatusPageService = require("../services/StatusPageService");
// ─── [PHASE 3 TASK 2] GIS 坐标写入已迁移到 GISService ────────────────
const GISService = require("../services/GISService");
const EmployeeAuthService = require("../services/EmployeeAuthService");
const EmployeeAuditService = require("../services/EmployeeAuditService");

// ─────────────────────────────────────────────────────────────
// 内部引用（通过参数注入避免循环依赖）
// ─────────────────────────────────────────────────────────────

// ─── [PHASE 3 TASK 1] BEFORE: 以下 3 个内联函数已移除 ─────────────────
// ensureGroupStatusPageAndTag  → StatusPageService.ensureGroupStatusPageAndTag
// deleteGroupStatusPageAndTag  → StatusPageService.deleteGroupStatusPageAndTag
// renameGroupStatusPageAndTag  → StatusPageService.renameGroupStatusPageAndTag
// ─────────────────────────────────────────────────────────────────────────

// [已删除内联函数占位符 - 防止误回滚]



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
            EmployeeAuthService.assertCanWrite(socket);

            // Extract optional inventoryAssetId passed by inventory deploy flow (never stored on monitor table)
            const requestedInventoryAssetId = monitor.inventoryAssetId ? Number(monitor.inventoryAssetId) : null;
            delete monitor.inventoryAssetId;

            let notificationIDList = monitor.notificationIDList;
            delete monitor.notificationIDList;

            const actorCtx = EmployeeAuthService.getActorContext(socket);
            if (!actorCtx.canManagePushUrl) {
                if (monitor.pushToken) {
                    throw new Error("Permission denied: push URL / token configuration requires admin or assigned permission.");
                }
                delete monitor.pushToken;
            }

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

            // Snapshot raw payload (with physical fields) for upsertMonitorAsset if reusing an orphan monitor
            const rawMonitorForAssets = { ...monitor };

            // 提取物理资产字段（在 ORM import 前）
            const physicalAssetData = extractPhysicalAssetData(monitor);
            // 清洗物理资产字段（防止 ORM 写入 monitor 主表）
            cleanPhysicalFieldsFromMonitor(monitor);

            // Locate target unbound inventory asset (explicit inventoryAssetId first, then MAC/hostname auto-match)
            let autoBoundAsset = null;
            if (requestedInventoryAssetId) {
                const requestedAsset = await R.findOne("inventory_assets", " id = ? ", [requestedInventoryAssetId]);
                if (requestedAsset && !requestedAsset.current_monitor_id) {
                    autoBoundAsset = requestedAsset;
                }
            }
            if (!autoBoundAsset && physicalAssetData.macAddress) {
                autoBoundAsset = await R.findOne("inventory_assets", " mac_address = ? AND lifecycle_state IN ('inventory', 'staging') ", [physicalAssetData.macAddress]);
            }
            if (!autoBoundAsset && monitor.hostname) {
                let potentialAssets = await R.find("inventory_assets", " lifecycle_state IN ('inventory', 'staging') ");
                for (const asset of potentialAssets) {
                    try {
                        let custom = typeof asset.custom_json === "string" ? JSON.parse(asset.custom_json) : asset.custom_json;
                        if (custom && (custom.hostname === monitor.hostname || custom.ip === monitor.hostname)) {
                            autoBoundAsset = asset;
                            break;
                        }
                    } catch (e) {
                        // ignore malformed json
                    }
                }
            }

            // Enforce regional scope for non-admin operators before creating/reusing monitor
            if (EmployeeAuthService.getActorContext(socket).role !== "admin") {
                if (autoBoundAsset) {
                    const assetRegion = EmployeeAuthService.extractAssetRegion(autoBoundAsset);
                    EmployeeAuthService.assertRegionAllowed(socket, assetRegion);
                }
                if (monitor.parent != null) {
                    await EmployeeAuthService.assertMonitorRegionAllowed(socket, monitor.parent);
                }
                let targetRegion =
                    (autoBoundAsset ? EmployeeAuthService.extractAssetRegion(autoBoundAsset) : null) ||
                    physicalAssetData.district ||
                    null;
                if (!targetRegion && monitor.parent != null) {
                    const parentRow = await R.getRow("SELECT name FROM monitor WHERE id = ?", [monitor.parent]);
                    if (parentRow && parentRow.name) targetRegion = parentRow.name;
                }
                EmployeeAuthService.assertRegionAllowed(socket, targetRegion);
            }

            // If deploying an unbound inventory asset and a same-region same-IP orphan monitor exists,
            // reuse and take over that monitor instead of creating a duplicate.
            if (autoBoundAsset && !autoBoundAsset.current_monitor_id) {
                const reusableOrphan = await OrphanMonitorMatcher.findReusableOrphanMonitor({
                    userId: socket.userID,
                    asset: autoBoundAsset,
                    monitorPayload: rawMonitorForAssets,
                });

                if (reusableOrphan) {
                    const existingBean = await R.findOne("monitor", " id = ? AND user_id = ? ", [reusableOrphan.id, socket.userID]);
                    if (existingBean) {
                        log.info("monitor", `Reusing orphan monitor ${existingBean.id} for inventory asset ${autoBoundAsset.id} (${monitor.hostname || monitor.name})`);
                        const prevPushToken = existingBean.pushToken;
                        delete monitor.id;
                        existingBean.import(monitor);
                        if (!actorCtx.canManagePushUrl) {
                            existingBean.pushToken = prevPushToken || (monitor.type === "push" ? genSecret(32) : prevPushToken);
                        } else if (monitor.type === "push" && !existingBean.pushToken) {
                            existingBean.pushToken = prevPushToken || genSecret(32);
                        }
                        if (monitor.retryOnlyOnStatusCodeFailure !== undefined) {
                            existingBean.retry_only_on_status_code_failure = monitor.retryOnlyOnStatusCodeFailure;
                        }
                        existingBean.user_id = socket.userID;
                        existingBean.validate();
                        await R.store(existingBean);

                        await upsertMonitorAsset(existingBean.id, rawMonitorForAssets);
                        await InventoryAssetService.bindMonitor(autoBoundAsset.id, existingBean.id, String(socket.userID));
                        try {
                            const spRes = await StatusPageService.syncDeployedMonitorToDefaultStatusPage(existingBean.id);
                            if (spRes.createdStatusPage) {
                                await StatusPage.sendStatusPageList(io, socket);
                            }
                        } catch (spErr) {
                            log.warn("monitor", `Status page sync on orphan reuse failed: ${spErr.message}`);
                        }

                        await updateMonitorNotification(existingBean.id, notificationIDList);
                        await server.sendUpdateMonitorIntoList(socket, existingBean.id);

                        if (monitor.active !== false) {
                            if (restartMonitor) {
                                await restartMonitor(socket.userID, existingBean.id);
                            } else if (startMonitor) {
                                await startMonitor(socket.userID, existingBean.id);
                            }
                        }

                        callback({
                            ok: true,
                            msg: "successAdded",
                            msgi18n: true,
                            monitorID: existingBean.id,
                            reusedExistingMonitor: true,
                        });
                        return;
                    }
                }
            }

            let bean = R.dispense("monitor");
            if (monitor.type === "push" && !monitor.pushToken) {
                monitor.pushToken = genSecret(32);
            }
            bean.import(monitor);
            if (monitor.retryOnlyOnStatusCodeFailure !== undefined) {
                bean.retry_only_on_status_code_failure = monitor.retryOnlyOnStatusCodeFailure;
            }
            bean.user_id = socket.userID;
            bean.validate();
            await R.store(bean);

            // [PHASE 3 TASK 1 AFTER] 委托 StatusPageService 处理跨域 StatusPage/Tag 创建
            const autoCreatedStatusPageSlug = await StatusPageService.ensureGroupStatusPageAndTag(bean);
            if (autoCreatedStatusPageSlug) {
                await StatusPage.sendStatusPageList(io, socket);
            }

            // 写入物理资产数据到 monitor_assets 表
            await insertMonitorAsset(bean.id, physicalAssetData);

            if (autoBoundAsset) {
                log.info("monitor", `Auto-binding monitor ${bean.id} to inventory asset ${autoBoundAsset.id}`);
                await InventoryAssetService.bindMonitor(autoBoundAsset.id, bean.id, String(socket.userID));
                try {
                    const spRes = await StatusPageService.syncDeployedMonitorToDefaultStatusPage(bean.id);
                    if (spRes.createdStatusPage) {
                        await StatusPage.sendStatusPageList(io, socket);
                    }
                } catch (spErr) {
                    log.warn("monitor", `Status page sync on auto-bind failed: ${spErr.message}`);
                }
            }

            await updateMonitorNotification(bean.id, notificationIDList);
            await server.sendUpdateMonitorIntoList(socket, bean.id);

            if (monitor.active !== false) {
                await startMonitor(socket.userID, bean.id);
            }

            log.info("monitor", `Added Monitor: ${bean.id} User ID: ${socket.userID}`);
            await EmployeeAuditService.record({
                actor: socket,
                action: "monitor.create",
                targetType: "monitor",
                targetId: bean.id,
                region: EmployeeAuthService.extractAssetRegion(autoBoundAsset) || physicalAssetData.district || null,
                summary: `Created monitor ${bean.name || bean.hostname || bean.id}`,
                after: { id: bean.id, name: bean.name, type: bean.type, hostname: bean.hostname },
            });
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
            EmployeeAuthService.assertCanWrite(socket);

            let bean = await R.findOne("monitor", " id = ? ", [monitor.id]);
            const oldName = bean?.name;
            const oldType = bean?.type;

            if (!bean || bean.user_id !== socket.userID) {
                throw new Error("Permission denied.");
            }
            const existingRegion = await EmployeeAuthService.assertMonitorRegionAllowed(socket, bean.id);
            if (monitor.district) {
                EmployeeAuthService.assertRegionAllowed(socket, monitor.district);
            }
            if (monitor.parent != null && Number(monitor.parent) !== Number(bean.parent)) {
                await EmployeeAuthService.assertMonitorRegionAllowed(socket, monitor.parent);
            }

            // 检测父节点是否为自身的后代（避免循环）
            if (monitor.parent !== null) {
                const childIDs = await Monitor.getAllChildrenIDs(monitor.id);
                if (childIDs.includes(monitor.parent)) {
                    throw new Error("Invalid Monitor Group");
                }
            }

            if (bean.type === "group" || monitor.type === "group") {
                if (oldName !== monitor.name || bean.type !== monitor.type) {
                    EmployeeAuthService.assertAdmin(socket);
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
            const editActorCtx = EmployeeAuthService.getActorContext(socket);
            if (!editActorCtx.canManagePushUrl) {
                if (monitor.pushToken) {
                    throw new Error("Permission denied: push URL / token reset requires admin or assigned permission.");
                }
                // Preserve existing pushToken untouched when editor lacks push_url permission
            } else {
                bean.pushToken = monitor.pushToken || bean.pushToken;
            }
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

            // [PHASE 3 TASK 1 AFTER] 委托 StatusPageService 处理重命名 + 自动创建
            let listUpdated = false;
            if (oldType === "group" && bean.type === "group" && oldName && oldName !== bean.name) {
                await StatusPageService.renameGroupStatusPageAndTag(oldName, bean.name);
                listUpdated = true;
            }

            const autoCreatedStatusPageSlug = await StatusPageService.ensureGroupStatusPageAndTag(bean);
            if (autoCreatedStatusPageSlug || listUpdated) {
                await StatusPage.sendStatusPageList(io, socket);
            }

            // UPSERT 物理资产数据
            await upsertMonitorAsset(bean.id, monitor);
            // Sync coordinates to inventory_assets & regional_mikrotik_roots when edited via form
            const formLat = monitor.lat ?? monitor.latitude;
            const formLng = monitor.lng ?? monitor.longitude;
            if (formLat !== undefined && formLat !== null && formLat !== "" && formLng !== undefined && formLng !== null && formLng !== "") {
                const parsedFormLat = parseFloat(formLat);
                const parsedFormLng = parseFloat(formLng);
                if (Number.isFinite(parsedFormLat) && Number.isFinite(parsedFormLng) &&
                    parsedFormLat >= -90 && parsedFormLat <= 90 && parsedFormLng >= -180 && parsedFormLng <= 180) {
                    await GISService.updateCoords(bean.id, socket.userID, parsedFormLat, parsedFormLng);
                }
            }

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
            await InventoryAssetService.syncFromMonitor(bean.id, monitor, socket.actorUsername || String(socket.userID));

            await EmployeeAuditService.record({
                actor: socket,
                action: "monitor.update",
                targetType: "monitor",
                targetId: bean.id,
                region: monitor.district || existingRegion || null,
                summary: `Updated monitor ${bean.name || bean.id}`,
                before: { name: oldName, type: oldType },
                after: { name: bean.name, type: bean.type, hostname: bean.hostname, parent: bean.parent },
            });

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
            EmployeeAuthService.assertCanWrite(socket);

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
            const region = await EmployeeAuthService.assertMonitorRegionAllowed(socket, monitorID);

            // [PHASE 3 TASK 2 AFTER] 委托 GISService 处理坐标写入（移除 handler 直接 SQL）
            const coords = await GISService.updateCoords(monitorID, socket.userID, lat, lng);

            await EmployeeAuditService.record({
                actor: socket,
                action: "monitor.coords",
                targetType: "monitor",
                targetId: monitorID,
                region: region || null,
                summary: `Updated coordinates for monitor #${monitorID}`,
                after: { lat: coords.lat, lng: coords.lng },
            });

            // Delta广播（只推送 ~50 字节，而非全量 JSON）
            const deltaPayload = {
                monitorID: String(monitorID),
                lat: coords.lat,
                lng: coords.lng,
            };
            io.to(socket.userID).emit("monitorPositionDelta", deltaPayload);
            if (io && io.sockets && io.sockets.sockets) {
                for (const s of io.sockets.sockets.values()) {
                    if (s && s.actorRole && s.actorRole !== "admin" && EmployeeAuthService.isRegionAllowed(s, region)) {
                        s.emit("monitorPositionDelta", deltaPayload);
                    }
                }
            }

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
            EmployeeAuthService.assertCanWrite(socket);
            const region = await EmployeeAuthService.assertMonitorRegionAllowed(socket, monitorID);

            // [PHASE 3 TASK 2] 所有权校验 + 写入均委托 GISService

            // [PHASE 3 TASK 2 AFTER] 委托 GISService 处理路径写入（包含格式校验 + 权限校验）
            await GISService.updateLinePath(monitorID, socket.userID, pathData);

            await EmployeeAuditService.record({
                actor: socket,
                action: "monitor.cable_path",
                targetType: "monitor",
                targetId: monitorID,
                region: region || null,
                summary: `Updated cable path for monitor #${monitorID}`,
            });

            // [FIX-Critical-3] Delta广播替代全量 sendMonitorList
            // 只推送修改的线缆路径，广播给全部在线客户端同步视图
            const pathDelta = {
                monitorID: String(monitorID),
                cablePath: pathData,
            };
            io.to(socket.userID).emit("monitorPathDelta", pathDelta);
            if (io && io.sockets && io.sockets.sockets) {
                for (const s of io.sockets.sockets.values()) {
                    if (s && s.actorRole && s.actorRole !== "admin" && EmployeeAuthService.isRegionAllowed(s, region)) {
                        s.emit("monitorPathDelta", pathDelta);
                    }
                }
            }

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
            if (!monitor) {
                throw new Error("Monitor not found.");
            }
            await EmployeeAuthService.assertMonitorRegionAllowed(socket, monitorID);
            const monitorData = [{ id: monitor.id, active: monitor.active }];
            const preloadData = await Monitor.preparePreloadData(monitorData);
            const json = EmployeeAuthService.sanitizeMonitorForActor(monitor.toJSON(preloadData), socket);
            callback({
                ok: true,
                monitor: json,
            });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    // ─── 获取心跳历史 ───────────────────────────────────────
    socket.on("getMonitorBeats", async (monitorID, period, callback) => {
        try {
            checkLogin(socket);
            await EmployeeAuthService.assertMonitorRegionAllowed(socket, monitorID);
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
            EmployeeAuthService.assertCanWrite(socket);
            const region = await EmployeeAuthService.assertMonitorRegionAllowed(socket, monitorID);
            await startMonitor(socket.userID, monitorID);
            await server.sendUpdateMonitorIntoList(socket, monitorID);
            await EmployeeAuditService.record({
                actor: socket,
                action: "monitor.resume",
                targetType: "monitor",
                targetId: monitorID,
                region: region || null,
                summary: `Resumed monitor #${monitorID}`,
            });
            callback({ ok: true, msg: "successResumed", msgi18n: true });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    // ─── 暂停 Monitor ───────────────────────────────────────
    socket.on("pauseMonitor", async (monitorID, callback) => {
        try {
            checkLogin(socket);
            EmployeeAuthService.assertCanWrite(socket);
            const region = await EmployeeAuthService.assertMonitorRegionAllowed(socket, monitorID);
            await pauseMonitor(socket.userID, monitorID);
            await server.sendUpdateMonitorIntoList(socket, monitorID);
            await EmployeeAuditService.record({
                actor: socket,
                action: "monitor.pause",
                targetType: "monitor",
                targetId: monitorID,
                region: region || null,
                summary: `Paused monitor #${monitorID}`,
            });
            callback({ ok: true, msg: "successPaused", msgi18n: true });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    // ─── 删除 Monitor ───────────────────────────────────────
    // [TASK 3 — Domain Isolation] 已降级为薄控制器。
    // 所有跨域业务（拓扑净化/状态页清理/资产解绑/事务/广播）
    // 均由 LifecycleOrchestrator.deleteMonitorOrchestrated() 统一处理。
    // socket handler 职责仅剩：鉴权 + 调用 Orchestrator + 广播结果。
    socket.on("deleteMonitor", async (monitorID, deleteChildren, callback) => {
        try {
            // 向后兼容：如果 deleteChildren 被省略，第二个参数就是 callback
            if (typeof deleteChildren === "function") {
                callback = deleteChildren;
                deleteChildren = false;
            }

            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);
            const existingMonitor = await R.findOne("monitor", " id = ? ", [monitorID]);
            const startTime = Date.now();

            // ── 委托给生命周期编排器执行完整删除管线 ─────────────────────
            const result = await LifecycleOrchestrator.deleteMonitorOrchestrated(
                monitorID,
                socket.userID,
                {
                    deleteChildren,
                    io,
                    socket,
                }
            );

            await EmployeeAuditService.record({
                actor: socket,
                action: "monitor.delete",
                targetType: "monitor",
                targetId: monitorID,
                summary: `Deleted monitor ${existingMonitor?.name || monitorID}`,
                before: existingMonitor ? { id: existingMonitor.id, name: existingMonitor.name, type: existingMonitor.type } : null,
            });

            const elapsed = Date.now() - startTime;
            log.info("DB", `Delete Monitor orchestrated in: ${elapsed} ms`);

            // ── 广播前端列表更新 ────────────────────────────────────────
            // 级联删除的子节点也需要从列表中移除
            if (result.deletedChildren && result.deletedChildren.length > 0) {
                for (const childId of result.deletedChildren) {
                    await server.sendDeleteMonitorFromList(socket, childId);
                }
            }

            callback({ ok: true, msg: "successDeleted", msgi18n: true });
            await server.sendDeleteMonitorFromList(socket, monitorID);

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
    // ─── 同步总状态页 X NET 与区域标签（不再为每个区域建独立状态页）───────
    socket.on("syncGroupStatusPages", async (callback) => {
        try {
            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);
            const groups = await R.find("monitor", " type = 'group' AND user_id = ? ", [socket.userID]);
            for (const bean of groups) {
                await StatusPageService.ensureGroupStatusPageAndTag(bean);
            }
            const syncRes = await StatusPageService.ensureDefaultStatusPageAndSyncDeployed();
            if (syncRes.created) {
                await StatusPage.sendStatusPageList(io, socket);
            }
            callback({ ok: true, created: syncRes.created ? 1 : 0 });
        } catch (e) {
            log.error("monitor", `syncGroupStatusPages error: ${e.message}`);
            callback({ ok: false, msg: e.message });
        }
    });
}

module.exports = { monitorSocketHandler };
