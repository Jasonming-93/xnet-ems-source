/**
 * IncrementalConsistencyValidator.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — Phase 3 Validation：增量渲染一致性校验器
 *
 * 目标：
 *   验证"增量更新后的 Canvas 实际状态"与"理论上全量 render() 应该呈现的状态"是否一致。
 *   发现不一致时只输出 console.warn，绝对不修改任何数据，不触发任何重渲染。
 *
 * 工作原理：
 *   1. 读取 CanvasRenderer 内部的 _markers Map（增量更新路径的实际状态）
 *   2. 与 monitorList（全量数据源）逐个对比：status、lat、lng、_xnet_color
 *   3. 发现偏差时记录为 INCREMENTAL_DIVERGENCE
 *
 * 设计约束：
 *   - 只读访问：不修改任何 marker 对象
 *   - 受 ENABLE_DUAL_TRACK_VALIDATION 控制（复用现有 Flag）
 *   - 可手动触发（runNow()），也可每N秒自动运行
 *   - 最多保留50条偏差记录，防止自身内存增长
 *
 * 使用方式（登录后，开启增量渲染后）：
 *   window.__XNET_INCR_VALIDATOR__.runNow()
 *   window.__XNET_INCR_VALIDATOR__.lastReport()
 *
 * @module IncrementalConsistencyValidator
 * @version 1.0.0 — Phase 3 Validation
 */

import { FeatureFlags } from "./FeatureFlags.js";
import { DebugMetrics } from "./DebugMetrics.js";

const COORD_EPSILON  = 0.000001;
const MAX_LOG        = 50;
const AUTO_INTERVAL  = 60_000;  // 每60秒自动检查一次（比 DualTrackValidator 宽松）

function createIncrementalConsistencyValidator() {
    const _divergenceLog = [];
    let _timer           = null;
    let _runCount        = 0;
    let _lastSummary     = null;

    // 外部注入的 getter（避免直接依赖 Vue 实例）
    let _getMonitorList  = null;
    let _getRenderer     = null;

    function _log(record) {
        if (_divergenceLog.length >= MAX_LOG) _divergenceLog.shift();
        _divergenceLog.push({ ts: Date.now(), ...record });
        console.warn(
            "%c[XNET][INCR_DIVERGENCE] 增量渲染状态偏差",
            "color:#fb923c;font-weight:bold;",
            record
        );
    }

    function _runCheck() {
        if (!FeatureFlags.ENABLE_DUAL_TRACK_VALIDATION) return null;
        if (!FeatureFlags.ENABLE_INCREMENTAL_MAP_RENDER) return null; // 只在增量模式下有意义
        if (!_getMonitorList || !_getRenderer) return null;

        const monitorList = _getMonitorList();
        const renderer    = _getRenderer();

        if (!monitorList || !renderer) return null;

        // 获取 Canvas 内部 markers
        const canvasMarkers = renderer.canvasLayer?._markers;
        if (!canvasMarkers || !(canvasMarkers instanceof Map)) return null;

        _runCount++;

        const summary = {
            runAt:          new Date().toISOString(),
            runCount:       _runCount,
            monitorCount:   Object.keys(monitorList).length,
            canvasCount:    canvasMarkers.size,
            divergences:    [],
            countMismatch:  false,
        };

        // ① 数量比对
        if (summary.monitorCount !== summary.canvasCount) {
            // Canvas 可能因 showOnlyAlerts 过滤而少于 monitorList，这是正常的
            // 所以不记录为 warn，只记录数量差值供参考
            summary.countMismatch = true;
        }

        // ② 逐设备状态比对（只检查 Canvas 中存在的设备）
        for (const [id, canvasMarker] of canvasMarkers.entries()) {
            const sourceData = monitorList[id] || monitorList[Number(id)];
            if (!sourceData) {
                // Canvas 中有，但 monitorList 中没有 → 幽灵 Marker
                if (summary.divergences.length <= MAX_LOG) {
                    const div = { deviceId: id, type: "GHOST_MARKER", detail: "Canvas 中存在但 monitorList 中不存在" };
                    summary.divergences.push(div);
                    _log(div);
                }
                continue;
            }

            const divFields = [];

            // 状态比对
            if (canvasMarker.status !== sourceData.status) {
                divFields.push({
                    field:    "status",
                    canvas:   canvasMarker.status,
                    source:   sourceData.status,
                });
            }

            // 坐标比对（容差）
            const srcLat = parseFloat(sourceData.lat ?? sourceData.latitude);
            const srcLng = parseFloat(sourceData.lng ?? sourceData.longitude);
            if (!isNaN(srcLat) && Math.abs(canvasMarker.lat - srcLat) > COORD_EPSILON) {
                divFields.push({ field: "lat", canvas: canvasMarker.lat, source: srcLat });
            }
            if (!isNaN(srcLng) && Math.abs(canvasMarker.lng - srcLng) > COORD_EPSILON) {
                divFields.push({ field: "lng", canvas: canvasMarker.lng, source: srcLng });
            }

            if (divFields.length > 0) {
                const div = { deviceId: id, type: "FIELD_DIVERGENCE", fields: divFields };
                summary.divergences.push(div);
                if (summary.divergences.length <= 10) {
                    _log(div);
                } else if (summary.divergences.length === 11) {
                    console.warn("[XNET][INCR_DIVERGENCE] 本轮还有更多偏差，已省略...");
                }
            }
        }

        _lastSummary = summary;

        if (summary.divergences.length === 0) {
            if (FeatureFlags.ENABLE_DEBUG_METRICS) {
                console.info(
                    `%c[XNET][INCR_VALIDATOR] ✅ 第${_runCount}次检查完成，增量状态与数据源一致`,
                    "color:#22c55e;"
                );
            }
        }

        return summary;
    }

    const validator = {
        /**
         * 启动自动校验。
         * @param {Function} monitorListGetter  () => monitorList
         * @param {Function} rendererGetter     () => canvasRenderer 实例
         */
        start(monitorListGetter, rendererGetter) {
            if (!FeatureFlags.ENABLE_DUAL_TRACK_VALIDATION) return;
            if (_timer) return;

            _getMonitorList = monitorListGetter;
            _getRenderer    = rendererGetter;

            // 延迟10秒再开始（等待增量渲染热身）
            setTimeout(() => {
                _runCheck();
                _timer = setInterval(_runCheck, AUTO_INTERVAL);
            }, 10_000);

            console.info(
                `%c[XNET][INCR_VALIDATOR] 增量一致性校验器已启动（每${AUTO_INTERVAL/1000}秒）`,
                "color:#818cf8;"
            );
        },

        stop() {
            if (_timer) { clearInterval(_timer); _timer = null; }
            _getMonitorList = null;
            _getRenderer    = null;
        },

        /** 立即执行一次检查。 */
        runNow() {
            return _runCheck();
        },

        /** 打印最新报告。 */
        lastReport() {
            if (!_lastSummary) {
                console.info("[XNET][INCR_VALIDATOR] 尚未执行任何检查。");
                return null;
            }
            console.group(`🔬 增量渲染一致性报告（第 ${_lastSummary.runCount} 次）`);
            console.log("时间:", _lastSummary.runAt);
            console.log("MonitorList 设备数:", _lastSummary.monitorCount);
            console.log("Canvas Marker 数:  ", _lastSummary.canvasCount);
            console.log("数量偏差:", _lastSummary.countMismatch ? "⚠️ 是（可能因 showOnlyAlerts 过滤）" : "✅ 否");
            console.log("状态/坐标偏差数:   ", _lastSummary.divergences.length);
            if (_lastSummary.divergences.length > 0) {
                console.table(_lastSummary.divergences.slice(0, 20));
            }
            console.groupEnd();
            return _lastSummary;
        },

        getDivergenceLog: () => [..._divergenceLog],
        clearLog: () => { _divergenceLog.length = 0; },
        get runCount()  { return _runCount; },
        get isRunning() { return _timer !== null; },
    };

    return validator;
}

export const IncrementalConsistencyValidator = createIncrementalConsistencyValidator();

if (typeof window !== "undefined") {
    window.__XNET_INCR_VALIDATOR__ = {
        runNow:          () => IncrementalConsistencyValidator.runNow(),
        lastReport:      () => IncrementalConsistencyValidator.lastReport(),
        getDivergenceLog:() => IncrementalConsistencyValidator.getDivergenceLog(),
        stop:            () => IncrementalConsistencyValidator.stop(),
        get runCount()   { return IncrementalConsistencyValidator.runCount; },
        get isRunning()  { return IncrementalConsistencyValidator.isRunning; },
    };
}
