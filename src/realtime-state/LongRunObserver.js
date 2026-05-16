/**
 * LongRunObserver.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — Phase 2 Validation：长期运行健康观测器
 *
 * 职责：
 *   每60秒采集一次系统各项"增长指标"，判断是否存在泄漏趋势：
 *   - MarkerRegistry 大小是否持续增长
 *   - WebSocket 事件缓冲队列是否积压
 *   - window.performance.memory 是否线性增长
 *   - 不一致事件数是否持续累积
 *
 * 设计原则：
 *   - 完全旁路（只读所有指标，不修改任何数据）
 *   - 受 ENABLE_DEBUG_METRICS Flag 控制
 *   - 最多保留60个采样点（1小时），防止自身内存增长
 *   - 通过 window.__XNET_DEBUG__.runtime() 暴露给控制台
 *
 * @module LongRunObserver
 * @version 1.0.0 — Phase 2 Validation
 */

import { FeatureFlags } from "./FeatureFlags.js";
import { MarkerRegistry } from "./MarkerRegistry.js";
import { DebugMetrics } from "./DebugMetrics.js";
import { DualTrackValidator } from "./DualTrackValidator.js";

const SAMPLE_INTERVAL_MS = 60_000;  // 每60秒采一个样本
const MAX_SAMPLES        = 60;      // 最多保留60个样本（即1小时）

// 泄漏判断阈值
const LEAK_DETECT_WINDOW = 5;   // 连续5个样本单调递增，则判定为"泄漏趋势"

function createLongRunObserver() {
    const _samples = [];   // 采样点数组（有界）
    let _timer     = null;
    let _wsQueueGetter = null; // 从外部注入 WS 队列大小获取函数

    /**
     * 检测一组数值序列是否有单调递增趋势（用于判断泄漏）。
     * @param {number[]} values
     * @returns {boolean}
     */
    function _isLeaking(values) {
        if (values.length < LEAK_DETECT_WINDOW) return false;
        const window = values.slice(-LEAK_DETECT_WINDOW);
        return window.every((v, i) => i === 0 || v > window[i - 1]);
    }

    /**
     * 安全读取 performance.memory（仅 Chrome 支持）。
     * @returns {number|null} 已使用 JS 堆大小（MB）
     */
    function _getHeapUsedMB() {
        try {
            const mem = performance?.memory;
            return mem ? Math.round(mem.usedJSHeapSize / 1024 / 1024) : null;
        } catch (_) {
            return null;
        }
    }

    /**
     * 采集一个样本并存储。
     */
    function _collectSample() {
        if (!FeatureFlags.ENABLE_DEBUG_METRICS) return;

        const snap = DebugMetrics.snapshot();
        const sample = {
            ts:                Date.now(),
            heapUsedMB:        _getHeapUsedMB(),
            registrySize:      MarkerRegistry.size,
            wsQueueSize:       _wsQueueGetter ? _wsQueueGetter() : 0,
            fullRefreshCount:  parseInt(snap.fullRefreshCount)   || 0,
            incrementalCount:  parseInt(snap.incrementalUpdateCount) || 0,
            wsEventRate:       parseInt(snap.wsEventRate)         || 0,
            mismatchLogSize:   DualTrackValidator.getMismatchLog().length,
        };

        _samples.push(sample);
        if (_samples.length > MAX_SAMPLES) {
            _samples.shift(); // 丢弃最旧的，保持有界
        }

        // ─── 泄漏趋势检测 ───────────────────────────────────────────────────
        const heapHistory = _samples.map(s => s.heapUsedMB).filter(v => v !== null);
        const regHistory  = _samples.map(s => s.registrySize);
        const wsHistory   = _samples.map(s => s.wsQueueSize);

        if (_isLeaking(heapHistory)) {
            console.warn(
                "%c[XNET][LEAK?] JS 堆内存持续增长，最近5次采样:",
                "color: #f87171; font-weight: bold;",
                heapHistory.slice(-LEAK_DETECT_WINDOW).map(v => `${v}MB`).join(" → ")
            );
        }
        if (_isLeaking(regHistory) && regHistory[regHistory.length - 1] > 10) {
            console.warn(
                "%c[XNET][LEAK?] MarkerRegistry 持续增长（可能存在 Marker 泄漏）:",
                "color: #f87171; font-weight: bold;",
                regHistory.slice(-LEAK_DETECT_WINDOW).join(" → ")
            );
        }
        if (_isLeaking(wsHistory) && wsHistory[wsHistory.length - 1] > 5) {
            console.warn(
                "%c[XNET][LEAK?] WebSocket 事件队列持续积压:",
                "color: #f87171; font-weight: bold;",
                wsHistory.slice(-LEAK_DETECT_WINDOW).join(" → ")
            );
        }
    }

    const observer = {
        /**
         * 启动长期观测定时器。
         * @param {Function} [wsQueueGetter]  可选：返回当前 _wsUpdateBuffer.length 的函数
         */
        start(wsQueueGetter = null) {
            if (!FeatureFlags.ENABLE_DEBUG_METRICS) return;
            if (_timer) return;

            _wsQueueGetter = wsQueueGetter;
            _collectSample(); // 立即采一次基线样本
            _timer = setInterval(_collectSample, SAMPLE_INTERVAL_MS);

            console.info(
                `%c[XNET][OBSERVER] 长期运行观测器已启动（每${SAMPLE_INTERVAL_MS / 1000}秒采样）`,
                "color: #818cf8;"
            );
        },

        /** 停止观测。 */
        stop() {
            if (_timer) {
                clearInterval(_timer);
                _timer = null;
            }
        },

        /**
         * 打印运行时健康报告（供控制台调用：window.__XNET_DEBUG__.runtime()）
         */
        runtime() {
            if (_samples.length === 0) {
                console.info("[XNET][OBSERVER] 尚无采样数据。请先 start() 并等待至少60秒。");
                return;
            }

            const latest  = _samples[_samples.length - 1];
            const oldest  = _samples[0];
            const elapsed = ((latest.ts - oldest.ts) / 60_000).toFixed(1);

            console.group(`📊 X-NET EMS 长期运行健康报告（共${_samples.length}个采样，跨度约${elapsed}分钟）`);

            // 基础指标
            console.group("最新采样值");
            console.table({
                "JS 堆内存 (MB)":     latest.heapUsedMB ?? "N/A（需Chrome）",
                "MarkerRegistry 大小": latest.registrySize,
                "WS 事件队列积压":    latest.wsQueueSize,
                "全量刷新总次数":     latest.fullRefreshCount,
                "增量更新总次数":     latest.incrementalCount,
                "双轨不一致记录数":   latest.mismatchLogSize,
            });
            console.groupEnd();

            // 趋势分析
            const heapHistory = _samples.map(s => s.heapUsedMB).filter(v => v !== null);
            if (heapHistory.length >= 2) {
                const delta = heapHistory[heapHistory.length - 1] - heapHistory[0];
                console.info(
                    `内存变化趋势: ${delta >= 0 ? "+" : ""}${delta} MB（${heapHistory[0]}MB → ${heapHistory[heapHistory.length - 1]}MB）` +
                    (delta > 50 ? " ⚠️ 建议关注" : " ✅ 正常")
                );
            }

            const regHistory = _samples.map(s => s.registrySize);
            if (regHistory.length >= 2) {
                const stable = regHistory[regHistory.length - 1] === regHistory[0] ||
                               Math.abs(regHistory[regHistory.length - 1] - regHistory[0]) <= 2;
                console.info(
                    `MarkerRegistry 稳定性: ${stable ? "✅ 稳定" : "⚠️ 存在增长"} （${regHistory[0]} → ${regHistory[regHistory.length - 1]}）`
                );
            }

            // 增量命中率（基于整体累计值）
            const total = latest.fullRefreshCount + latest.incrementalCount;
            if (total > 0) {
                const pct = ((latest.incrementalCount / total) * 100).toFixed(1);
                console.info(`增量渲染命中率: ${pct}% （${latest.incrementalCount}次增量 / ${latest.fullRefreshCount}次全量）`);
            }

            console.groupEnd();

            return { samples: [..._samples], latest };
        },

        /**
         * 返回原始采样数组（用于外部分析）
         */
        getSamples() {
            return [..._samples];
        },

        get isRunning() { return _timer !== null; },
        get sampleCount() { return _samples.length; },
    };

    return observer;
}

export const LongRunObserver = createLongRunObserver();
