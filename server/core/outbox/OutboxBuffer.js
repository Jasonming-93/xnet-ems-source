/**
 * OutboxBuffer.js
 * ============================================================
 * X-NET EMS — 进程内发件箱缓冲（纯容器层）
 *
 * 职责：
 *   - 仅作为内存状态存储容器
 *   - 剥离了原本在 OutboxPublisher 中的状态解释与生命周期管理逻辑
 */

// 进程内事件缓冲队列
// key: traceId
// value: { createdAt: number, events: Array, committed: boolean, flushed: boolean }
const _buffer = new Map();

class OutboxBuffer {
    static get(traceId) {
        return _buffer.get(traceId);
    }

    static set(traceId, entry) {
        _buffer.set(traceId, entry);
    }

    static has(traceId) {
        return _buffer.has(traceId);
    }

    static delete(traceId) {
        _buffer.delete(traceId);
    }

    static values() {
        return _buffer.values();
    }

    static keys() {
        return [..._buffer.keys()];
    }

    static get size() {
        return _buffer.size;
    }
}

module.exports = OutboxBuffer;
