/**
 * XNetMetrics.js
 * ============================================================
 * X-NET EMS — 生产级 Prometheus 可观测性指标管理器 (Production Metrics Manager)
 *
 * 职责：
 *   - 使用 prom-client 统一注册并暴露 EMS 实时关键性能指标 (KPI)
 *   - 涵盖队列深度、处理时延、分布式监听耗时、事件失败率、Socket 房间连接数
 *   - 设计为线程与进程安全，完全防并发竞争
 */

const PrometheusClient = require("prom-client");
const { log } = require("../../src/util");

let _initialized = false;

// ─── Metrics Definitions ─────────────────────────────────────
let outboxQueueDepth = null;
let replayLagSeconds = null;
let eventLatencySeconds = null;
let websocketRoomCounts = null;
let listenerDurationSeconds = null;
let eventFailureRate = null;

class XNetMetrics {

    static get outboxQueueDepth() { return outboxQueueDepth; }
    static get replayLagSeconds() { return replayLagSeconds; }
    static get eventLatencySeconds() { return eventLatencySeconds; }
    static get websocketRoomCounts() { return websocketRoomCounts; }
    static get listenerDurationSeconds() { return listenerDurationSeconds; }
    static get eventFailureRate() { return eventFailureRate; }

    /**
     * 初始化可观测性指标 (在 Prometheus.init() 中联合调用)
     */
    static init() {
        if (_initialized) return;

        try {
            log.info("metrics", "Initializing custom XNet EMS Prometheus metrics...");

            outboxQueueDepth = new PrometheusClient.Gauge({
                name: "xnet_outbox_queue_depth",
                help: "Current backlog in the event_outbox table",
            });

            replayLagSeconds = new PrometheusClient.Histogram({
                name: "xnet_replay_lag_seconds",
                help: "Latency between outbox record creation and worker processing",
                buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10], // seconds
            });

            eventLatencySeconds = new PrometheusClient.Histogram({
                name: "xnet_event_latency_seconds",
                help: "Total latency per domain event emission",
                labelNames: ["event_name"],
                buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5], // seconds
            });

            websocketRoomCounts = new PrometheusClient.Gauge({
                name: "xnet_websocket_room_counts",
                help: "Number of active websocket connections grouped by room (userId)",
                labelNames: ["room_id"],
            });

            listenerDurationSeconds = new PrometheusClient.Histogram({
                name: "xnet_listener_duration_seconds",
                help: "Execution latency per EventBus listener name",
                labelNames: ["event_name", "listener_name"],
                buckets: [0.005, 0.01, 0.05, 0.1, 0.2, 0.5, 1, 2.5], // seconds
            });

            eventFailureRate = new PrometheusClient.Counter({
                name: "xnet_event_failure_rate",
                help: "Number of failures inside event listeners",
                labelNames: ["event_name", "listener_name", "error_message"],
            });

            _initialized = true;
            log.info("metrics", "XNet EMS Prometheus metrics initialized successfully.");
        } catch (e) {
            log.error("metrics", `Failed to register custom Prometheus metrics: ${e.message}`);
        }
    }
}

module.exports = XNetMetrics;
