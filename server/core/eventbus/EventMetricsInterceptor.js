/**
 * EventMetricsInterceptor.js
 * ============================================================
 * X-NET EMS — EventBus Metrics 监控与慢函数拦截逻辑提取
 *
 * 分离自 EventBus.js，保留完全相同的行为：
 *   - listener 持续时间采集（listenerDurationSeconds）
 *   - 本地 emit 延迟采集（eventLatencySeconds）
 *   - 失败率计数（eventFailureRate）
 *   - 慢 listener 警告阈值（>200ms）
 *
 * 不引入任何新机制，仅做纯粹的代码搬迁。
 */
const { log } = require("../../../src/util");

const SLOW_LISTENER_THRESHOLD_MS = 200;

class EventMetricsInterceptor {
    /**
     * 包装 listener，注入 metrics 采集与慢函数警告。
     * 行为与原 EventBus.onSafe / onceSafe 内联实现完全一致。
     *
     * @param {string}   event    - 事件名称
     * @param {string}   label    - listener 标签（用于 metrics 维度）
     * @param {Function} listener - 原始 listener（async 或 sync）
     * @param {string}   callSite - 调用来源日志标识（'on' | 'once'）
     * @returns {Function} 包装后的 listener
     */
    static wrapListener(event, label, listener, callSite = "on") {
        return async (payload) => {
            const startTime = Date.now();
            try {
                log.debug("EventBus", `[${callSite}] Handling event='${event}' listener='${label}' traceId=${payload?._traceId}`);
                await listener(payload);
                const duration = (Date.now() - startTime) / 1000;
                EventMetricsInterceptor._observeListener(event, label, duration);
                if (duration > SLOW_LISTENER_THRESHOLD_MS / 1000) {
                    log.warn("EventBus", `[Slow Event Listener] duration=${Math.round(duration * 1000)}ms event=${event} listener=${label} traceId=${payload?._traceId}`);
                }
            } catch (e) {
                const duration = (Date.now() - startTime) / 1000;
                log.error("EventBus", `[${callSite}] Error in listener '${label}' for event '${event}': ${e.message}`);
                EventMetricsInterceptor._observeListener(event, label, duration);
                EventMetricsInterceptor._incFailure(event, label, e.message);
            }
        };
    }

    /**
     * 记录本地 emit 的端到端延迟。
     * 行为与原 _emitLocal finally 块完全一致。
     *
     * @param {string} event    - 事件名称
     * @param {number} duration - 秒（浮点）
     */
    static observeEmitLatency(event, duration) {
        try {
            const XNetMetrics = require("../XNetMetrics");
            if (XNetMetrics.eventLatencySeconds) {
                XNetMetrics.eventLatencySeconds.observe({ event_name: event }, duration);
            }
        } catch (_) {
            // ignore — metrics 模块可能未初始化
        }
    }

    // ─── 私有辅助 ────────────────────────────────────────────────

    static _observeListener(event, label, duration) {
        try {
            const XNetMetrics = require("../XNetMetrics");
            if (XNetMetrics.listenerDurationSeconds) {
                XNetMetrics.listenerDurationSeconds.observe({ event_name: event, listener_name: label }, duration);
            }
        } catch (_) {}
    }

    static _incFailure(event, label, errorMessage) {
        try {
            const XNetMetrics = require("../XNetMetrics");
            if (XNetMetrics.eventFailureRate) {
                XNetMetrics.eventFailureRate.inc({ event_name: event, listener_name: label, error_message: errorMessage });
            }
        } catch (_) {}
    }
}

module.exports = EventMetricsInterceptor;
