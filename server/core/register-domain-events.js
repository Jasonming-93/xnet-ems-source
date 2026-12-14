/**
 * register-domain-events.js
 * ============================================================
 * X-NET EMS — 领域事件注册中心 (Domain Event Registry)
 *
 * 职责：
 *   - 系统启动时统一注册所有 EventBus 监听器
 *   - 禁止事件监听散落在各 Service / Handler 文件中
 *   - 支持 register() / unregister() / healthCheck() 生命周期管理
 *   - 内置 listener 泄漏检测（单个事件 > 5 个 listener 则告警）
 *   - 支持热更新防重复注册保护
 *
 * 事件规范 (标准: <domain>.<entity>.<past-tense-event>)：
 *   monitor.monitor.deleted  - Monitor 已被物理删除
 *   monitor.group.deleted    - Group Monitor 已删除（含级联子节点）
 *   inventory.asset.deleted  - 物理资产已被删除
 *   inventory.asset.bound    - 物理资产已绑定到 Monitor
 *   inventory.asset.unbound  - 物理资产已从 Monitor 解绑
 *   topology.edge.removed    - 拓扑连接关系已变更
 */

const EventBus = require("./EventBus");
const { DomainLogger, DOMAIN, ACTION } = require("./DomainLogger");

// ─── 热更新防重复注册保护与元数据追踪 ────────────────────────────────
let started = false;
let _registeredDeps = null;
let _startedAt = null;
let _listenerCountBefore = 0;
let _listenerCountAfter = 0;

// ─── 将已注册监听器的引用保存，用于 unregister ────────────────────
const _listeners = [];
const REGISTERED = new Set();

/**
 * 注册所有领域事件监听器。
 * 必须在数据库初始化完成后调用。
 *
 * @param {object} [deps] - 运行时依赖注入（io 实例、server 实例等）
 * @param {object} [deps.io]     - Socket.io server 实例
 * @param {object} [deps.server] - UptimeKumaServer 实例
 */
function registerDomainEvents(deps = {}) {
    const { io, server } = deps;

    // 辅助注册函数，确保 key = eventName:listenerName 唯一
    function registerListener(eventName, listener, listenerName) {
        const key = eventName + ":" + listenerName;
        if (REGISTERED.has(key)) {
            return;
        }
        REGISTERED.add(key);

        const wrapped = EventBus.onSafe(eventName, listener, listenerName);
        _listeners.push({ eventName, listenerName, listener: wrapped });
    }

    // ─── monitor.monitor.deleted ─────────────────────────────────────
    // 触发时机：LifecycleOrchestrator.deleteMonitorOrchestrated 完成后
    // 职责：日志确认 + GIS 地图缓存清理广播提示
    registerListener("monitor.monitor.deleted", async (payload) => {
        const { monitorId, userId, isGroup, monitorName, deletedChildren } = payload;

        DomainLogger.info(DOMAIN.MONITOR, ACTION.DELETE, monitorId,
            `[EVENT] monitor.monitor.deleted received. isGroup=${isGroup}, children=${(deletedChildren || []).length}`, payload);

        if (io && userId) {
            try {
                const emitPayload = { monitorId, isGroup };
                if (payload._replay) {
                    emitPayload._replay = true;
                    emitPayload.replay = true;
                }
                if (payload._traceId) emitPayload._traceId = payload._traceId;
                io.to(String(userId)).emit("topologyInvalidate", emitPayload);
            } catch (e) {
                DomainLogger.warn(DOMAIN.REALTIME, ACTION.BROADCAST, monitorId,
                    `topologyInvalidate broadcast error: ${e.message}`, payload);
            }
        }
    }, "monitor.monitor.deleted → topology-invalidate-broadcast");

    // ─── inventory.asset.deleted ──────────────────────────────────────
    // 触发时机：Asset 删除时 (无论是编排器删除还是旧 API 物理删除)
    // 职责：日志记录 + 如果是旧 API 删除，兼容处理关联的 Monitor 级联删除
    registerListener("inventory.asset.deleted", async (payload) => {
        const { assetId, userId, linkedMonitorId, fromOrchestrator } = payload;

        DomainLogger.info(DOMAIN.INVENTORY, ACTION.DELETE, `asset:${assetId}`,
            `[EVENT] inventory.asset.deleted received. linkedMonitorId=${linkedMonitorId} fromOrchestrator=${fromOrchestrator}`, payload);

        // 如果不是由编排器直接发起的资产删除，且存在关联的 Monitor，则触发异步编排删除
        if (linkedMonitorId && fromOrchestrator === false) {
            const { R } = require("redbean-node");
            const LifecycleOrchestrator = require("./LifecycleOrchestrator");
            try {
                const monitorExists = await R.getCell("SELECT COUNT(*) FROM monitor WHERE id = ?", [linkedMonitorId]);
                if (monitorExists && Number(monitorExists) > 0) {
                    DomainLogger.warn(DOMAIN.INVENTORY, ACTION.DELETE, `asset:${assetId}`,
                        `[EVENT HANDLER] Triggering cascade delete for linked monitor=${linkedMonitorId} from old API path.`, payload);
                    await LifecycleOrchestrator.deleteMonitorOrchestrated(
                        linkedMonitorId,
                        Number(userId) || 0,
                        { deleteChildren: true, traceId: payload._traceId }
                    );
                }
            } catch (e) {
                DomainLogger.error(DOMAIN.ORCHESTRATOR, ACTION.DELETE, linkedMonitorId,
                    `[EVENT HANDLER] Failed to delete linked monitor asynchronously: ${e.message}`, payload);
            }
        }
    }, "inventory.asset.deleted → audit-and-cascade-monitor-cleanup");

    // ─── inventory.asset.bound ────────────────────────────────────────
    registerListener("inventory.asset.bound", async (payload) => {
        const { assetId, monitorId, userId } = payload;

        DomainLogger.info(DOMAIN.INVENTORY, ACTION.BIND, `asset:${assetId}`,
            `[EVENT] inventory.asset.bound received. monitorId=${monitorId}`, payload);
    }, "inventory.asset.bound → audit-log");

    // ─── inventory.asset.unbound ──────────────────────────────────────
    registerListener("inventory.asset.unbound", async (payload) => {
        const { assetId, userId } = payload;

        DomainLogger.info(DOMAIN.INVENTORY, ACTION.UNBIND, `asset:${assetId}`,
            `[EVENT] inventory.asset.unbound received`, payload);
    }, "inventory.asset.unbound → audit-log");

    // ─── topology.edge.removed ────────────────────────────────────────
    registerListener("topology.edge.removed", async (payload) => {
        const { monitorId, affectedDownstreams } = payload;

        DomainLogger.info(DOMAIN.TOPOLOGY, ACTION.SEVER, monitorId,
            `[EVENT] topology.edge.removed received. affected=${(affectedDownstreams || []).length}`, payload);

        if (io && payload.userId && affectedDownstreams && affectedDownstreams.length > 0) {
            try {
                for (const downId of affectedDownstreams) {
                    const emitPayload = { monitorID: String(downId), cablePath: [] };
                    if (payload._replay) {
                        emitPayload._replay = true;
                        emitPayload.replay = true;
                    }
                    if (payload._traceId) emitPayload._traceId = payload._traceId;
                    io.to(payload.userId).emit("monitorPathDelta", emitPayload);
                }
            } catch (e) {
                DomainLogger.warn(DOMAIN.REALTIME, ACTION.BROADCAST, monitorId,
                    `monitorPathDelta broadcast error: ${e.message}`, payload);
            }
        }
    }, "topology.edge.removed → map-path-invalidate");

    // ─── monitor.group.deleted ────────────────────────────────────────
    registerListener("monitor.group.deleted", async (payload) => {
        const { monitorId, monitorName, deletedChildren } = payload;

        DomainLogger.info(DOMAIN.STATUS_PAGE, ACTION.DELETE, monitorId,
            `[EVENT] monitor.group.deleted received. name='${monitorName}', children=${(deletedChildren || []).length}`, payload);
    }, "monitor.group.deleted → status-page-audit");


    const { log } = require("../../src/util");
    log.info("orchestrator", `[registerDomainEvents] Registered ${_listeners.length} event listener(s).`);
}

/**
 * 注册所有领域事件监听器（防重复注册保护）
 * @param {object} [deps] - 运行时依赖注入
 * @param {object} [deps.io]
 * @param {object} [deps.server]
 */
function register(deps = {}) {
    if (started) {
        const { log } = require("../../src/util");
        log.warn("orchestrator", "[registerDomainEvents] Already registered. Skipping to prevent listener leak.");
        return;
    }

    _listenerCountBefore = 0;
    for (const name of EventBus.eventNames()) {
        _listenerCountBefore += EventBus.listenerCount(name);
    }

    _startedAt = new Date().toISOString();

    registerDomainEvents(deps);

    started = true;
    _registeredDeps = deps;

    _listenerCountAfter = 0;
    for (const name of EventBus.eventNames()) {
        _listenerCountAfter += EventBus.listenerCount(name);
    }
}

/**
 * 获取注册的元数据和健康状况信息
 * @returns {object}
 */
function getRegistrationInfo() {
    return {
        registered: started,
        startedAt: _startedAt,
        listenerCountBefore: _listenerCountBefore,
        listenerCountAfter: _listenerCountAfter,
    };
}

/**
 * 注销所有领域事件监听器（用于热更新 / 测试清理）
 * 采用精确 removeListener 机制，防止误伤外部监听器
 */
function unregister() {
    const { log } = require("../../src/util");

    for (const { eventName, listener } of _listeners) {
        EventBus.removeListener(eventName, listener);
    }

    started = false;
    _registeredDeps = null;
    _startedAt = null;
    _listenerCountBefore = 0;
    _listenerCountAfter = 0;
    _listeners.length = 0;
    REGISTERED.clear();

    log.info("orchestrator", "[registerDomainEvents] All listeners unregistered.");
}

/**
 * 健康检查：返回当前注册状态和 listener 数量
 * @returns {object}
 */
function healthCheck() {
    const events = [
        "monitor.monitor.deleted",
        "inventory.asset.deleted",
        "inventory.asset.bound",
        "inventory.asset.unbound",
        "topology.edge.removed",
        "monitor.group.deleted",
    ];

    const listenerCounts = {};
    const warnings = [];

    for (const event of events) {
        const count = EventBus.listenerCount(event);
        listenerCounts[event] = count;
        if (count === 0) {
            warnings.push(`WARN: event '${event}' has no listeners (registry not called?)`);
        } else if (count > 5) {
            warnings.push(`WARN: event '${event}' has ${count} listeners — possible leak!`);
        }
    }

    return {
        registered: _registered,
        listenerCounts,
        warnings,
        healthy: warnings.length === 0,
    };
}

module.exports = { register, unregister, healthCheck, registerDomainEvents, getRegistrationInfo };
