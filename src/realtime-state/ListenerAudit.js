/**
 * ListenerAudit.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — Phase 4: Listener Leak Detection
 *
 * 职责：
 *   - 拦截或检查 Vue 和 Window 对象上的事件监听器数量
 *   - 检测 socket.js 中的 socket.on 是否重复注册
 *   - 检测重连期间是否引发 Listener 激增
 *
 * @module ListenerAudit
 */

function createListenerAudit() {
    const _eventCounts = new Map();
    let _socketInstance = null;

    return {
        /**
         * 劫持/审计 socket 实例的 on 方法
         * @param {object} socket 
         */
        auditSocket(socket) {
            if (!socket || _socketInstance === socket) return;
            _socketInstance = socket;

            const originalOn = socket.on;
            socket.on = function(event, callback) {
                const count = (_eventCounts.get(event) || 0) + 1;
                _eventCounts.set(event, count);

                if (count > 2) {
                    console.warn(`[ListenerAudit] ⚠️ 警告: Socket 事件 '${event}' 绑定了 ${count} 次！可能存在 Listener 泄漏。`);
                }

                return originalOn.call(this, event, callback);
            };

            const originalOff = socket.off;
            socket.off = function(event, callback) {
                const count = (_eventCounts.get(event) || 0) - 1;
                if (count >= 0) {
                    _eventCounts.set(event, count);
                }
                return originalOff.call(this, event, callback);
            };
        },

        get stats() {
            const counts = {};
            _eventCounts.forEach((v, k) => counts[k] = v);
            return counts;
        }
    };
}

export const ListenerAudit = createListenerAudit();
