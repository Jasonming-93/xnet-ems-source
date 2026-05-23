/**
 * TelemetryReporter.js
 * ============================================================
 * X-NET EMS — [B0-4] Listener Leak Telemetry（后端运行时遥测）
 *
 * 职责：
 *   - 每 60s 收集并输出一次运行时健康指标
 *   - 超阈值时发出 WARNING 日志
 *   - DEV 模式下可通过 status() 查询当前快照
 *
 * 指标：
 *   后端：
 *     - EventBus listenerCount（各 event 订阅数）
 *     - Outbox queue depth
 *     - process.memoryUsage()
 *     - process.uptime()
 *
 * 阈值：
 *   - EventBus 单事件 listener > 200 → WARN
 *   - Outbox queue depth > 500       → WARN
 *   - RSS 内存 > 1.5 GB              → WARN
 *   - heapUsed 增长率异常（>50 MB/分钟）→ WARN
 *
 * @module TelemetryReporter
 * @version B0-4 — Distributed Hardening Preflight
 */

"use strict";

const { log } = require("../../src/util");

// ─── 阈值常量 ─────────────────────────────────────────────────────────
const THRESHOLD_LISTENER_COUNT  = 200;   // 单事件最大 listener 数
const THRESHOLD_OUTBOX_DEPTH    = 500;   // Outbox 队列深度上限
const THRESHOLD_RSS_MB          = 1536;  // RSS 上限 (1.5 GB)
const THRESHOLD_HEAP_GROWTH_MB  = 50;    // 每分钟 heapUsed 增长上限 (MB)
const REPORT_INTERVAL_MS        = 60_000;// 60 秒采集周期

let _intervalId = null;
let _lastHeapMB = null;
let _lastSampleTs = null;

// ─── 最近快照（供 DEV debug 查询）─────────────────────────────────
let _lastSnapshot = null;

class TelemetryReporter {

    /**
     * 启动定时遥测采集（60s 一次）
     */
    static start() {
        if (_intervalId) {
            log.warn("TelemetryReporter", "[B0-4] Already running — start() is idempotent");
            return;
        }

        log.info("TelemetryReporter", "[B0-4] Starting Listener Leak Telemetry (interval=60s)");
        _intervalId = setInterval(() => {
            try {
                TelemetryReporter.collect();
            } catch (e) {
                log.error("TelemetryReporter", `[B0-4] Collection error: ${e.message}`);
            }
        }, REPORT_INTERVAL_MS);

        // 首次立即采集（进程启动时获得基线）
        try {
            TelemetryReporter.collect();
        } catch (e) {
            log.error("TelemetryReporter", `[B0-4] Initial collection error: ${e.message}`);
        }
    }

    /**
     * 停止遥测采集
     */
    static stop() {
        if (_intervalId) {
            clearInterval(_intervalId);
            _intervalId = null;
            log.info("TelemetryReporter", "[B0-4] Telemetry stopped");
        }
    }

    /**
     * 立即执行一次采集并输出
     * @returns {object} 快照
     */
    static collect() {
        const now = Date.now();
        const mem = process.memoryUsage();
        const heapMB   = Math.round(mem.heapUsed / 1024 / 1024);
        const rssMB    = Math.round(mem.rss / 1024 / 1024);
        const extMB    = Math.round(mem.external / 1024 / 1024);
        const uptimeSec = Math.round(process.uptime());

        // Heap 增长率
        let heapGrowthMBPerMin = null;
        if (_lastHeapMB !== null && _lastSampleTs !== null) {
            const deltaMs = now - _lastSampleTs;
            const deltaHeap = heapMB - _lastHeapMB;
            heapGrowthMBPerMin = Math.round(deltaHeap / (deltaMs / 60000));
        }
        _lastHeapMB  = heapMB;
        _lastSampleTs = now;

        // EventBus listener 统计
        const eventBusListenerCounts = {};
        let maxListenerCount = 0;
        try {
            const EventBus = require("../core/EventBus");
            const eventNames = EventBus.eventNames();
            for (const evt of eventNames) {
                const cnt = EventBus.listenerCount(evt);
                eventBusListenerCounts[evt] = cnt;
                if (cnt > maxListenerCount) maxListenerCount = cnt;
            }
        } catch (e) {
            log.error("TelemetryReporter", `[B0-4] EventBus stats error: ${e.message}`);
        }

        // Outbox queue depth
        let outboxDepth = 0;
        let outboxPending = 0;
        try {
            const OutboxPublisher = require("../core/OutboxPublisher");
            const st = OutboxPublisher.status();
            outboxDepth   = st.queueDepth  || 0;
            outboxPending = st.totalPending || 0;
        } catch (e) {
            log.error("TelemetryReporter", `[B0-4] Outbox stats error: ${e.message}`);
        }

        const snapshot = {
            ts:                  new Date(now).toISOString(),
            uptimeSec,
            memory: {
                heapMB,
                rssMB,
                extMB,
                heapGrowthMBPerMin,
            },
            eventBus: {
                listenerCounts:  eventBusListenerCounts,
                maxListenerCount,
                totalEventTypes: Object.keys(eventBusListenerCounts).length,
            },
            outbox: {
                queueDepth:   outboxDepth,
                totalPending: outboxPending,
            },
        };

        _lastSnapshot = snapshot;

        // ─── 阈值告警 ───────────────────────────────────────────────
        const warnings = [];

        if (maxListenerCount > THRESHOLD_LISTENER_COUNT) {
            const offenders = Object.entries(eventBusListenerCounts)
                .filter(([, cnt]) => cnt > THRESHOLD_LISTENER_COUNT)
                .map(([evt, cnt]) => `${evt}(${cnt})`).join(", ");
            warnings.push(`[LISTENER_LEAK_WARN] EventBus listener count > ${THRESHOLD_LISTENER_COUNT}: ${offenders}`);
        }

        if (outboxDepth > THRESHOLD_OUTBOX_DEPTH) {
            warnings.push(`[OUTBOX_DEPTH_WARN] Outbox queue depth > ${THRESHOLD_OUTBOX_DEPTH}: ${outboxDepth}`);
        }

        if (rssMB > THRESHOLD_RSS_MB) {
            warnings.push(`[RSS_MEMORY_WARN] RSS > ${THRESHOLD_RSS_MB}MB: ${rssMB}MB`);
        }

        if (heapGrowthMBPerMin !== null && heapGrowthMBPerMin > THRESHOLD_HEAP_GROWTH_MB) {
            warnings.push(`[HEAP_GROWTH_WARN] Heap growing > ${THRESHOLD_HEAP_GROWTH_MB}MB/min: ${heapGrowthMBPerMin}MB/min`);
        }

        for (const warn of warnings) {
            log.warn("TelemetryReporter", warn);
        }

        // ─── 正常采集日志 ────────────────────────────────────────────
        const warningTag = warnings.length > 0 ? ` [${warnings.length} WARNINGS]` : "";
        log.info("TelemetryReporter",
            `[B0-4 TELEMETRY]${warningTag} ` +
            `heap=${heapMB}MB rss=${rssMB}MB growth=${heapGrowthMBPerMin ?? "N/A"}MB/min ` +
            `maxListener=${maxListenerCount} outboxDepth=${outboxDepth} uptime=${uptimeSec}s`
        );

        return snapshot;
    }

    /**
     * 返回最近一次采集快照（供 REST API / 管理面板查询）
     * @returns {object|null}
     */
    static status() {
        return _lastSnapshot;
    }

    /** 当前阈值配置（供外部查看） */
    static get thresholds() {
        return {
            THRESHOLD_LISTENER_COUNT,
            THRESHOLD_OUTBOX_DEPTH,
            THRESHOLD_RSS_MB,
            THRESHOLD_HEAP_GROWTH_MB,
        };
    }
}

module.exports = TelemetryReporter;
