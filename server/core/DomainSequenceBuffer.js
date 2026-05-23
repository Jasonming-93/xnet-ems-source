/**
 * DomainSequenceBuffer.js
 * ============================================================
 * X-NET EMS — 领域事件版本戳滚动缓冲区 (Domain Sequence Sliding Buffer)
 *
 * 职责：
 *   - 为每个领域 (domain) 维护一个在内存中滚动的事件队列，支持断线重连对账
 *   - 防止内存无限膨胀，限制最大保留数量 (默认 1000 个事件)
 *   - 限制最大保留时间 (默认 10 分钟)，超时自动清理
 *   - 支持查询指定序列号之后的差异增量事件集 (getDeltas)
 */

const { log } = require("../../src/util");

const LIMIT = parseInt(process.env.UPTIME_KUMA_REALTIME_BUFFER_LIMIT) || 1000;
const TTL = parseInt(process.env.UPTIME_KUMA_REALTIME_WINDOW_MS) || 10 * 60 * 1000; // 10分钟

// ─── 滚动缓冲区映射：domain -> [{ eventName, payload, seq, timestamp }] ──────
const _buffers = {};

class DomainSequenceBuffer {

    /**
     * 向指定领域滚动缓冲区中追加一个事件
     *
     * @param {string} domain    - 领域名称，例如 "monitor" | "topology"
     * @param {string} eventName - 事件名称
     * @param {object} payload   - 富化后的 payload (含有 _seq, _ts 等)
     * @param {number} seq       - 序列号
     */
    static append(domain, eventName, payload, seq) {
        if (!domain) return;

        if (!_buffers[domain]) {
            _buffers[domain] = [];
        }

        const now = Date.now();
        const buffer = _buffers[domain];

        // 1. 追加新记录
        buffer.push({
            eventName,
            payload,
            seq,
            timestamp: now
        });

        // 2. 清理过期与超出 LIMIT 限制的旧数据
        const expireThreshold = now - TTL;
        let cutIndex = 0;

        // 找到第一个未过期的元素
        while (cutIndex < buffer.length && buffer[cutIndex].timestamp < expireThreshold) {
            cutIndex++;
        }

        // 进一步确保长度不超过 LIMIT
        const excess = buffer.length - cutIndex - LIMIT;
        if (excess > 0) {
            cutIndex += excess;
        }

        // 切片截取旧数据
        if (cutIndex > 0) {
            buffer.splice(0, cutIndex);
        }

        log.debug("DomainSequenceBuffer", `[append] domain='${domain}' event='${eventName}' seq=${seq} bufferSize=${buffer.length}`);
    }

    /**
     * 获取从指定 lastAckSeq 之后的增量 delta 序列。
     *
     * @param {string} domain     - 领域名称
     * @param {number} lastAckSeq - 客户端上一次确认收到的序列号
     * @param {number} currentSeq - 服务端当前最新序列号
     * @returns {Array<object>|null} 返回 delta 事件数组；若超出缓冲区窗口范围则返回 null (说明需要全量 snapshot)
     */
    static getDeltas(domain, lastAckSeq, currentSeq) {
        // 客户端已经是最新的
        if (lastAckSeq === currentSeq) {
            return [];
        }

        const buffer = _buffers[domain] || [];
        if (buffer.length === 0) {
            return null;
        }

        const minSeqInWindow = buffer[0].seq;
        const maxSeqInWindow = buffer[buffer.length - 1].seq;

        // 判断 lastAckSeq 是否处于滑动窗口区间内
        if (lastAckSeq >= minSeqInWindow && lastAckSeq <= maxSeqInWindow) {
            return buffer.filter(item => item.seq > lastAckSeq);
        }

        // 若 lastAckSeq 等于 minSeqInWindow - 1，也属于可恢复状态 (恰好是窗口的前一个元素)
        if (lastAckSeq === minSeqInWindow - 1) {
            return buffer;
        }

        log.warn("DomainSequenceBuffer", `[getDeltas] Out of window: domain='${domain}' lastAckSeq=${lastAckSeq} window=[${minSeqInWindow}, ${maxSeqInWindow}]`);
        return null; // 超出范围，通知调用方进行全量 fallback
    }

    /**
     * 清理指定或所有领域的缓冲区 (常用于测试)
     */
    static reset(domain = null) {
        if (domain) {
            _buffers[domain] = [];
        } else {
            for (const k of Object.keys(_buffers)) {
                _buffers[k] = [];
            }
        }
        log.info("DomainSequenceBuffer", `Sliding buffers reset. domain=${domain}`);
    }

    static clearAll() {
        this.reset();
    }
}

module.exports = DomainSequenceBuffer;
