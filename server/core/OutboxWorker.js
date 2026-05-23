const { log } = require("../../src/util");
const EventBus = require("./EventBus");

let _intervalId = null;
let _cleanupIntervalId = null;
let _isFlushing = false;

class OutboxWorker {
    // ─── 静态指标度量（供 DomainHealthMonitor 采集） ───────────────────
    static replayFailures = 0;
    static processedCount = 0;
    static totalLagMs = 0;
    static lagCount = 0;

    /**
     * Start the OutboxWorker
     */
    static async start() {
        if (_intervalId) {
            log.warn("OutboxWorker", "OutboxWorker is already running.");
            return;
        }

        log.info("OutboxWorker", "Starting OutboxWorker...");

        // Reset instrumentation counters on start
        OutboxWorker.replayFailures = 0;
        OutboxWorker.processedCount = 0;
        OutboxWorker.totalLagMs = 0;
        OutboxWorker.lagCount = 0;
        
        // 1. 启动时必须执行 replayUnprocessed()
        try {
            await OutboxWorker.replayUnprocessed();
        } catch (e) {
            log.error("OutboxWorker", `Error during replayUnprocessed: ${e.message}`);
        }

        // 2. 启动时执行 initial cleanup 并设置 6 小时周期自动清理
        try {
            await OutboxWorker.cleanProcessedEvents();
        } catch (e) {
            log.error("OutboxWorker", `Error during initial cleanProcessedEvents: ${e.message}`);
        }

        _cleanupIntervalId = setInterval(async () => {
            try {
                await OutboxWorker.cleanProcessedEvents();
            } catch (e) {
                log.error("OutboxWorker", `Error during background cleanProcessedEvents: ${e.message}`);
            }
        }, 6 * 60 * 60 * 1000);

        // 3. 定时执行 flush
        _intervalId = setInterval(async () => {
            try {
                await OutboxWorker.flushBatch();
            } catch (e) {
                log.error("OutboxWorker", `Error during background flushBatch: ${e.message}`);
            }
        }, 1000);

        log.info("OutboxWorker", "OutboxWorker started successfully.");
    }

    /**
     * Stop the OutboxWorker
     */
    static stop() {
        if (_intervalId) {
            clearInterval(_intervalId);
            _intervalId = null;
        }
        if (_cleanupIntervalId) {
            clearInterval(_cleanupIntervalId);
            _cleanupIntervalId = null;
        }
        log.info("OutboxWorker", "OutboxWorker stopped.");
    }

    /**
     * Replay all unprocessed events in outbox table
     */
    static async replayUnprocessed() {
        log.info("OutboxWorker", "Replaying unprocessed outbox events...");
        await OutboxWorker.flushBatch({ isReplay: true });
    }

    /**
     * Flush a batch of unprocessed events
     * @param {object} [options]
     * @param {boolean} [options.isReplay=false] - 是否是启动回放流程
     */
    static async flushBatch(options = {}) {
        if (_isFlushing) {
            return;
        }
        _isFlushing = true;

        const isReplay = !!options.isReplay;
        const OutboxRepository = require("../repositories/OutboxRepository");

        try {
            // 原子拉取未处理的事件，并标记为 processed = 1，完美防止多实例并发冲突
            const events = await OutboxRepository.fetchAndLockBatch(100);
            if (events.length === 0) {
                return;
            }

            // 按 event_name 分组
            const groups = {};
            for (const ev of events) {
                if (!groups[ev.event_name]) {
                    groups[ev.event_name] = [];
                }
                groups[ev.event_name].push(ev);
            }

            // 对每一组事件进行保序分发
            for (const [eventName, groupEvents] of Object.entries(groups)) {
                // 确保在组内也是 id ASC
                groupEvents.sort((a, b) => a.id - b.id);

                for (const ev of groupEvents) {
                    let payload = {};
                    try {
                        payload = JSON.parse(ev.payload);
                    } catch (parseErr) {
                        OutboxWorker.replayFailures++;
                        log.error("OutboxWorker", `Failed to parse payload for event id=${ev.id}: ${parseErr.message}`);
                        continue;
                    }

                    // 如果是 Replay 事件，则带上 replay=true 元数据标识，确保接收端可做额外防护
                    if (isReplay) {
                        payload._replay = true;
                        payload.replay = true;
                    }

                    // 采集事件延迟 (event lag ms)
                    if (ev.created_at) {
                        const createdTime = new Date(ev.created_at).getTime();
                        if (!isNaN(createdTime)) {
                            const lag = Date.now() - createdTime;
                            OutboxWorker.totalLagMs += lag;
                            OutboxWorker.lagCount++;
                            try {
                                const XNetMetrics = require("./XNetMetrics");
                                if (XNetMetrics.replayLagSeconds) {
                                    XNetMetrics.replayLagSeconds.observe(lag / 1000);
                                }
                            } catch (metricsErr) {
                                // ignore
                            }
                        }
                    }

                    // 调用 EventBus.emitAsync 发送事件
                    try {
                        EventBus.emitAsync(eventName, payload, ev.trace_id);
                        OutboxWorker.processedCount++;
                        log.debug("OutboxWorker", `Successfully flushed event '${eventName}' id=${ev.id} traceId=${ev.trace_id} isReplay=${isReplay}`);
                    } catch (emitErr) {
                        OutboxWorker.replayFailures++;
                        log.error("OutboxWorker", `Failed to emit event '${eventName}' id=${ev.id}: ${emitErr.message}`);
                    }
                }
            }
        } finally {
            _isFlushing = false;
        }
    }

    /**
     * Clean up processed outbox events that are older than 7 days
     * 使用 Batch + Limit 分片删除，每轮 sleep/yield，配合 compound 索引 idx_outbox_cleanup
     */
    static async cleanProcessedEvents() {
        try {
            let deletedCount = 0;
            const OutboxRepository = require("../repositories/OutboxRepository");

            while (true) {
                // 通过 Repository 分片删除已处理的旧事件
                const count = await OutboxRepository.cleanupOldProcessed(7, 500);
                if (count === 0) {
                    break;
                }

                deletedCount += count;

                // 配合 yield，释放 Node.js 主事件循环和 SQLite 锁
                await new Promise(resolve => setTimeout(resolve, 50));
            }

            if (deletedCount > 0) {
                log.info("OutboxWorker", `[cleanup] Successfully cleaned up ${deletedCount} processed outbox records older than 7 days.`);
            }
        } catch (e) {
            log.error("OutboxWorker", `[cleanup] Failed to clean processed outbox events: ${e.message}`);
        }
    }
}

module.exports = OutboxWorker;
