/**
 * EventIdentityResolver.js
 * ============================================================
 * X-NET EMS — 事件标识与序列生成器 (Event Identity Resolver)
 *
 * 职责：
 *   - 统一管理和解释 traceId、epoch、seq 以及 nodeId 等分布式时序与追踪语义
 *   - 作为 EventBus 和分布式锁定的全局时钟/序列单点提供者
 *   - 保证进程级唯一性与递增性
 */

const { generateTraceId } = require("../../utils/generateTraceId");

// 全局本地序列号（递增器）
let _eventSeq = 0;

// [B0-5] 分布式顺序保护元数据
const _processEpoch = Date.now();
const _nodeId = process.env.NODE_APP_INSTANCE || process.pid || Math.random().toString(36).slice(2, 8);

class EventIdentityResolver {
    /**
     * 解析并生成统一的事件标识元数据
     * @param {object} payload - 原始业务 payload (可能包含预设的 _seq 等)
     * @param {string} [traceId] - 上游传入的事务 traceId
     * @returns {{ traceId: string, seq: number, epoch: number, nodeId: string }}
     */
    static resolveIdentity(payload = {}, traceId = null) {
        _eventSeq++;
        return {
            traceId: traceId || generateTraceId("xnet"),
            seq:     payload._seq || _eventSeq,
            epoch:   payload._epoch || _processEpoch,
            nodeId:  payload._nodeId || _nodeId
        };
    }

    /**
     * 获取当前的内部全局序列号
     */
    static get currentSeq() {
        return _eventSeq;
    }
}

module.exports = EventIdentityResolver;
