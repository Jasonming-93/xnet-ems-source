/**
 * DomainSequence.js
 * ============================================================
 * X-NET EMS — 领域事件版本戳（Domain Sequence Versioning）
 *
 * 职责：
 *   - 为每个领域（domain）维护单调递增的序列号
 *   - 所有 EventBus.emitAsync 自动注入 _seq / _domain / _ts / _traceId
 *   - 前端 RealtimeDedupGuard 依赖此序列号进行有序去重和乱序检测
 *
 * 解决问题：
 *   - WebSocket 消息乱序（out-of-order delta）
 *   - Stale delta 无法识别（重连后回放旧数据）
 *   - Reconnect replay storm（大量重复消息）
 *
 * 设计：
 *   - 内存递增计数器（进程重启归零，前端依赖 _ts 做跨重启识别）
 *   - 各领域独立计数，互不影响
 *   - 线程安全：Node.js 单线程，无需加锁
 */

const { log } = require("../../src/util");
const { generateTraceId } = require("../utils/generateTraceId");

// ─── 各领域序列计数器 ─────────────────────────────────────────────
const _sequences = {};

// ─── 进程启动时间戳（用于前端跨重启识别）─────────────────────────
const _processEpoch = Date.now();

class DomainSequence {

    /**
     * 获取指定领域的下一个序列号（自增后返回）
     * @param {string} domain - 领域名称，例如 "monitor" | "inventory" | "topology"
     * @returns {number}
     */
    static next(domain) {
        if (!_sequences[domain]) {
            _sequences[domain] = 0;
        }
        _sequences[domain]++;
        return _sequences[domain];
    }

    /**
     * 查看指定领域的当前序列号（不自增）
     * @param {string} domain
     * @returns {number}
     */
    static peek(domain) {
        return _sequences[domain] || 0;
    }

    /**
     * 重置指定领域序列号（仅用于测试 / 进程重启兼容）
     * @param {string} domain
     */
    static reset(domain) {
        _sequences[domain] = 0;
        log.warn("DomainSequence", `[reset] domain='${domain}' seq reset to 0`);
    }

    /**
     * 重置所有领域序列号
     */
    static resetAll() {
        for (const domain of Object.keys(_sequences)) {
            _sequences[domain] = 0;
        }
        log.warn("DomainSequence", "[resetAll] All domain sequences reset to 0");
    }

    /**
     * 返回所有领域当前序列号快照（用于调试 / 健康检查）
     * @returns {object}
     */
    static snapshot() {
        return { ..._sequences, _processEpoch };
    }

    /**
     * 构建供 EventBus payload 注入的标准版本戳字段。
     *
     * 用法：
     *   EventBus.emitAsync("monitor.monitor.deleted", {
     *     monitorId,
     *     ...DomainSequence.stamp("monitor", traceId),
     *   });
     *
     * @param {string} domain
     * @param {string} [traceId]
     * @returns {{ _domain: string, _seq: number, _ts: number, _epoch: number, _traceId: string }}
     */
    static stamp(domain, traceId = null) {
        return {
            _domain: domain,
            _seq:    DomainSequence.next(domain),
            _ts:     Date.now(),
            _epoch:  _processEpoch,
            _traceId: traceId || generateTraceId("xnet"),
        };
    }
}

module.exports = DomainSequence;
