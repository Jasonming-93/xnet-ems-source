/**
 * OutboxPublisher.js
 * ============================================================
 * X-NET EMS — 事务性事件发件箱（Transactional Event Outbox）FACADE
 *
 * 职责：
 *   - 保持外层调用签名不变 (enqueue, markCommitted, flush, discard)
 *   - 将状态解释与流转机制彻底降级，代理给 outbox/TransactionOutboxContract 执行
 *   - Outbox 降级为单纯的语义入口，不再承载状态机决策核心
 */

const TransactionOutboxContract = require("./outbox/TransactionOutboxContract");

class OutboxPublisher {

    /**
     * 将事件加入指定 traceId 的发件箱缓冲。
     * 在事务期间调用，替代直接 EventBus.emitAsync()。
     *
     * @param {string} event   - 标准领域事件名称
     * @param {object} payload - 事件负载（仅基本类型）
     * @param {string} traceId - 事务追踪 ID
     */
    static async enqueue(event, payload = {}, traceId) {
        return TransactionOutboxContract.handleEnqueue(event, payload, traceId);
    }

    /**
     * 事务成功提交后，标记 buffer 为 committed 状态。
     * 必须在 trx.commit() 成功后、flush() 之前调用。
     *
     * @param {string} traceId
     */
    static markCommitted(traceId) {
        TransactionOutboxContract.handleMarkCommitted(traceId);
    }

    /**
     * 事务成功提交后，清空内存缓冲区，并触发 OutboxWorker 立即处理。
     *
     * @param {string} traceId - 对应事务的 traceId
     * @returns {number} 发布的事件数量（0 若已 flushed）
     */
    static flush(traceId) {
        return TransactionOutboxContract.handleFlush(traceId);
    }

    /**
     * 事务回滚后，丢弃该 traceId 的所有缓冲事件。
     *
     * @param {string} traceId
     * @returns {number} 丢弃的事件数量（0 若 committed 后拒绝）
     */
    static discard(traceId) {
        return TransactionOutboxContract.handleDiscard(traceId);
    }

    /**
     * 查看当前缓冲区状态（用于调试 / 健康检查）
     * @returns {{ pendingTraceIds: string[], totalPending: number, queueDepth: number }}
     */
    static status() {
        return TransactionOutboxContract.getStatus();
    }
}

module.exports = OutboxPublisher;
