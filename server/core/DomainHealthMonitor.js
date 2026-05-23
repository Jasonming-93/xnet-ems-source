/**
 * DomainHealthMonitor.js
 * ============================================================
 * X-NET EMS — 领域健康监控（Domain Health Monitor）
 *
 * 职责：
 *   - 采集 EventBus / DomainSequence / RealtimeDedupGuard / OutboxPublisher 的实时指标
 *   - 提供 getSnapshot() 快照供管理接口或日志周期性输出
 *   - 监控：listener 数量 / event lag / replay rate / dropped seq / duplicate seq / websocket backlog
 */

const { log } = require("../../src/util");
const EventBus = require("./EventBus");

// 延迟加载，避免循环依赖
function getDomainSequence()     { return require("./DomainSequence"); }
function getRealtimeDedupGuard() { return require("../../src/realtime-state/RealtimeDedupGuard"); }
function getOutboxPublisher()    { return require("./OutboxPublisher"); }

// ─── 内部指标存储 ──────────────────────────────────────────────────
let _lastMetrics = null;
let _timer = null;

let _lastSnapshotTime = Date.now();
let _lastProcessedCount = 0;
let _processedPerMinute = 0;

class DomainHealthMonitor {

    /**
     * 启动定时采集（每 intervalMs 毫秒记录一次）
     * @param {object} [options]
     * @param {number} [options.intervalMs=60000]
     */
    static start({ intervalMs = 60000 } = {}) {
        if (_timer) {
            log.warn("DomainHealthMonitor", "Already started. Skipping.");
            return;
        }

        _lastSnapshotTime = Date.now();
        _lastProcessedCount = 0;
        try {
            _lastProcessedCount = require("./OutboxWorker").processedCount || 0;
        } catch (e) {
            // OutboxWorker not required yet
        }
        _processedPerMinute = 0;

        _timer = setInterval(() => {
            const now = Date.now();
            let OutboxWorker;
            try {
                OutboxWorker = require("./OutboxWorker");
            } catch (e) {
                // handle error
            }

            if (OutboxWorker) {
                const elapsedMinutes = (now - _lastSnapshotTime) / 60000;
                if (elapsedMinutes > 0) {
                    _processedPerMinute = (OutboxWorker.processedCount - _lastProcessedCount) / elapsedMinutes;
                }
                _lastProcessedCount = OutboxWorker.processedCount;
            }
            _lastSnapshotTime = now;

            const metrics = DomainHealthMonitor.getMetrics();
            log.info("DomainHealthMonitor", `[health] ${JSON.stringify(metrics)}`);

            // Pushing metrics to Prometheus Client
            try {
                const XNetMetrics = require("./XNetMetrics");
                if (XNetMetrics.outboxQueueDepth) {
                    XNetMetrics.outboxQueueDepth.set(metrics.snapshot.outboxBacklog);
                }

                const UptimeKumaServer = require("../uptime-kuma-server").UptimeKumaServer;
                const io = UptimeKumaServer.getInstance().io;
                if (io && io.sockets && io.sockets.adapter && io.sockets.adapter.rooms && XNetMetrics.websocketRoomCounts) {
                    XNetMetrics.websocketRoomCounts.reset();
                    const rooms = io.sockets.adapter.rooms;
                    for (const [roomId, socketIds] of rooms.entries()) {
                        if (!io.sockets.sockets.has(roomId)) {
                            XNetMetrics.websocketRoomCounts.set({ room_id: roomId }, socketIds.size);
                        }
                    }
                }
            } catch (metricsErr) {
                log.error("DomainHealthMonitor", `Failed to push metrics to prom-client: ${metricsErr.message}`);
            }
        }, intervalMs);

        // 允许进程退出时自动清理
        if (_timer.unref) _timer.unref();

        log.info("DomainHealthMonitor", `Started with intervalMs=${intervalMs}`);
    }

    /**
     * 停止定时采集
     */
    static stop() {
        if (_timer) {
            clearInterval(_timer);
            _timer = null;
            log.info("DomainHealthMonitor", "Stopped.");
        }
    }

    /**
     * 获取生产级健康快照对象 (P2 Requirement)
     * @returns {object}
     */
    static getSnapshot() {
        const RealtimeDedupGuard = getRealtimeDedupGuard();
        const OutboxWorker = require("./OutboxWorker");

        // 1. Listeners and their count
        const eventNames = EventBus.eventNames();
        const listeners = {};
        for (const name of eventNames) {
            listeners[String(name)] = EventBus.listenerCount(name);
        }

        // 2. Outbox backlog
        const outboxStatus = getOutboxPublisher().status();
        const outboxBacklog = outboxStatus.totalPending;

        // 3. Duplicate rejects count from RealtimeDedupGuard stats
        const dedupStats = RealtimeDedupGuard.stats();
        let duplicateRejects = 0;
        if (dedupStats && dedupStats.duplicate) {
            for (const count of Object.values(dedupStats.duplicate)) {
                duplicateRejects += count || 0;
            }
        }
        if (dedupStats && dedupStats.replay) {
            for (const count of Object.values(dedupStats.replay)) {
                duplicateRejects += count || 0;
            }
        }

        // 4. Average event lag ms
        const avgEventLagMs = OutboxWorker.lagCount > 0 ? (OutboxWorker.totalLagMs / OutboxWorker.lagCount) : 0;

        return {
            listeners,
            outboxBacklog,
            replayFailures: OutboxWorker.replayFailures || 0,
            processedPerMinute: parseFloat(_processedPerMinute.toFixed(2)),
            duplicateRejects,
            avgEventLagMs: parseFloat(avgEventLagMs.toFixed(2))
        };
    }

    /**
     * 获取当前健康指标快照 (旧兼容方法)
     * @returns {object}
     */
    static getMetrics() {
        const DomainSequence     = getDomainSequence();
        const RealtimeDedupGuard = getRealtimeDedupGuard();
        const OutboxPublisher    = getOutboxPublisher();

        const eventNames     = EventBus.eventNames();
        const listenerCount  = {};
        for (const name of eventNames) {
            listenerCount[String(name)] = EventBus.listenerCount(name);
        }

        const metrics = {
            timestamp:       new Date().toISOString(),
            eventBusSeq:     EventBus.seq,
            listenerCount,
            eventBusEventNames: eventNames.map(String),
            domainSequences: DomainSequence.snapshot(),
            dedupStats:      RealtimeDedupGuard.stats(),
            outboxStatus:    OutboxPublisher.status(),
            snapshot:        DomainHealthMonitor.getSnapshot(),
            // 计算风险指标
            risks: DomainHealthMonitor._computeRisks(listenerCount, OutboxPublisher.status()),
        };

        _lastMetrics = metrics;
        return metrics;
    }

    /**
     * 返回上次采集的指标（不触发新采集）
     * @returns {object|null}
     */
    static lastMetrics() {
        return _lastMetrics;
    }

    /**
     * 内部：根据当前指标计算风险标记
     * @private
     */
    static _computeRisks(listenerCount, outboxStatus) {
        const risks = [];

        // 风险 1：listener 泄漏（单个事件 > 5 个 listener）
        for (const [event, count] of Object.entries(listenerCount)) {
            if (count > 5) {
                risks.push({ level: "WARN", code: "LISTENER_LEAK", detail: `event='${event}' has ${count} listeners` });
            }
        }

        // 风险 2：Outbox 积压（超过 10 个未 flush 的事件）
        if (outboxStatus.totalPending > 10) {
            risks.push({ level: "ERROR", code: "OUTBOX_BACKLOG", detail: `${outboxStatus.totalPending} events pending in outbox` });
        }

        return risks;
    }
}

module.exports = DomainHealthMonitor;
