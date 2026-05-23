/**
 * EventContract.js
 * ============================================================
 * X-NET EMS — 事件协议层 (Event Contract Layer)
 *
 * 职责：
 *   - 将 EventBus 输出统一收敛为 EventContract
 *   - 明确区分 Domain Event, System Event, Transport Event 的包装
 *   - 作为纯粹的"包装层"，不改变任何事件的内容本身
 *   - 将 Identity Resolver 生成的标识注入最终的 Payload 中
 */

const EventIdentityResolver = require("./EventIdentityResolver");

class EventContract {
    /**
     * 将原始 payload 包装为标准的事件通信对象
     * 自动判定事件的业务归属并注入系统级追溯元数据
     *
     * @param {string} eventName - 事件名
     * @param {object} payload - 原始 payload
     * @param {string} [traceId] - 事务 traceId
     * @returns {object} - 符合契约的 Enriched Payload
     */
    static wrap(eventName, payload = {}, traceId = null) {
        const identity = EventIdentityResolver.resolveIdentity(payload, traceId);

        // 明确区分事件类型语义 (Domain / System / Transport)
        let eventType = "system";
        if (eventName.startsWith("monitor.") || eventName.startsWith("inventory.")) {
            eventType = "domain";
        } else if (eventName.startsWith("transport.") || eventName.startsWith("redis.")) {
            eventType = "transport";
        }

        return {
            ...payload,                 // 保留原始所有字段，不改变业务内容
            _type:      eventType,      // [NEW] 契约分类标示
            _traceId:   identity.traceId,
            _seq:       identity.seq,
            _epoch:     identity.epoch,
            _nodeId:    identity.nodeId,
            _emittedAt: Date.now()
        };
    }
}

module.exports = EventContract;
