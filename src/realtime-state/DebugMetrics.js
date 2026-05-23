/**
 * DebugMetrics.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — Phase 1 + Phase 2：性能调试指标采集器（增强版）
 *
 * 新增（Phase 2）：
 *   - recordFallback(reason)       — 追踪 Fallback 触发原因与频率
 *   - renderHistogram              — 渲染耗时分布直方图（桶状）
 *   - markerAudit(mapInstance)     — Marker 注册表 vs 地图实际层的完整性审计
 *   - runtime()                    — 通过 LongRunObserver 打印长期报告
 *
 * 受 ENABLE_DEBUG_METRICS Flag 控制；关闭时所有方法为空操作（no-op）。
 *
 * 控制台命令：
 *   window.__XNET_DEBUG__.summary()           // 完整指标报告
 *   window.__XNET_DEBUG__.fallbackReport()    // Fallback 统计
 *   window.__XNET_DEBUG__.histogram()         // 渲染耗时分布
 *   window.__XNET_DEBUG__.markerAudit()       // Marker 一致性审计
 *   window.__XNET_DEBUG__.runtime()           // 长期运行健康报告
 *   window.__XNET_DEBUG__.reset()             // 重置所有计数器
 *
 * @module DebugMetrics
 * @version 2.0.0 — Phase 2 Validation
 */

import { FeatureFlags } from "./FeatureFlags.js";

// ─── 渲染耗时直方图桶边界（毫秒）────────────────────────────────────────────
// 区间: [0,8) [8,16) [16,33) [33,66) [66,∞)
// 解读: <8ms=极快, <16ms=60fps, <33ms=30fps, <66ms=15fps, ≥66ms=卡顿
const HISTOGRAM_BUCKETS = [
    { label: "<8ms  (极快)",   max: 8   },
    { label: "<16ms (60fps)",  max: 16  },
    { label: "<33ms (30fps)",  max: 33  },
    { label: "<66ms (15fps)",  max: 66  },
    { label: "≥66ms (卡顿)",   max: Infinity },
];

function createDebugMetrics() {
    // ─── 内部状态（非 Vue 响应式，纯普通对象）────────────────────────────────
    const _state = {
        markerCount:            0,
        wsEventRate:            0,
        incrementalUpdateCount: 0,
        fullRefreshCount:       0,
        totalRenderTimeMs:      0,
        renderSamples:          0,
        reconnectCount:         0,
        droppedEventCount:      0,
        wsQueueSize:            0,
        lastWsEventTs:          0,
        _wsEventCounter:        0,
        _wsRateTimer:           null,
        _startTs:               Date.now(),
    };

    // Fallback 追踪（有界队列，最多保存100条）
    const _fallbackLog = [];   // [{ ts, reason, recoveryMs }]
    const _fallbackCounts = {};  // { reason: count }

    // 渲染耗时直方图（桶计数）
    const _histBuckets = HISTOGRAM_BUCKETS.map(b => ({ ...b, count: 0 }));

    // 每秒采样 WS 事件频率
    function _startRateMonitor() {
        if (_state._wsRateTimer) return;
        _state._wsRateTimer = setInterval(() => {
            _state.wsEventRate    = _state._wsEventCounter;
            _state._wsEventCounter = 0;
        }, 1000);
    }

    // ─── 直方图工具 ──────────────────────────────────────────────────────────
    function _addToHistogram(ms) {
        for (const bucket of _histBuckets) {
            if (ms < bucket.max) {
                bucket.count++;
                return;
            }
        }
    }

    // ─── 公共 API ────────────────────────────────────────────────────────────
    const metrics = {

        /** 更新当前地图上显示的 Marker 总数 */
        setMarkerCount(n) {
            if (!FeatureFlags.ENABLE_DEBUG_METRICS) return;
            _state.markerCount = n;
        },

        /** 记录一次 WebSocket 事件到达 */
        recordWsEvent() {
            if (!FeatureFlags.ENABLE_DEBUG_METRICS) return;
            _state._wsEventCounter++;
            _state.lastWsEventTs = Date.now();
            _startRateMonitor();
        },

        /** 记录一次增量渲染（单设备更新） */
        recordIncrementalUpdate() {
            if (!FeatureFlags.ENABLE_DEBUG_METRICS) return;
            _state.incrementalUpdateCount++;
        },

        /** 记录一次全量刷新（updateMarkers 被调用） */
        recordFullRefresh() {
            if (!FeatureFlags.ENABLE_DEBUG_METRICS) return;
            _state.fullRefreshCount++;
        },

        /**
         * 记录一次渲染耗时（加入直方图统计）
         * @param {number} ms
         */
        recordRenderTime(ms) {
            if (!FeatureFlags.ENABLE_DEBUG_METRICS) return;
            _state.totalRenderTimeMs += ms;
            _state.renderSamples++;
            _addToHistogram(ms);
        },

        /** 记录一次 WebSocket 断线重连 */
        recordReconnect() {
            if (!FeatureFlags.ENABLE_DEBUG_METRICS) return;
            _state.reconnectCount++;
        },

        /**
         * 记录丢弃的事件数（如 _wsUpdateBuffer 溢出）
         * @param {number} n
         */
        recordDroppedEvents(n = 1) {
            if (!FeatureFlags.ENABLE_DEBUG_METRICS) return;
            _state.droppedEventCount += n;
        },

        /**
         * 更新 WebSocket 内部队列的当前积压深度
         * @param {number} size
         */
        setWsQueueSize(size) {
            if (!FeatureFlags.ENABLE_DEBUG_METRICS) return;
            _state.wsQueueSize = size;
        },

        /**
         * 记录一次增量渲染 Fallback（降级到全量刷新）。
         * @param {string} reason      触发原因（如 "status-changed:no-api"）
         * @param {number} [recoveryMs] 可选：从失败到完成全量刷新的耗时
         */
        recordFallback(reason, recoveryMs = 0) {
            if (!FeatureFlags.ENABLE_DEBUG_METRICS) return;
            _fallbackCounts[reason] = (_fallbackCounts[reason] || 0) + 1;
            if (_fallbackLog.length >= 100) _fallbackLog.shift();
            _fallbackLog.push({ ts: Date.now(), reason, recoveryMs });
        },

        // ─── 报告方法 ─────────────────────────────────────────────────────────

        /** 返回当前指标快照（纯对象，不可变） */
        snapshot() {
            const avgRenderMs = _state.renderSamples > 0
                ? (_state.totalRenderTimeMs / _state.renderSamples).toFixed(2)
                : "N/A";
            const uptimeSec = ((Date.now() - _state._startTs) / 1000).toFixed(0);
            const totalFallbacks = Object.values(_fallbackCounts).reduce((a, b) => a + b, 0);
            return {
                uptimeSec,
                markerCount:            _state.markerCount,
                wsEventRate:            `${_state.wsEventRate}/s`,
                incrementalUpdateCount: _state.incrementalUpdateCount,
                fullRefreshCount:       _state.fullRefreshCount,
                fallbackCount:          totalFallbacks,
                avgRenderMs,
                reconnectCount:         _state.reconnectCount,
                droppedEventCount:      _state.droppedEventCount,
                wsQueueSize:            _state.wsQueueSize,
            };
        },

        /** 格式化打印完整指标报告 */
        summary() {
            console.group("🛰  X-NET EMS Debug Metrics");
            console.table(this.snapshot());
            const total = _state.fullRefreshCount + _state.incrementalUpdateCount;
            if (total > 0) {
                const pct = ((_state.incrementalUpdateCount / total) * 100).toFixed(1);
                const icon = parseFloat(pct) > 80 ? "✅" : parseFloat(pct) > 50 ? "⚠️" : "❌";
                console.info(`${icon} 增量命中率: ${pct}% (${_state.incrementalUpdateCount} 增量 / ${_state.fullRefreshCount} 全量)`);
            }
            console.groupEnd();
        },

        /** 打印 Fallback 统计报告 */
        fallbackReport() {
            console.group("⚠️  Fallback 降级报告");
            const total = Object.values(_fallbackCounts).reduce((a, b) => a + b, 0);
            if (total === 0) {
                console.info("✅ 无 Fallback 发生，增量渲染完全稳定。");
            } else {
                console.warn(`共发生 ${total} 次 Fallback（增量渲染降级为全量刷新）：`);
                console.table(Object.entries(_fallbackCounts)
                    .sort((a, b) => b[1] - a[1])
                    .reduce((acc, [k, v]) => { acc[k] = { count: v }; return acc; }, {})
                );
                console.info(`最近10次 Fallback 记录：`);
                console.table(_fallbackLog.slice(-10).map(r => ({
                    时间: new Date(r.ts).toLocaleTimeString(),
                    原因: r.reason,
                    恢复耗时: `${r.recoveryMs.toFixed(1)}ms`,
                })));
            }
            console.groupEnd();
        },

        /** 打印渲染耗时分布直方图 */
        histogram() {
            console.group("📊 渲染耗时分布直方图");
            const total = _histBuckets.reduce((s, b) => s + b.count, 0);
            if (total === 0) {
                console.info("暂无渲染耗时数据，请开启 ENABLE_DEBUG_METRICS 并等待渲染发生。");
            } else {
                const rows = {};
                _histBuckets.forEach(b => {
                    const pct = total > 0 ? ((b.count / total) * 100).toFixed(1) : "0.0";
                    const bar = "█".repeat(Math.round(b.count / total * 20));
                    rows[b.label] = { 次数: b.count, 占比: `${pct}%`, 图形: bar };
                });
                console.table(rows);
                // 卡顿告警
                const jank = _histBuckets.find(b => b.max === Infinity);
                if (jank && jank.count > 0) {
                    const jankPct = ((jank.count / total) * 100).toFixed(1);
                    console.warn(`⚠️ 存在 ${jank.count} 次卡顿渲染（≥66ms），占 ${jankPct}%，建议检查渲染路径。`);
                }
            }
            console.groupEnd();
        },

        /**
         * Marker 一致性审计。
         * 比对 MarkerRegistry 中的记录数 vs 地图上实际的层数量。
         * @param {object} [mapInstance]   Leaflet map 实例（可选，从 window._xnetMapRef 取）
         * @param {object} [registryRef]   MarkerRegistry 实例（可选，默认从模块引入）
         */
        markerAudit(mapInstance = null, registryRef = null) {
            // 延迟导入避免循环依赖
            let registry = registryRef;
            if (!registry) {
                try {
                    // 从全局暴露的调试接口取
                    registry = window.__XNET_REGISTRY__;
                } catch (_) {}
            }

            console.group("🔍 Marker 一致性审计");

            // Registry 数量
            const registrySize = registry ? registry.size : "unavailable";
            console.info(`MarkerRegistry 注册数: ${registrySize}`);

            // 尝试获取 Leaflet map 实例
            const map = mapInstance || window._xnetMapRef;
            if (map && typeof map._layers === "object") {
                const layers = Object.values(map._layers);
                const markerLayers   = layers.filter(l => l instanceof window.L?.Marker || l.options?.icon);
                const polylineLayers = layers.filter(l => l instanceof window.L?.Polyline && !(l instanceof window.L?.Polygon));
                const totalLayers    = layers.length;

                console.info(`地图实际 Layer 总数: ${totalLayers}`);
                console.info(`  - 估算 Marker 类: ${markerLayers.length}`);
                console.info(`  - 估算 Polyline (线缆) 类: ${polylineLayers.length}`);

                if (typeof registrySize === "number") {
                    const diff = markerLayers.length - registrySize;
                    if (Math.abs(diff) > 2) {
                        console.warn(`⚠️ Registry(${registrySize}) 与 地图Layer(${markerLayers.length}) 数量偏差 ${diff}，可能存在 Ghost Marker 或泄漏！`);
                    } else {
                        console.info(`✅ Registry 与地图 Layer 数量基本一致（偏差: ${diff}）。`);
                    }
                }
            } else {
                console.info("（无法取得 Leaflet map 实例，Layer 层审计跳过。调用 markerAudit(mapInstance) 传入实例。）");
            }

            // 注册表 ID 一览
            if (registry && typeof registry.ids === "function") {
                const ids = registry.ids();
                console.info(`已注册的设备 ID（前20个）: [${ids.slice(0, 20).join(", ")}${ids.length > 20 ? "..." : ""}]`);
            }

            console.groupEnd();
        },

        /**
         * [Phase 3] Render Pipeline 完整效率报告。
         * 统计增量更新、全量刷新避免率、Fallback 率、平均渲染耗时和管道效率得分。
         */
        renderPipelineReport() {
            console.group("🚀 X-NET EMS 增量渲染管道效率报告 [Phase 3]");

            const incr    = _state.incrementalUpdateCount;
            const full    = _state.fullRefreshCount;
            const fallbacks = Object.values(_fallbackCounts).reduce((a, b) => a + b, 0);
            const total   = incr + full;
            const avgMs   = _state.renderSamples > 0
                ? (_state.totalRenderTimeMs / _state.renderSamples).toFixed(2)
                : "N/A";
            const uptimeSec = ((Date.now() - _state._startTs) / 1000).toFixed(0);

            // 增量命中率
            const incrPct   = total > 0 ? ((incr / total) * 100).toFixed(1) : "0.0";
            // Fallback 率（占增量请求的比例）
            const fallbackPct = incr > 0 ? ((fallbacks / incr) * 100).toFixed(1) : "0.0";
            // 管道效率得分：增量命中率 - Fallback 惩罚
            const efficiencyRaw = Math.max(0, parseFloat(incrPct) - parseFloat(fallbackPct) * 0.5);
            const efficiency    = Math.min(100, efficiencyRaw).toFixed(1);
            const effIcon       = parseFloat(efficiency) >= 90 ? "✅" :
                                  parseFloat(efficiency) >= 70 ? "⚠️" : "❌";

            console.table({
                "运行时间 (s)":       uptimeSec,
                "全量刷新次数":        full,
                "增量更新次数":        incr,
                "Fallback 次数":        fallbacks,
                "增量命中率":          `${incrPct}%`,
                "Fallback 率":          `${fallbackPct}%`,
                "平均渲染耗时":        `${avgMs}ms`,
                "管道效率得分":        `${effIcon} ${efficiency}/100`,
            });

            // 渲染效率评论
            if (parseFloat(efficiency) >= 90) {
                console.info("%c✅ 管道效率达标！Render Storm 已大幅降低。", "color:#22c55e;font-weight:bold;");
            } else if (parseFloat(efficiency) >= 70) {
                console.warn("%c⚠️ 管道效率运中，还有升华空间。建议检查 Fallback 原因。", "color:#f59e0b;");
            } else {
                console.error("%c❌ 管道效率不足，增量渲染未起效。运行 fallbackReport() 查看原因。", "color:#f87171;");
            }

            // Fallback 分类汇总（如有）
            if (fallbacks > 0) {
                console.warn("Fallback 分类：", { ..._fallbackCounts });
            }

            // 直方图快览
            const totalBuckets = _histBuckets.reduce((s, b) => s + b.count, 0);
            if (totalBuckets > 0) {
                const sub60fps = (_histBuckets.find(b => b.max === Infinity)?.count || 0);
                if (sub60fps > 0) {
                    console.warn(`卡顿渲染 (≥66ms): ${sub60fps}次 (${((sub60fps/totalBuckets)*100).toFixed(1)}%)`);
                }
            }

            console.groupEnd();

            return { incr, full, fallbacks, incrPct, efficiency };
        },

        /** 重置所有计数器 */
        reset() {
            _state.incrementalUpdateCount = 0;
            _state.fullRefreshCount       = 0;
            _state.totalRenderTimeMs      = 0;
            _state.renderSamples          = 0;
            _state.reconnectCount         = 0;
            _state.droppedEventCount      = 0;
            _state._wsEventCounter        = 0;
            _state._startTs               = Date.now();
            _fallbackLog.length           = 0;
            Object.keys(_fallbackCounts).forEach(k => delete _fallbackCounts[k]);
            _histBuckets.forEach(b => { b.count = 0; });
            console.info("[X-NET EMS] Debug Metrics 已完全重置。");
        },
        /**
         * [Phase 4] Production Reliability Dashboard
         * 聚合所有 Phase 4 稳定化监控指标，生成生产级健康报告。
         */
        async productionDashboard() {
            console.group("🛡️ X-NET EMS 生产级稳定化监控 (Phase 4)");
            
            // 延迟引入避免循环依赖
            const { WSMessageGuard } = await import("./WSMessageGuard.js");
            const { WSQueueMonitor } = await import("./WSQueueMonitor.js");
            const { ReconnectRecoveryManager } = await import("./ReconnectRecoveryManager.js");
            const { ListenerAudit } = await import("./ListenerAudit.js");
            const { MemoryStabilityMonitor } = await import("./MemoryStabilityMonitor.js");
            const { StateVersionGuard } = await import("./StateVersionGuard.js");

            // 1. WS Reliability
            const msgStats = WSMessageGuard ? WSMessageGuard.stats : {};
            console.group("🌐 WebSocket 可靠性");
            console.table({
                "最后接收 Seq": msgStats.lastSeq || 0,
                "丢弃乱序包": msgStats.outOfOrderDrops || 0,
                "丢弃重复包": msgStats.duplicateDrops || 0,
            });
            console.groupEnd();

            // 2. Queue Stability
            const qStats = WSQueueMonitor ? WSQueueMonitor.stats : {};
            console.group("🚦 队列健康度");
            console.table({
                "当前积压数": qStats.incomingQueueSize || 0,
                "丢弃消息数": qStats.droppedMessages || 0,
                "风暴次数 (Burst)": qStats.burstCount || 0,
                "最大峰値 (Max)": qStats.maxBurstSize || 0,
                "EventLoop 延迟": `${Math.round(qStats.eventLoopLagAvg || 0)}ms`,
            });
            console.groupEnd();

            // 3. Reconnect & State Protection
            const recStats = ReconnectRecoveryManager ? ReconnectRecoveryManager.stats : {};
            const verStats = StateVersionGuard ? StateVersionGuard.stats : {};
            console.group("🔄 重连与状态保护");
            console.table({
                "网络重连次数": recStats.reconnects || 0,
                "重连世代 (Gen)": recStats.generation || 0,
                "等待快照中": recStats.isWaitingForSnapshot || false,
                "重连期间丢弃 Delta": recStats.droppedDeltasDuringReconnect || 0,
                "拦截状态回滚": verStats.rollbackDrops || 0,
            });
            console.groupEnd();

            // 4. Memory & Listeners
            const memStats = MemoryStabilityMonitor ? MemoryStabilityMonitor.stats : {};
            const lisStats = ListenerAudit ? ListenerAudit.stats : {};
            console.group("🧠 内存与泄漏监控");
            console.table({
                "已采样时长 (分)": memStats.samplesCount || 0,
                "当前 Marker 数": memStats.currentMarkerCount || 0,
                "当前 Cable 数": memStats.currentCableCount || 0,
                "当前 JS Heap": `${memStats.currentHeapMb || 0} MB`,
            });
            if (Object.keys(lisStats).length > 0) {
                console.log("Listener 分布:", lisStats);
            }
            console.groupEnd();

            console.groupEnd();
        },

        async final() {
            if (!FeatureFlags.ENABLE_DEBUG_METRICS) return "Debug metrics disabled.";
            const { HealthMonitor } = await import("./HealthMonitor.js");
            const health = HealthMonitor.checkAll();
            
            console.group(`🌟 [XNET] Final Production Readiness Report`);
            console.log(`%cFinal Score: ${health.finalScore} / 100`, `font-size: 16px; font-weight: bold; color: ${health.finalScore >= 90 ? 'green' : 'orange'}`);
            console.log(`%cReadiness: ${health.readiness}`, `font-size: 14px; font-weight: bold;`);
            
            console.groupCollapsed("WebSocket & Queue Engine");
            console.table(health.details.ws);
            console.groupEnd();
            
            console.groupCollapsed("Memory & Rendering Stability");
            console.table(health.details.memory);
            console.groupEnd();
            
            console.groupCollapsed("Crash Recovery & Security");
            console.table(health.details.stability);
            console.groupEnd();
            
            console.groupEnd();
            return "Final Report Generated.";
        }
    };

    return metrics;
}

export const DebugMetrics = createDebugMetrics();

// ─── [B0-4] 前端 Listener Leak Telemetry ────────────────────────────────────────────
// 每 60s 采集并输出前端运行时指标，超阈値时 warn
const B0_THRESHOLDS = {
    ACTIVE_SOCKET_LISTENERS: 200,
    ACTIVE_MARKERS: 2000,
    HEAP_GROWTH_MB_PER_MIN: 30,
};

let _b0IntervalId = null;
let _b0LastHeapMB = null;
let _b0LastSampleTs = null;

/**
 * [B0-4] 采集前端遥测快照
 * @returns {object}
 */
function collectB0Telemetry() {
    const now = Date.now();

    // JS Heap（若浏览器不支持则为 null）
    const memInfo = typeof performance !== "undefined" && performance.memory ? performance.memory : null;
    const heapMB = memInfo ? Math.round(memInfo.usedJSHeapSize / 1024 / 1024) : null;
    let heapGrowthMBPerMin = null;
    if (heapMB !== null && _b0LastHeapMB !== null && _b0LastSampleTs !== null) {
        const deltaMs = now - _b0LastSampleTs;
        heapGrowthMBPerMin = ((heapMB - _b0LastHeapMB) / (deltaMs / 60000)).toFixed(1);
    }
    _b0LastHeapMB   = heapMB;
    _b0LastSampleTs = now;

    // Active markers
    let activeMarkers = 0;
    try { activeMarkers = window.__XNET_REGISTRY__?.size ?? 0; } catch (_) {}

    // Socket listener count估算
    let activeSocketListeners = 0;
    try {
        const sock = window.__XNET_SOCKET__;
        if (sock && typeof sock._callbacks === "object") {
            for (const evtListeners of Object.values(sock._callbacks)) {
                activeSocketListeners += evtListeners.length;
            }
        }
    } catch (_) {}

    const warnings = [];
    if (activeSocketListeners > B0_THRESHOLDS.ACTIVE_SOCKET_LISTENERS) {
        warnings.push(`[B0-4 WARN] Socket listeners=${activeSocketListeners} > ${B0_THRESHOLDS.ACTIVE_SOCKET_LISTENERS}`);
    }
    if (activeMarkers > B0_THRESHOLDS.ACTIVE_MARKERS) {
        warnings.push(`[B0-4 WARN] Active markers=${activeMarkers} > ${B0_THRESHOLDS.ACTIVE_MARKERS}`);
    }
    if (heapGrowthMBPerMin !== null && parseFloat(heapGrowthMBPerMin) > B0_THRESHOLDS.HEAP_GROWTH_MB_PER_MIN) {
        warnings.push(`[B0-4 WARN] Heap growth=${heapGrowthMBPerMin}MB/min > ${B0_THRESHOLDS.HEAP_GROWTH_MB_PER_MIN}MB/min`);
    }

    for (const w of warnings) console.warn(w);

    const warningTag = warnings.length > 0 ? ` ⚠️ ${warnings.length} WARN` : " ✅";
    console.info(
        `[B0-4 FRONTEND TELEMETRY]${warningTag}`,
        `heap=${heapMB !== null ? heapMB + "MB" : "N/A"}`,
        `growth=${heapGrowthMBPerMin !== null ? heapGrowthMBPerMin + "MB/min" : "N/A"}`,
        `socketListeners=${activeSocketListeners}`,
        `markers=${activeMarkers}`
    );

    return { ts: new Date(now).toISOString(), heapMB, heapGrowthMBPerMin, activeSocketListeners, activeMarkers };
}

function startB0Telemetry() {
    if (_b0IntervalId) return;
    _b0IntervalId = setInterval(() => {
        try { collectB0Telemetry(); } catch (e) { console.error("[B0-4] Telemetry error:", e); }
    }, 60_000);
    try { collectB0Telemetry(); } catch (_) {}
}

function stopB0Telemetry() {
    if (_b0IntervalId) { clearInterval(_b0IntervalId); _b0IntervalId = null; }
}

if (typeof window !== "undefined") startB0Telemetry();

// ─── 挂载到 window（延迟绑定 runtime()，避免循环依赖）────────────────────────
if (typeof window !== "undefined") {
    window.__XNET_DEBUG__ = {
        get snapshot()  { return DebugMetrics.snapshot(); },
        summary:        () => DebugMetrics.summary(),
        fallbackReport: () => DebugMetrics.fallbackReport(),
        histogram:      () => DebugMetrics.histogram(),
        pipeline:       () => DebugMetrics.renderPipelineReport(),
        production:     () => DebugMetrics.productionDashboard(),
        final:          () => DebugMetrics.final(),
        markerAudit:    (m) => DebugMetrics.markerAudit(m),
        reset:          () => DebugMetrics.reset(),
        // [B0-4] 前端遥测
        b0Telemetry:    () => collectB0Telemetry(),
        startB0:        () => startB0Telemetry(),
        stopB0:         () => stopB0Telemetry(),
        // runtime() 由 LongRunObserver 在启动后注入
        runtime: () => {
            console.info("LongRunObserver 尚未启动。请先开启 ENABLE_DEBUG_METRICS 并登录系统。");
        },
    };
}
