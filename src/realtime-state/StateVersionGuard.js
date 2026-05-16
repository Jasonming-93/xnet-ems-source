/**
 * StateVersionGuard.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — Phase 4: State Rollback Protection
 *
 * 职责：
 *   - 为每个 device 维护当前已应用的最新状态时间戳/版本
 *   - 拦截并拒绝过期的（stale）delta 更新或全量更新，防止状态回滚 (Rollback)
 *   - 重连时，保护已经收到过新 delta 的设备，不被旧的 snapshot 覆盖
 *
 * @module StateVersionGuard
 */

function createStateVersionGuard() {
    // Map<deviceId, { lastUpdateTs: number }>
    const _versions = new Map();
    let _rollbackDrops = 0;

    return {
        /**
         * 尝试应用更新。
         * 如果传入的时间戳早于已知最新时间戳，返回 false (拦截)。
         * @param {string|number} deviceId 
         * @param {number} timestamp - 该次更新的业务发生时间或到达时间
         * @returns {boolean} true=允许更新, false=拦截回滚
         */
        canUpdate(deviceId, timestamp) {
            const id = String(deviceId);
            const current = _versions.get(id);

            // 如果没有时间戳（如系统刚启动或旧版消息），默认放行并记录当前时间
            const ts = timestamp || Date.now();

            if (current && ts < current.lastUpdateTs) {
                // 发生回滚尝试！
                _rollbackDrops++;
                console.warn(`[StateVersionGuard] 拦截状态回滚: device=${id}, oldTs=${ts}, currentTs=${current.lastUpdateTs}`);
                return false;
            }

            _versions.set(id, { lastUpdateTs: ts });
            return true;
        },

        /**
         * 强制刷新最新时间戳（例如用户手动强刷）
         */
        forceUpdate(deviceId, timestamp) {
            _versions.set(String(deviceId), { lastUpdateTs: timestamp || Date.now() });
        },

        reset() {
            _versions.clear();
            _rollbackDrops = 0;
        },

        get stats() {
            return {
                trackedDevices: _versions.size,
                rollbackDrops: _rollbackDrops,
            };
        }
    };
}

export const StateVersionGuard = createStateVersionGuard();
