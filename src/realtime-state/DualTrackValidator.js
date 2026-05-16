/**
 * DualTrackValidator.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — Phase 2 Validation：双轨一致性校验器
 *
 * 职责（只做这一件事）：
 *   每30秒静默比对"旧系统 monitorList"与"新系统 RealtimeStateAdapter"的状态。
 *   发现不一致时只输出 console.warn，绝对不修改任何数据。
 *
 * 设计原则：
 *   - 完全旁路：不干预任何业务逻辑
 *   - 只读访问：通过 getter 函数读取 Vue 状态，不持有引用
 *   - 受 ENABLE_DUAL_TRACK_VALIDATION Flag 严格控制
 *   - 可随时 stop() 停止，不影响系统运行
 *
 * 使用方式：
 *   // 在 socket.js 登录成功后启动校验器
 *   DualTrackValidator.start(() => this.monitorList);
 *
 *   // 控制台查看最新校验报告
 *   window.__XNET_VALIDATOR__.lastReport()
 *
 * @module DualTrackValidator
 * @version 1.0.0 — Phase 2 Validation
 */

import { FeatureFlags } from "./FeatureFlags.js";
import { RealtimeStateAdapter } from "./RealtimeStateAdapter.js";

// ─── 校验阈值配置 ───────────────────────────────────────────────────────────
const INTERVAL_MS    = 30_000; // 每30秒执行一次比对
const MAX_REPORT_LOG = 50;     // 最多保留50条不一致记录（防止内存增长）

// ─── 比对精度配置 ───────────────────────────────────────────────────────────
const COORD_EPSILON  = 0.000001; // 坐标浮点精度容差（避免 JS 浮点误差误报）

function createDualTrackValidator() {
    let _timer         = null;
    let _getMonitorList = null;
    let _runCount      = 0;

    // 不一致记录列表（有界队列）
    const _mismatchLog = [];

    // 上次校验结果摘要
    let _lastSummary = null;

    // ─────────────────────── 内部工具函数 ──────────────────────────────────

    /**
     * 安全取数（防止 null / undefined 导致校验崩溃）
     */
    function safeNum(v) {
        const n = parseFloat(v);
        return isNaN(n) ? null : n;
    }

    /**
     * 坐标比对（容差 COORD_EPSILON）
     */
    function coordsMatch(a, b) {
        if (a === null && b === null) return true;
        if (a === null || b === null) return false;
        return Math.abs(a - b) < COORD_EPSILON;
    }

    /**
     * 向 _mismatchLog 添加一条不一致记录（有界队列，防止内存无限增长）
     */
    function _log(record) {
        if (_mismatchLog.length >= MAX_REPORT_LOG) {
            _mismatchLog.shift(); // 丢弃最旧的记录
        }
        _mismatchLog.push({ ts: Date.now(), ...record });

        // 立即输出 warn（不缓存，让开发者实时感知）
        console.warn(
            `%c[XNET][STATE_MISMATCH] 双轨状态不一致`,
            "color: #f59e0b; font-weight: bold;",
            record
        );
    }

    // ─────────────────────── 核心校验逻辑 ──────────────────────────────────

    /**
     * 执行一次完整的双轨状态比对。
     * @returns {object} 本次校验摘要
     */
    function _runValidation() {
        if (!FeatureFlags.ENABLE_DUAL_TRACK_VALIDATION) return null;
        if (!_getMonitorList) return null;

        _runCount++;

        const oldList = _getMonitorList();       // Vue 响应式 monitorList（旧系统）
        const newSnap = RealtimeStateAdapter.snapshot(); // RealtimeStateAdapter 缓存（新系统）

        if (!oldList || typeof oldList !== "object") return null;

        const oldIds = new Set(Object.keys(oldList).map(String));
        const newIds = new Set(Object.keys(newSnap).map(String));

        const summary = {
            runAt:             new Date().toISOString(),
            runCount:          _runCount,
            oldDeviceCount:    oldIds.size,
            newDeviceCount:    newIds.size,
            mismatches:        [],
            countMismatch:     false,
            orphanInNew:       [],   // 在 Adapter 中存在但 monitorList 里没有
            missingInNew:      [],   // 在 monitorList 里存在但 Adapter 里没有
        };

        // ① 设备数量校验
        if (oldIds.size !== newIds.size) {
            summary.countMismatch = true;

            // 找出差异集合
            for (const id of newIds) {
                if (!oldIds.has(id)) summary.orphanInNew.push(id);
            }
            for (const id of oldIds) {
                if (!newIds.has(id)) summary.missingInNew.push(id);
            }

            // 仅当 Adapter 已经 hydrate 过（size > 0）才报警，防止冷启动误报
            if (newIds.size > 0) {
                _log({
                    type: "COUNT_MISMATCH",
                    oldCount: oldIds.size,
                    newCount: newIds.size,
                    orphanInNew:   summary.orphanInNew.slice(0, 10),
                    missingInNew:  summary.missingInNew.slice(0, 10),
                });
            }
        }

        // ② 逐设备字段校验（只校验 Adapter 中存在的设备，避免因 Adapter 未满载而误报）
        for (const [id, newEntry] of Object.entries(newSnap)) {
            const oldEntry = oldList[id];
            if (!oldEntry) continue; // 已在上方 COUNT_MISMATCH 里记录

            const mismatch = { deviceId: id, fields: [] };

            // 状态比对
            const oldStatus = oldEntry.status ?? null;
            const newStatus = newEntry.status ?? null;
            if (oldStatus !== newStatus) {
                mismatch.fields.push({
                    field: "status",
                    old:   oldStatus,
                    new:   newStatus,
                });
            }

            // 坐标比对（lat/lng 可能在旧系统中以 latitude/longitude 存储）
            const oldLat = safeNum(oldEntry.lat ?? oldEntry.latitude);
            const oldLng = safeNum(oldEntry.lng ?? oldEntry.longitude);
            const newLat = safeNum(newEntry.lat);
            const newLng = safeNum(newEntry.lng);

            if (!coordsMatch(oldLat, newLat)) {
                mismatch.fields.push({ field: "lat", old: oldLat, new: newLat });
            }
            if (!coordsMatch(oldLng, newLng)) {
                mismatch.fields.push({ field: "lng", old: oldLng, new: newLng });
            }

            if (mismatch.fields.length > 0) {
                summary.mismatches.push(mismatch);
                // 每次只报前10个不一致，避免刷屏
                if (summary.mismatches.length <= 10) {
                    _log({ type: "FIELD_MISMATCH", ...mismatch });
                } else if (summary.mismatches.length === 11) {
                    console.warn(
                        `%c[XNET][STATE_MISMATCH] 本轮还有更多不一致，已省略...`,
                        "color: #f59e0b;"
                    );
                }
            }
        }

        _lastSummary = summary;

        // 若本轮无不一致，输出一条 info 记录（方便确认校验在正常运行）
        if (summary.mismatches.length === 0 && !summary.countMismatch) {
            if (FeatureFlags.ENABLE_DEBUG_METRICS) {
                console.info(
                    `%c[XNET][VALIDATOR] ✅ 第${_runCount}次校验完成，双轨状态一致（${oldIds.size}设备）`,
                    "color: #22c55e;"
                );
            }
        }

        return summary;
    }

    // ─────────────────────── 公共 API ──────────────────────────────────────

    const validator = {
        /**
         * 启动双轨校验定时器。
         * @param {Function} monitorListGetter  - 返回当前 monitorList 的函数，如 () => this.monitorList
         */
        start(monitorListGetter) {
            if (!FeatureFlags.ENABLE_DUAL_TRACK_VALIDATION) return;
            if (_timer) return; // 防止重复启动

            _getMonitorList = monitorListGetter;

            // 首次延迟5秒再开始（等待 monitorList 完成初始加载）
            setTimeout(() => {
                _runValidation();
                _timer = setInterval(_runValidation, INTERVAL_MS);
            }, 5000);

            console.info(
                `%c[XNET][VALIDATOR] 双轨一致性校验器已启动（每${INTERVAL_MS / 1000}秒比对一次）`,
                "color: #60a5fa;"
            );
        },

        /**
         * 停止校验定时器（不影响任何业务逻辑）。
         */
        stop() {
            if (_timer) {
                clearInterval(_timer);
                _timer = null;
                console.info("[XNET][VALIDATOR] 双轨校验器已停止。");
            }
            _getMonitorList = null;
        },

        /**
         * 立即执行一次校验（不等待定时器）。
         * @returns {object|null} 校验摘要
         */
        runNow() {
            return _runValidation();
        },

        /**
         * 返回最新一次校验摘要。
         */
        lastReport() {
            if (!_lastSummary) {
                console.info("[XNET][VALIDATOR] 尚未执行任何校验，请先 start() 并等待30秒。");
                return null;
            }
            console.group(`🔍 双轨校验报告（第 ${_lastSummary.runCount} 次）`);
            console.log("时间:", _lastSummary.runAt);
            console.log("旧系统设备数:", _lastSummary.oldDeviceCount);
            console.log("新系统设备数:", _lastSummary.newDeviceCount);
            console.log("数量不一致:", _lastSummary.countMismatch);
            console.log("字段不一致数:", _lastSummary.mismatches.length);
            if (_lastSummary.orphanInNew.length)   console.warn("孤立设备(仅Adapter有):", _lastSummary.orphanInNew);
            if (_lastSummary.missingInNew.length)  console.warn("缺失设备(Adapter无):",   _lastSummary.missingInNew);
            if (_lastSummary.mismatches.length)    console.table(_lastSummary.mismatches.slice(0, 20));
            console.groupEnd();
            return _lastSummary;
        },

        /**
         * 返回完整的不一致历史日志（最多50条）。
         */
        getMismatchLog() {
            return [..._mismatchLog];
        },

        /** 清空不一致历史日志。 */
        clearLog() {
            _mismatchLog.length = 0;
        },

        get runCount() { return _runCount; },
        get isRunning() { return _timer !== null; },
    };

    return validator;
}

export const DualTrackValidator = createDualTrackValidator();

// 控制台调试接口
if (typeof window !== "undefined") {
    window.__XNET_VALIDATOR__ = {
        lastReport:   () => DualTrackValidator.lastReport(),
        runNow:       () => DualTrackValidator.runNow(),
        getMismatchLog: () => DualTrackValidator.getMismatchLog(),
        stop:         () => DualTrackValidator.stop(),
        get runCount()  { return DualTrackValidator.runCount; },
        get isRunning() { return DualTrackValidator.isRunning; },
    };
}
