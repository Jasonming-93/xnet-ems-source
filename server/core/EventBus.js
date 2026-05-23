/**
 * EventBus.js
 * ============================================================
 * X-NET EMS — 领域事件总线 (Domain Event Bus)
 *
 * 职责：
 *   - 提供领域间解耦通信的发布/订阅机制
 *   - 替代服务层之间的直接 require 横向调用
 *   - 支持基于 Redis Pub/Sub 的「分布式事件传输层」(Distributed Transport Layer)
 *   - 支持在 Redis 宕机或未配置时，自动降级为「单机进程本地模式」(Local Fallback)
 *   - 保证任何 listener 异常都不影响主业务逻辑
 *   - 支持 traceId / sequence 用于审计追踪
 *
 * [重构] Redis 传输层委托给 eventbus/RedisTransport.js
 *         Metrics 采集委托给 eventbus/EventMetricsInterceptor.js
 *         所有执行顺序、epoch/sequence 生成逻辑、对外 API 保持完全不变。
 */

const EventEmitter = require("events");
const { log } = require("../../src/util");
const RedisTransport = require("./eventbus/RedisTransport");
const EventMetricsInterceptor = require("./eventbus/EventMetricsInterceptor");
const EventContract = require("./eventbus/EventContract");
const EventIdentityResolver = require("./eventbus/EventIdentityResolver");

class XNetEventBus extends EventEmitter {
    constructor() {
        super();
        this.setMaxListeners(30);
    }

    /**
     * 初始化 Redis 传输层。
     * 当 RedisManager 启动成功后，由 Boot 过程调用。
     */
    initRedisTransport() {
        RedisTransport.initRedisTransport((event, payload) => this._emitLocal(event, payload));
    }

    /**
     * 处理从 Redis 接收到的跨节点广播事件
     * @private
     */
    _handleRedisMessage(message) {
        RedisTransport._handleRedisMessage(message, (event, payload) => this._emitLocal(event, payload));
    }

    /**
     * 本地单机触发 listeners
     * @private
     */
    _emitLocal(event, enrichedPayload) {
        const startTime = Date.now();
        try {
            // [Phase 7] 自动将带有领域版本戳的事件存入滑动对账窗口
            if (enrichedPayload && enrichedPayload._domain && enrichedPayload._seq) {
                try {
                    const DomainSequenceBuffer = require("./DomainSequenceBuffer");
                    DomainSequenceBuffer.append(enrichedPayload._domain, event, enrichedPayload, enrichedPayload._seq);
                } catch (bufErr) {
                    log.error("EventBus", `Failed to append event to DomainSequenceBuffer: ${bufErr.message}`);
                }
            }

            super.emit(event, enrichedPayload);
        } catch (e) {
            log.error("EventBus", `[emitLocal] Uncaught error in listener for event '${event}': ${e.message}`);
        } finally {
            const duration = (Date.now() - startTime) / 1000;
            EventMetricsInterceptor.observeEmitLatency(event, duration);
        }
    }

    /**
     * 跨实例发布事件（如果 Redis 激活则发布到 Redis，同时触发本地）
     * @private
     */
    _publishDistributed(event, enrichedPayload) {
        RedisTransport.publishDistributed(event, enrichedPayload);
    }

    /**
     * 安全发布事件。
     * 自动注入 traceId 和 seq，无论 listeners 是否抛出异常都不会中断调用方。
     *
     * @param {string} event   - 事件名称，例如 "monitor.deleted"
     * @param {object} payload - 事件负载
     * @param {string} [traceId] - 可选外部 traceId
     * @returns {boolean}
     */
    emitSafe(event, payload = {}, traceId = null) {
        const enriched = EventContract.wrap(event, payload, traceId);

        log.debug("EventBus", `[emit] event='${event}' seq=${enriched._seq} traceId=${enriched._traceId}`);

        // 1. 立即触发本地实例的监听器
        this._emitLocal(event, enriched);

        // 2. 广播至 Redis 传输层，以便其他节点协同处理
        this._publishDistributed(event, enriched);

        return true;
    }

    /**
     * 异步发布事件 (Truly Asynchronous Emission)
     * 将 listener 的执行推迟到 event loop 的下一帧 (setImmediate)，
     * 确保不会阻塞当前的同步代码或数据库事务。
     *
     * @param {string} event   - 事件名称
     * @param {object} payload - 有效负载
     * @param {string} [traceId] - traceId
     * @returns {boolean}
     */
    emitAsync(event, payload = {}, traceId = null) {
        const enriched = EventContract.wrap(event, payload, traceId);

        log.debug("EventBus", `[emitAsync] event='${event}' seq=${enriched._seq} traceId=${enriched._traceId}`);

        // 1. 推迟本地执行以防事务阻塞
        setImmediate(() => {
            this._emitLocal(event, enriched);
        });

        // 2. 广播至 Redis 传输层
        this._publishDistributed(event, enriched);

        return true;
    }

    /**
     * 安全注册持久监听器。
     * listener 内部的异常将被捕获并记录，不会影响主流程。
     *
     * @param {string}   event    - 事件名称
     * @param {Function} listener - 事件处理函数 (async 或 sync)
     * @param {string}   [label]  - 用于日志标识的 listener 标签
     */
    onSafe(event, listener, label = "unknown") {
        const wrapped = EventMetricsInterceptor.wrapListener(event, label, listener, "on");
        this.on(event, wrapped);
        return wrapped;
    }

    /**
     * 安全注册一次性监听器。
     *
     * @param {string}   event    - 事件名称
     * @param {Function} listener - 一次性事件处理函数
     * @param {string}   [label]  - 用于日志标识的 listener 标签
     */
    onceSafe(event, listener, label = "unknown") {
        const wrapped = EventMetricsInterceptor.wrapListener(event, label, listener, "once");
        this.once(event, wrapped);
        return wrapped;
    }

    /**
     * 返回当前全局事件本地序列号（用于调试）。
     * @returns {number}
     */
    get seq() {
        return EventIdentityResolver.currentSeq;
    }
}

const EventBus = new XNetEventBus();
module.exports = EventBus;
