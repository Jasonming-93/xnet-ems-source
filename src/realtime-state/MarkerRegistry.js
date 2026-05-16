/**
 * MarkerRegistry.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — 稳定化重构第一阶段：Marker 注册表
 *
 * 职责：
 *   - 维护 deviceId → Marker 实例 的稳定映射
 *   - 避免因全量 updateMarkers() 反复销毁/重建 DOM 或 Canvas 元素
 *   - 为增量渲染提供"精准查找"能力：只操作变化的那一个 Marker
 *   - 支持重连后的 Marker 复用（而非全图重建）
 *   - 支持 Fallback：全量刷新时可以 reset() 重置注册表
 *
 * 设计原则：
 *   - 非 Vue 响应式（纯 Map 数据结构）
 *   - 零依赖（不引入任何框架）
 *   - 轻量（仅维护 ID → 引用 的浅映射）
 *
 * 受 ENABLE_INCREMENTAL_MAP_RENDER Feature Flag 控制：
 *   - Flag OFF: registry 仍然维护数据（低开销），但增量更新路径不启用
 *   - Flag ON:  GeoMap.vue 可通过 registry 查找 Marker 实例进行局部重绘
 *
 * @module MarkerRegistry
 * @version 1.0.0 — Phase 1 Stabilization
 */

/**
 * MarkerEntry 结构说明（无强类型，约定即合约）：
 * {
 *   id: string,                   // deviceId (string 统一化)
 *   leafletMarker: object|null,   // Leaflet Marker 实例（DOMRenderer 模式）
 *   canvasEntry: object|null,     // Canvas 渲染器的内部对象引用（CanvasRenderer 模式）
 *   lastStatus: number|null,      // 上次渲染时的状态（用于快速 diff）
 *   lastLat: number|null,
 *   lastLng: number|null,
 *   lastCablePathHash: string,    // cablePath 的简单哈希（避免全量比对数组）
 *   version: number,              // 单调递增版本号（方便调试）
 * }
 */

function createMarkerRegistry() {
    /** @type {Map<string, object>} deviceId → MarkerEntry */
    const _registry = new Map();

    /** 版本计数器（全局，每次写入递增） */
    let _version = 0;

    /**
     * 对 cablePath 数组做简单哈希（避免全量 JSON.stringify 开销）
     * @param {Array} path 
     * @returns {string}
     */
    function _hashPath(path) {
        if (!Array.isArray(path) || path.length === 0) return "[]";
        // 取首尾两个点 + 长度，作为轻量指纹
        return `${path.length}:${path[0]}:${path[path.length - 1]}`;
    }

    const registry = {
        /**
         * 注册或更新一个 Marker 条目。
         * 若该 deviceId 已存在，则合并更新（不重建）。
         *
         * @param {string|number} deviceId 
         * @param {object} fields - 需要写入的字段（Partial MarkerEntry）
         * @returns {object} 当前 MarkerEntry
         */
        register(deviceId, fields = {}) {
            const id = String(deviceId);
            const prev = _registry.get(id) || {
                id,
                leafletMarker: null,
                canvasEntry: null,
                lastStatus: null,
                lastLat: null,
                lastLng: null,
                lastCablePathHash: "[]",
                version: 0,
            };

            const next = {
                ...prev,
                ...fields,
                id,
                version: ++_version,
            };

            // 如果提供了 cablePath，计算并存储哈希
            if ("cablePath" in fields) {
                next.lastCablePathHash = _hashPath(fields.cablePath);
                delete next.cablePath; // 不在 registry 中存原始数组
            }

            _registry.set(id, next);
            return next;
        },

        /**
         * 获取某设备的 MarkerEntry。
         * @param {string|number} deviceId 
         * @returns {object|null}
         */
        get(deviceId) {
            return _registry.get(String(deviceId)) || null;
        },

        /**
         * 判断某设备的状态/位置是否发生了可见变化（需要重绘）。
         * 
         * @param {string|number} deviceId 
         * @param {object} newState - { status, lat, lng, cablePath }
         * @returns {{ needsUpdate: boolean, statusChanged: boolean, positionChanged: boolean, cableChanged: boolean }}
         */
        needsUpdate(deviceId, newState) {
            const entry = _registry.get(String(deviceId));
            if (!entry) {
                return { needsUpdate: true, statusChanged: true, positionChanged: true, cableChanged: true };
            }

            const statusChanged   = entry.lastStatus !== newState.status;
            const positionChanged = entry.lastLat !== newState.lat || entry.lastLng !== newState.lng;
            const newHash         = _hashPath(newState.cablePath);
            const cableChanged    = entry.lastCablePathHash !== newHash;

            return {
                needsUpdate: statusChanged || positionChanged || cableChanged,
                statusChanged,
                positionChanged,
                cableChanged,
            };
        },

        /**
         * 更新设备的最后渲染状态（渲染完成后调用，用于下次 diff）。
         * @param {string|number} deviceId 
         * @param {object} renderedState - { status, lat, lng, cablePath }
         */
        markRendered(deviceId, renderedState) {
            const id = String(deviceId);
            const entry = _registry.get(id);
            if (!entry) return;

            entry.lastStatus = renderedState.status;
            entry.lastLat    = renderedState.lat;
            entry.lastLng    = renderedState.lng;
            entry.lastCablePathHash = _hashPath(renderedState.cablePath);
            entry.version = ++_version;
        },

        /**
         * 移除某设备的 Marker 条目（设备被删除时调用）。
         * @param {string|number} deviceId 
         */
        remove(deviceId) {
            _registry.delete(String(deviceId));
        },

        /**
         * 重置整个注册表（全量刷新 Fallback 时调用）。
         * 注意：这只清空元数据，不销毁 Leaflet Marker 实例（由调用方负责清理地图层）。
         */
        reset() {
            _registry.clear();
            _version = 0;
        },

        /**
         * 遍历所有已注册的条目。
         * @param {Function} fn - (entry, deviceId) => void
         */
        forEach(fn) {
            _registry.forEach((entry, id) => fn(entry, id));
        },

        /**
         * 返回当前注册的设备总数。
         * @returns {number}
         */
        get size() {
            return _registry.size;
        },

        /**
         * 返回所有已注册的 deviceId 数组。
         * @returns {string[]}
         */
        ids() {
            return [..._registry.keys()];
        },

        /**
         * 调试用：输出格式化的注册表快照。
         */
        debug() {
            console.group(`🗂  MarkerRegistry (${_registry.size} devices)`);
            _registry.forEach((entry, id) => {
                console.log(`  [${id}] status=${entry.lastStatus} lat=${entry.lastLat} lng=${entry.lastLng} v=${entry.version}`);
            });
            console.groupEnd();
        },
    };

    return registry;
}

export const MarkerRegistry = createMarkerRegistry();

// 暴露给控制台，方便调试
if (typeof window !== "undefined") {
    window.__XNET_REGISTRY__ = {
        get size() { return MarkerRegistry.size; },
        debug: () => MarkerRegistry.debug(),
        ids:   () => MarkerRegistry.ids(),
    };
}
