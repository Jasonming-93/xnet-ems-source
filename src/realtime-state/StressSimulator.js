/**
 * StressSimulator.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — Phase 2 Validation：轻量压力模拟器
 *
 * 目的：
 *   在不依赖真实后端的情况下，在浏览器内部模拟高频设备状态变化，
 *   验证增量渲染机制是否稳定、是否出现 Ghost Marker / 状态回滚。
 *
 * 设计约束（严格遵守）：
 *   - 只通过 RealtimeStateAdapter.updateDevice() 注入模拟事件
 *   - 不修改 Vue 的 this.monitorList（不污染真实状态）
 *   - 不发出真实 WebSocket 消息
 *   - 受 ENABLE_SIMULATION_MODE Flag 严格控制
 *   - 只在 NODE_ENV=development 下可启动
 *   - 随时可 stop()，不影响系统运行
 *
 * 使用方式（控制台，登录后）：
 *   window.__XNET_FLAGS__.ENABLE_SIMULATION_MODE = true
 *   window.__XNET_FLAGS__.ENABLE_RT_STATE_ADAPTER = true
 *   window.__XNET_FLAGS__.ENABLE_INCREMENTAL_MAP_RENDER = true
 *   window.__XNET_SIM__.start({ intervalMs: 500, deviceCount: 10 })
 *   window.__XNET_SIM__.stop()
 *   window.__XNET_SIM__.status()
 *
 * @module StressSimulator
 * @version 1.0.0 — Phase 2 Validation (Dev Only)
 */

import { FeatureFlags } from "./FeatureFlags.js";
import { RealtimeStateAdapter } from "./RealtimeStateAdapter.js";
import { DebugMetrics } from "./DebugMetrics.js";

// ─── 生产环境保护：直接导出空壳，禁止非开发环境运行 ──────────────────────────
const isDev = typeof process !== "undefined"
    ? process.env.NODE_ENV === "development"
    : (typeof window !== "undefined" && window.location?.port === "3001");

function createStressSimulator() {
    let _timer       = null;
    let _simCount    = 0;
    let _deviceIds   = [];    // 参与模拟的设备 ID 列表（从 RealtimeStateAdapter 中采样）
    let _config      = { intervalMs: 1000, deviceCount: 5 };

    // 可能出现的模拟状态（0=Down, 1=Up, 2=Pending, 3=Maintenance）
    const STATUS_VALUES = [0, 1, 1, 1, 2]; // 权重：Up 概率更高，接近真实分布

    function _randomStatus() {
        return STATUS_VALUES[Math.floor(Math.random() * STATUS_VALUES.length)];
    }

    function _randomCoordOffset() {
        // 微小的坐标偏移（±0.001°），模拟 GPS 抖动
        return (Math.random() - 0.5) * 0.002;
    }

    function _runOneTick() {
        if (!FeatureFlags.ENABLE_SIMULATION_MODE || !FeatureFlags.ENABLE_RT_STATE_ADAPTER) return;
        if (_deviceIds.length === 0) return;

        _simCount++;
        const batchSize = Math.min(3, _deviceIds.length); // 每次模拟最多3个设备，避免刷屏

        for (let i = 0; i < batchSize; i++) {
            const id = _deviceIds[Math.floor(Math.random() * _deviceIds.length)];
            const entry = RealtimeStateAdapter.getDevice(id);
            if (!entry) continue;

            const newStatus = _randomStatus();
            const newLat    = (entry.lat || 0) + _randomCoordOffset();
            const newLng    = (entry.lng || 0) + _randomCoordOffset();

            // 只注入 Adapter，不碰 Vue monitorList（零真实状态污染）
            RealtimeStateAdapter.updateDevice(id, {
                status: newStatus,
                lat:    newLat,
                lng:    newLng,
            });
        }
    }

    const sim = {
        /**
         * 启动压力模拟。
         * @param {object} [opts]
         * @param {number} [opts.intervalMs=1000]  每次模拟的间隔（毫秒）
         * @param {number} [opts.deviceCount=5]    随机抽取参与模拟的设备数量
         */
        start(opts = {}) {
            if (!isDev) {
                console.error("❌ [StressSimulator] 仅允许在开发环境 (port 3001) 启动，禁止在生产环境使用！");
                return;
            }
            if (!FeatureFlags.ENABLE_SIMULATION_MODE) {
                console.warn("[StressSimulator] 请先开启 window.__XNET_FLAGS__.ENABLE_SIMULATION_MODE = true");
                return;
            }
            if (!FeatureFlags.ENABLE_RT_STATE_ADAPTER) {
                console.warn("[StressSimulator] 请先开启 window.__XNET_FLAGS__.ENABLE_RT_STATE_ADAPTER = true");
                return;
            }
            if (_timer) {
                console.warn("[StressSimulator] 已在运行中，请先 stop()。");
                return;
            }

            _config = { intervalMs: opts.intervalMs ?? 1000, deviceCount: opts.deviceCount ?? 5 };
            _simCount = 0;

            // 从 Adapter 缓存中随机抽取 deviceCount 个设备参与模拟
            const allIds = Object.keys(RealtimeStateAdapter.snapshot());
            if (allIds.length === 0) {
                console.warn("[StressSimulator] Adapter 缓存为空，请先登录并等待 monitorList 加载。");
                return;
            }
            _deviceIds = allIds
                .sort(() => Math.random() - 0.5)
                .slice(0, Math.min(_config.deviceCount, allIds.length));

            _timer = setInterval(_runOneTick, _config.intervalMs);

            console.info(
                `%c[StressSimulator] 🚀 压力模拟已启动\n` +
                `  · 间隔: ${_config.intervalMs}ms\n` +
                `  · 参与设备: ${_deviceIds.length} 个 [${_deviceIds.slice(0, 5).join(", ")}${_deviceIds.length > 5 ? "..." : ""}]\n` +
                `  · 注意: 仅修改 Adapter 缓存，不污染真实 monitorList`,
                "color: #f59e0b; font-weight: bold;"
            );
        },

        /** 停止模拟。 */
        stop() {
            if (_timer) {
                clearInterval(_timer);
                _timer = null;
            }
            console.info(
                `%c[StressSimulator] ⏹ 已停止。共执行 ${_simCount} 次模拟 tick。`,
                "color: #60a5fa;"
            );
            _deviceIds = [];
        },

        /** 查看当前模拟状态。 */
        status() {
            console.table({
                运行中:         _timer !== null,
                执行次数:       _simCount,
                模拟设备数:     _deviceIds.length,
                间隔:           `${_config.intervalMs}ms`,
                当前环境:       isDev ? "开发环境 ✅" : "⚠️ 非开发环境",
            });
        },

        get isRunning() { return _timer !== null; },
        get tickCount()  { return _simCount; },
    };

    return sim;
}

export const StressSimulator = createStressSimulator();

// 只在开发环境挂载到 window
if (typeof window !== "undefined" && isDev) {
    window.__XNET_SIM__ = {
        start:  (opts) => StressSimulator.start(opts),
        stop:   () => StressSimulator.stop(),
        status: () => StressSimulator.status(),
        get isRunning() { return StressSimulator.isRunning; },
        get tickCount()  { return StressSimulator.tickCount; },
    };
}
