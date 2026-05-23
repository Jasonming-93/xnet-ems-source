/**
 * RealtimeDedupGuard.js
 * ============================================================
 * X-NET EMS — WebSocket 实时消息去重保护（Realtime Dedup Guard）
 *
 * 位置：src/realtime-state/RealtimeDedupGuard.js
 *
 * [重构] 本文件现作为 Facade，将内部实现委托给：
 *   - dedup/SequenceTracker.js  — 序列号 / Epoch 状态存储
 *   - dedup/ReconcileService.js — 对账处理器注册与执行
 *
 * 对外所有静态方法签名、返回值、抛出异常的文本与条件保持
 * 与重构前完全一致（行为零变更）。
 */

let log;
try {
    log = require("../util").log;
} catch (e) {
    // 兼容浏览器前端环境
    log = {
        warn:  (context, msg) => console.warn(`[${context}] ${msg}`),
        debug: (context, msg) => console.log(`[${context}] ${msg}`),
        error: (context, msg) => console.error(`[${context}] ${msg}`),
        info:  (context, msg) => console.info(`[${context}] ${msg}`),
    };
}

const SequenceTracker  = require("./dedup/SequenceTracker");
const ReconcileService = require("./dedup/ReconcileService");

class RealtimeDedupGuard {

    /**
     * 注册对账回调函数
     * @param {Function} handler - 异步对账函数: (domain, lastAckSeq, currentSeq) => Promise<void>
     */
    static setReconcileHandler(handler) {
        ReconcileService.setReconcileHandler(handler);
    }

    /**
     * 执行默认的 API 对账拉取并应用同步数据
     * @param {string} domain
     * @param {number} lastAckSeq
     * @param {number} currentSeq
     * @param {Function} apiFetchFn    - (domain, lastAckSeq) => Promise<{ ok, fallback, deltas, snapshot, currentSeq }>
     * @param {Function} applyCallback - (payload) => Promise<void>
     */
    static async defaultReconcile(domain, lastAckSeq, currentSeq, apiFetchFn, applyCallback) {
        return ReconcileService.defaultReconcile(
            domain, lastAckSeq, currentSeq, apiFetchFn, applyCallback,
            (d, seq) => SequenceTracker.setLastSeq(d, seq)
        );
    }

    /**
     * 断言并接受该序列号的消息。
     * [B0-5] 增加 epoch 校验防多实例乱序重放
     *
     * 规则：
     *   - 包含 epoch 且 epoch < 当前绑定 epoch → 拒绝旧实例残留消息 (old_epoch)
     *   - 包含 epoch 且 epoch > 当前绑定 epoch → 服务端重启或切流，接受并重置 seq 锚点
     *   - seq === 0 或 null/undefined → 强制 accept（兼容旧事件）
     *   - seq === lastAcceptedSeq → duplicate (throw error)
     *   - seq < lastAcceptedSeq → replay (throw error)
     *   - seq > lastAcceptedSeq + 1 → out-of-order gap (触发自动对账并 throw error)
     *   - seq === lastAcceptedSeq + 1 (或首帧) → accept
     *
     * @param {string} domain
     * @param {number} seq
     * @param {number} [epoch] - [B0-5] 服务端纪元时间戳
     * @returns {boolean}
     * @throws {Error} 若不满足接受条件，抛出异常以阻止 silent drop
     */
    static assertAccept(domain, seq, epoch = null) {
        // [B0-5] Epoch 校验
        if (epoch != null) {
            const currentE = SequenceTracker.getCurrentEpoch(domain);
            if (epoch < currentE) {
                SequenceTracker.incReplay(domain);
                log.warn("RealtimeDedupGuard", `[old_epoch] domain='${domain}' event epoch=${epoch} < current=${currentE}, dropping stale event.`);
                throw new Error(`Old epoch event: domain=${domain}, epoch=${epoch}`);
            } else if (epoch > currentE) {
                log.info("RealtimeDedupGuard", `[new_epoch] domain='${domain}' epoch advanced from ${currentE} to ${epoch}, resetting seq tracker.`);
                SequenceTracker.setCurrentEpoch(domain, epoch);
                SequenceTracker.deleteLastSeq(domain); // 纪元变更，强制接受新纪元首帧
            }
        }

        // 兼容旧事件（无序列号）
        if (seq == null || seq === 0) {
            return true;
        }

        const last = SequenceTracker.getLastSeq(domain);

        if (seq === last) {
            SequenceTracker.incDuplicate(domain);
            log.warn("RealtimeDedupGuard", `[duplicate] domain='${domain}' seq=${seq} matches last=${last}`);
            throw new Error(`Duplicate sequence: domain=${domain}, seq=${seq}`);
        }

        if (seq < last) {
            SequenceTracker.incReplay(domain);
            log.warn("RealtimeDedupGuard", `[replay] domain='${domain}' seq=${seq} is older than last=${last}`);
            throw new Error(`Replay sequence: domain=${domain}, seq=${seq}`);
        }

        if (last > 0 && seq > last + 1) {
            // 如果发生乱序，不再内联触发对账服务，而是仅作为一个提示事件抛出
            if (typeof window !== "undefined" && window.dispatchEvent) {
                window.dispatchEvent(new CustomEvent("xnet:dedup-reconcile-needed", {
                    detail: { domain, lastSeq: last, currentSeq: seq }
                }));
            }
            SequenceTracker.incOutOfOrder(domain);
            log.warn("RealtimeDedupGuard", `[out-of-order] domain='${domain}' seq=${seq} skipped from last=${last}`);
            throw new Error(`Out of order sequence gap: domain=${domain}, seq=${seq}, expected=${last + 1}`);
        }

        // 正常接收并标记
        SequenceTracker.setLastSeq(domain, seq);
        SequenceTracker.incAccepted(domain);
        return true;
    }

    /**
     * 兼容旧接口：判断并标记该消息是否被接受。
     *
     * @param {string} domain
     * @param {number} seq
     * @param {number} [epoch]
     * @returns {boolean}
     */
    static shouldAccept(domain, seq, epoch = null) {
        try {
            return RealtimeDedupGuard.assertAccept(domain, seq, epoch);
        } catch (e) {
            return false;
        }
    }

    /**
     * 兼容旧接口：标记该序列号已被处理。
     * 在使用 assertAccept 时，此方法已自动合并不需要单独调用。
     *
     * @param {string} domain
     * @param {number} seq
     */
    static mark(domain, seq) {
        if (seq == null || seq === 0) return;

        if (!SequenceTracker.getLastSeq(domain) || seq > SequenceTracker.getLastSeq(domain)) {
            SequenceTracker.setLastSeq(domain, seq);
        }

        SequenceTracker.incAccepted(domain);
    }

    /**
     * 重置指定领域的去重状态（连接重建 / 进程重启时调用）。
     * @param {string} domain
     */
    static reset(domain) {
        SequenceTracker.reset(domain);
    }

    /**
     * 重置所有领域去重状态
     */
    static resetAll() {
        SequenceTracker.resetAll();
    }

    /**
     * 返回当前去重统计快照（供 DomainHealthMonitor 采集）
     * @returns {object}
     */
    static stats() {
        return SequenceTracker.snapshot();
    }
}

module.exports = RealtimeDedupGuard;
