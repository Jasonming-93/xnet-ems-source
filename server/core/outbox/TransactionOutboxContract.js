/**
 * TransactionOutboxContract.js
 * ============================================================
 * X-NET EMS — 发件箱状态解释与控制层
 *
 * 职责：
 *   - 从 OutboxPublisher 中接管状态解释机逻辑
 *   - 处理 enqueue、commit、flush、discard 的状态变迁
 *   - 判定状态流转的合法性（例如拒绝重复 flush、拒绝丢弃已提交的 buffer）
 */

const { log } = require("../../../src/util");
const OutboxBuffer = require("./OutboxBuffer");
const OutboxWorker = require("../OutboxWorker");
const OutboxRepository = require("../../repositories/OutboxRepository");
const { generateTraceId } = require("../../utils/generateTraceId");

class TransactionOutboxContract {
    static async handleEnqueue(event, payload, traceId) {
        if (!traceId) {
            log.warn("OutboxPublisher", `[enqueue] event='${event}' has no traceId — using fallback`);
            traceId = generateTraceId("outbox");
        }

        if (!OutboxBuffer.has(traceId)) {
            OutboxBuffer.set(traceId, {
                createdAt: Date.now(),
                events: [],
                committed: false,
                flushed: false,
            });
            log.debug("OutboxPublisher", `[OUTBOX_BUFFER_CREATED] traceId=${traceId}`);
        }

        OutboxBuffer.get(traceId).events.push({
            event,
            payload,
            enqueuedAt: Date.now(),
        });

        try {
            await OutboxRepository.enqueue(event, payload, traceId);
        } catch (e) {
            log.error("OutboxPublisher", `[enqueue] Failed to write event_outbox: ${e.message}`);
            throw e;
        }
    }

    static handleMarkCommitted(traceId) {
        if (!traceId || !OutboxBuffer.has(traceId)) {
            log.warn("OutboxPublisher", `[markCommitted] traceId=${traceId} not found in buffer — no-op`);
            return;
        }
        const entry = OutboxBuffer.get(traceId);
        entry.committed = true;
        log.info("OutboxPublisher", `[OUTBOX_MARK_COMMITTED] traceId=${traceId} events=${entry.events.length}`);
    }

    static handleFlush(traceId) {
        if (!traceId || !OutboxBuffer.has(traceId)) {
            return 0;
        }

        const entry = OutboxBuffer.get(traceId);

        if (entry.flushed) {
            log.warn("OutboxPublisher",
                `[OUTBOX_FLUSH_SKIPPED_ALREADY_FLUSHED] traceId=${traceId} — duplicate flush ignored`);
            return 0;
        }

        const count = entry.events.length;
        entry.flushed = true;
        OutboxBuffer.delete(traceId);

        OutboxWorker.flushBatch().catch((e) => {
            log.error("OutboxPublisher", `[flush] OutboxWorker.flushBatch failed: ${e.message}`);
        });

        log.info("OutboxPublisher",
            `[OUTBOX_FLUSHED] traceId=${traceId} events=${count} triggered worker`);
        return count;
    }

    static handleDiscard(traceId) {
        if (!traceId || !OutboxBuffer.has(traceId)) return 0;

        const entry = OutboxBuffer.get(traceId);

        if (entry.committed) {
            log.error("OutboxPublisher",
                `[OUTBOX_DISCARD_REJECTED] traceId=${traceId} — buffer is already committed, ` +
                `discard refused to prevent cross-transaction corruption`);
            return 0;
        }

        const count = entry.events.length;
        OutboxBuffer.delete(traceId);
        log.warn("OutboxPublisher",
            `[OUTBOX_DISCARDED] traceId=${traceId} events=${count} (transaction rolled back)`);
        return count;
    }

    static getStatus() {
        let total = 0;
        for (const entry of OutboxBuffer.values()) {
            total += entry.events.length;
        }
        return {
            pendingTraceIds: OutboxBuffer.keys(),
            totalPending: total,
            queueDepth: OutboxBuffer.size,
        };
    }
}

module.exports = TransactionOutboxContract;
