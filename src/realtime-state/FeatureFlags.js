/**
 * FeatureFlags.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — 稳定化重构第一阶段：特性开关
 *
 * 职责：
 *   - 所有新整改逻辑必须受 Feature Flag 控制
 *   - 默认全部关闭 (OFF)，保持100%旧行为
 *   - 支持运行时热切换（无需刷新页面）
 *   - 支持一键回滚
 *
 * 使用方式（控制台切换）：
 *   window.__XNET_FLAGS__.ENABLE_RT_STATE_ADAPTER = true
 *   window.__XNET_FLAGS__.ENABLE_INCREMENTAL_MAP_RENDER = true
 *   window.__XNET_FLAGS__.ENABLE_WS_DELTA_RECOVERY = true
 *
 * 生产回滚：
 *   window.__XNET_FLAGS__.reset()  // 全部关闭，恢复旧行为
 *
 * @module FeatureFlags
 * @version 1.0.0 — Phase 1 Stabilization
 */

const _defaults = {
    /**
     * 控制是否启用 RealtimeStateAdapter 旁路缓存层。
     * OFF (false): socket.js 直接操作 this.monitorList（旧行为，100%兼容）
     * ON  (true):  事件同时流入 RealtimeStateAdapter，作为旁路观察
     */
    ENABLE_RT_STATE_ADAPTER: false,

    /**
     * 控制 GeoMap.vue 是否启用增量渲染（单点更新 Marker）。
     * OFF (false): 沿用 watch(monitors) → 全量 updateMarkers()（旧行为）
     * ON  (true):  监听细粒度事件，仅更新变动的 Marker；旧全量刷新保留为 Fallback
     */
    ENABLE_INCREMENTAL_MAP_RENDER: false,

    /**
     * 控制重连时是否尝试增量 Delta 恢复（而非全量 Snapshot 下载）。
     * OFF (false): 断线重连后清空 monitorList 并请求全量 Snapshot（旧行为）
     * ON  (true):  携带 last_sync_timestamp 请求增量 Delta；失败时自动降级为全量
     */
    ENABLE_WS_DELTA_RECOVERY: false,

    /**
     * 控制是否启用 Debug Metrics 窗口对象。
     * OFF (false): window.__XNET_DEBUG__ 不被填充
     * ON  (true):  window.__XNET_DEBUG__ 实时统计各项性能指标
     */
    ENABLE_DEBUG_METRICS: false,

    // ─── Phase 2: Validation Flags ──────────────────────────────────────────────

    /**
     * 双轨一致性校验：每30秒后台比对 monitorList 与 RealtimeStateAdapter。
     * OFF: 不进行任何校验（默认，零开销）
     * ON:  仅输出 console.warn("[XNET][STATE_MISMATCH]")，不修改数据，不影响业务。
     * 注意: ENABLE_RT_STATE_ADAPTER 需同时为 true 才有比对意义。
     */
    ENABLE_DUAL_TRACK_VALIDATION: false,

    /**
     * 轻量压力模拟（仅用于本地开发验证，禁止生产启用）。
     * ON: 在浏览器内部模拟高频设备状态变化，验证增量渲染稳定性。
     */
    ENABLE_SIMULATION_MODE: false,
};

/**
 * 创建运行时可变的 Flag 代理对象。
 * 使用 Proxy 使 window.__XNET_FLAGS__ 的属性变更可被拦截与校验。
 */
function createFlagsProxy(defaults) {
    const store = { ...defaults };

    return new Proxy(store, {
        get(target, key) {
            if (key === "reset") {
                return () => {
                    Object.assign(target, defaults);
                    console.info("[X-NET EMS] 所有 Feature Flags 已重置为默认值（全部 OFF），旧行为完全恢复。");
                };
            }
            if (key === "status") {
                return () => console.table({ ...target });
            }
            return target[key];
        },
        set(target, key, value) {
            if (!(key in defaults)) {
                console.warn(`[X-NET EMS] 未知 Feature Flag: "${key}"，忽略。`);
                return true;
            }
            const prev = target[key];
            target[key] = Boolean(value);
            console.info(
                `[X-NET EMS] Feature Flag [${key}]: ${prev} → ${target[key]}` +
                (target[key] ? " ✅ 新逻辑激活" : " ⬅️  已回退到旧逻辑")
            );
            return true;
        },
    });
}

export const FeatureFlags = createFlagsProxy(_defaults);

// 挂载到 window，支持控制台运行时操作
if (typeof window !== "undefined") {
    window.__XNET_FLAGS__ = FeatureFlags;
}
