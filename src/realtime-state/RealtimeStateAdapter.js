/**
 * RealtimeStateAdapter.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — 稳定化重构第一阶段：实时状态适配器（旁路观察层）
 *
 * 架构角色（Strangler Pattern — Phase 1：旁路观察）：
 *
 *   WebSocket 事件
 *       ↓
 *   socket.js（旧逻辑，继续运行，不修改）
 *       ↓
 *   this.monitorList（Vue 响应式，继续保留）
 *       ↓ (新增旁路，不影响旧逻辑)
 *   RealtimeStateAdapter（非 Vue 响应式缓存 + 事件分发）
 *       ↓
 *   GeoMap.vue（未来增量渲染的订阅端）
 *
 * 当前阶段（Phase 1）：
 *   - 仅做"旁路观察"：缓存最新状态，分发细粒度事件
 *   - 不接管 socket.js 的数据流
 *   - 不影响现有 Vue 响应式机制
 *   - 不做 GeoMap 的渲染决策
 *
 * 受 ENABLE_RT_STATE_ADAPTER Feature Flag 控制：
 *   - Flag OFF: 所有方法均为 no-op（不引入任何副作用）
 *   - Flag ON:  启动旁路观察，分发增量事件
 *
 * @module RealtimeStateAdapter
 * @version 1.0.0 — Phase 1 Stabilization (Side-car Observer)
 */

import { FeatureFlags } from "./FeatureFlags.js";
import { DebugMetrics } from "./DebugMetrics.js";

// ─────────────────────────────────────────────────────────────────────────────
// 事件常量（向全局 CustomEvent 广播时使用的事件名）
// ─────────────────────────────────────────────────────────────────────────────
export const XNET_EVENTS = {
    DEVICE_UPDATED:   "xnet:device-updated",    // 设备任意字段变化（全量 diff 后）
    STATUS_CHANGED:   "xnet:status-changed",    // 设备心跳状态变化
    POSITION_CHANGED: "xnet:position-changed",  // 设备坐标变化
    CABLE_UPDATED:    "xnet:cable-updated",      // 设备线缆路径变化
};

// ─────────────────────────────────────────────────────────────────────────────
// 内部工具：安全浅比较（用于检测状态变化，避免不必要的事件分发）
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 检测两个状态对象之间"关键字段"是否发生变化。
 * 仅比较 Render 层关心的字段，避免全对象 deep-equal 的 GC 压力。
 * @param {object|null} prev 
 * @param {object} next 
 * @returns {{ statusChanged: boolean, positionChanged: boolean, cableChanged: boolean }}
 */
function detectChanges(prev, next) {
    if (!prev) {
        // 全新设备
        return { statusChanged: true, positionChanged: true, cableChanged: true };
    }
    return {
        statusChanged:   prev.status !== next.status,
        positionChanged: prev.lat !== next.lat || prev.lng !== next.lng,
        cableChanged:    prev.cablePath !== next.cablePath,
    };
}

// ─────────────────────────────────────────────────────────────────────────────
// 创建 RealtimeStateAdapter 单例
// ─────────────────────────────────────────────────────────────────────────────

function createRealtimeStateAdapter() {
    /**
     * 非 Vue 响应式缓存（Plain Map）。
     * 存储最新的 device 快照（仅含渲染层关心的字段）。
     * Key: deviceId (string) → Value: { id, status, lat, lng, cablePath }
     */
    const _cache = new Map();

    /**
     * 内部事件订阅表。
     * Key: eventName (string) → Value: Set<Function>
     */
    const _handlers = new Map();

    // ─────────────────────── 内部私有方法 ───────────────────────

    /**
     * 向 window 分发细粒度 CustomEvent，并通知内部订阅者。
     * GeoMap.vue 中的增量渲染监听的就是这些事件。
     * @param {string} eventName 
     * @param {object} payload 
     */
    function _dispatch(eventName, payload) {
        // 1. 内部订阅者通知
        const subs = _handlers.get(eventName);
        if (subs) {
            subs.forEach(fn => {
                try { fn(payload); } catch (e) {
                    console.error(`[RealtimeStateAdapter] Handler error on "${eventName}":`, e);
                }
            });
        }

        // 2. 向 window 广播 CustomEvent（GeoMap.vue 通过 addEventListener 监听）
        if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent(eventName, { detail: payload }));
        }
    }

    // ─────────────────────── 公共 API ───────────────────────────

    const adapter = {
        /**
         * 接收一个设备的更新（从 socket.js 旁路调用）。
         * 比较缓存，找出变化字段，分发细粒度事件。
         *
         * @param {string|number} deviceId  - monitor ID
         * @param {object} partial          - 包含最新状态的字段（可以是部分字段）
         *   必须包含的字段用于变化检测: status, lat, lng, cablePath
         */
        updateDevice(deviceId, partial) {
            if (!FeatureFlags.ENABLE_RT_STATE_ADAPTER) return;

            const id = String(deviceId);
            const prev = _cache.get(id) || null;

            // 构建新的缓存项（仅存渲染层需要的字段，避免缓存整个 monitorList 项造成内存翻倍）
            const next = {
                id,
                status:    partial.status    ?? prev?.status,
                lat:       partial.lat       ?? prev?.lat,
                lng:       partial.lng       ?? prev?.lng,
                cablePath: partial.cablePath ?? prev?.cablePath,
            };

            // 写入缓存（覆盖旧值，浅写，无深拷贝）
            _cache.set(id, next);

            // 检测变化并分发事件
            const changes = detectChanges(prev, next);

            if (changes.positionChanged) {
                _dispatch(XNET_EVENTS.POSITION_CHANGED, { deviceId: id, lat: next.lat, lng: next.lng });
            }
            if (changes.statusChanged) {
                _dispatch(XNET_EVENTS.STATUS_CHANGED, { deviceId: id, status: next.status });
            }
            if (changes.cableChanged && next.cablePath !== undefined) {
                _dispatch(XNET_EVENTS.CABLE_UPDATED, { deviceId: id, cablePath: next.cablePath });
            }
            // 综合事件（任何字段变化都触发）
            if (changes.positionChanged || changes.statusChanged || changes.cableChanged) {
                _dispatch(XNET_EVENTS.DEVICE_UPDATED, { deviceId: id, device: next });
                DebugMetrics.recordIncrementalUpdate();
            }
        },

        /**
         * 批量注入设备列表（reconnect 后全量 Snapshot 到达时调用）。
         * 与 updateDevice 逐个比对不同，此操作先清空缓存再批量填充。
         *
         * @param {object} monitorListMap - 格式: { [monitorId]: monitorObject }
         */
        hydrate(monitorListMap) {
            if (!FeatureFlags.ENABLE_RT_STATE_ADAPTER) return;
            _cache.clear();
            for (const [id, m] of Object.entries(monitorListMap)) {
                _cache.set(String(id), {
                    id: String(id),
                    status:    m.status,
                    lat:       m.lat       ?? m.latitude,
                    lng:       m.lng       ?? m.longitude,
                    cablePath: m.cablePath ?? [],
                });
            }
        },

        /**
         * 获取某个设备的缓存状态快照。
         * @param {string|number} deviceId 
         * @returns {object|null}
         */
        getDevice(deviceId) {
            if (!FeatureFlags.ENABLE_RT_STATE_ADAPTER) return null;
            return _cache.get(String(deviceId)) || null;
        },

        /**
         * 订阅内部事件。
         * 推荐使用 XNET_EVENTS 常量引用事件名。
         *
         * @param {string}   eventName 
         * @param {Function} handler 
         */
        subscribe(eventName, handler) {
            if (!_handlers.has(eventName)) {
                _handlers.set(eventName, new Set());
            }
            _handlers.get(eventName).add(handler);
        },

        /**
         * 取消订阅事件。
         * @param {string}   eventName 
         * @param {Function} handler 
         */
        unsubscribe(eventName, handler) {
            const subs = _handlers.get(eventName);
            if (subs) {
                subs.delete(handler);
            }
        },

        /**
         * 手动向外分发一个事件（用于外部模块主动推送）。
         * @param {string} eventName 
         * @param {object} payload 
         */
        emit(eventName, payload) {
            if (!FeatureFlags.ENABLE_RT_STATE_ADAPTER) return;
            _dispatch(eventName, payload);
        },

        /**
         * 返回当前缓存的全量状态快照（普通对象）。
         * 用于调试或 Fallback 时的状态对账。
         * @returns {object} { [deviceId]: { id, status, lat, lng, cablePath } }
         */
        snapshot() {
            const result = {};
            _cache.forEach((v, k) => { result[k] = { ...v }; });
            return result;
        },

        /**
         * 清空缓存（断线重连或注销时调用）。
         * 不影响任何外部 Vue 响应式状态。
         */
        clear() {
            _cache.clear();
        },

        /**
         * 返回当前缓存的设备总数（用于 Debug）
         * @returns {number}
         */
        get size() {
            return _cache.size;
        },
    };

    return adapter;
}

// 单例导出
export const RealtimeStateAdapter = createRealtimeStateAdapter();

// 挂载到 window，方便控制台调试
if (typeof window !== "undefined") {
    window.__XNET_RT__ = {
        get size() { return RealtimeStateAdapter.size; },
        snapshot: () => RealtimeStateAdapter.snapshot(),
        getDevice: (id) => RealtimeStateAdapter.getDevice(id),
    };
}
