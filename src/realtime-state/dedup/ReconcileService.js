/**
 * ReconcileService.js
 * ============================================================
 * X-NET EMS — 实时对账处理器注册与执行
 *
 * 分离自 RealtimeDedupGuard.js，负责：
 *   - 对账回调注册 (setReconcileHandler)
 *   - 默认 API 对账拉取逻辑 (defaultReconcile)
 *   - 并发对账锁 (_reconciling)
 *   - 异步 gap 触发入口 (triggerIfNeeded)
 *
 * 所有行为与原 RealtimeDedupGuard 内联实现完全一致。
 */

let log;
try {
    log = require("../../util").log;
} catch (e) {
    log = {
        warn:  (ctx, msg) => console.warn(`[${ctx}] ${msg}`),
        debug: (ctx, msg) => console.log(`[${ctx}] ${msg}`),
        error: (ctx, msg) => console.error(`[${ctx}] ${msg}`),
        info:  (ctx, msg) => console.info(`[${ctx}] ${msg}`),
    };
}

// ─── 实时对账处理器 ──────────────────────────────────────────────
let _reconcileHandler = null;
const _reconciling = {};

const ReconcileService = {
    /**
     * 注册对账回调函数
     * @param {Function} handler - 异步对账函数: (domain, lastAckSeq, currentSeq) => Promise<void>
     */
    setReconcileHandler(handler) {
        _reconcileHandler = handler;
    },

    /**
     * 执行默认的 API 对账拉取并应用同步数据。
     * 行为与原 RealtimeDedupGuard.defaultReconcile 完全一致。
     *
     * @param {string}   domain
     * @param {number}   lastAckSeq
     * @param {number}   currentSeq
     * @param {Function} apiFetchFn    - (domain, lastAckSeq) => Promise<{ ok, fallback, deltas, snapshot, currentSeq }>
     * @param {Function} applyCallback - (payload) => Promise<void>
     * @param {Function} onSeqAdvanced - (domain, seq) => void  （由 Facade 提供，用于更新 _lastSeq）
     */
    async defaultReconcile(domain, lastAckSeq, currentSeq, apiFetchFn, applyCallback, onSeqAdvanced) {
        try {
            log.debug("RealtimeDedupGuard", `[defaultReconcile] domain='${domain}' lastAckSeq=${lastAckSeq} fetching reconciliation data...`);
            const data = await apiFetchFn(domain, lastAckSeq);
            if (!data || !data.ok) {
                throw new Error(data ? data.msg : "Unknown reconcile API error");
            }

            if (data.fallback === "full_snapshot") {
                log.warn("RealtimeDedupGuard", `[defaultReconcile] domain='${domain}' applying full database snapshot fallback.`);
                await applyCallback({ type: "full_snapshot", snapshot: data.snapshot });
            } else {
                log.info("RealtimeDedupGuard", `[defaultReconcile] domain='${domain}' applying ${data.deltas ? data.deltas.length : 0} catch-up deltas.`);
                await applyCallback({ type: "deltas", deltas: data.deltas });
            }

            // 对账成功，将本地序列号推进至服务端当前序列号
            if (typeof onSeqAdvanced === "function") {
                onSeqAdvanced(domain, data.currentSeq);
            }
            log.info("RealtimeDedupGuard", `[defaultReconcile] domain='${domain}' sync complete. Sequence advanced to seq=${data.currentSeq}`);
        } catch (e) {
            log.error("RealtimeDedupGuard", `Failed to complete defaultReconcile for domain='${domain}': ${e.message}`);
            throw e;
        }
    },

    /**
     * 若 _reconcileHandler 已注册且该领域未在对账中，则触发异步 gap 对账。
     * 行为与原 assertAccept 内联触发逻辑完全一致。
     *
     * @param {string} domain
     * @param {number} last       - 上次接受的序列号
     * @param {number} seq        - 当前到达的序列号
     */
    triggerIfNeeded(domain, last, seq) {
        if (_reconcileHandler && !_reconciling[domain]) {
            _reconciling[domain] = true;
            log.info("RealtimeDedupGuard", `[auto-reconcile] Triggering async gap catch-up for domain='${domain}' lastAckSeq=${last} currentSeq=${seq}`);
            Promise.resolve(_reconcileHandler(domain, last, seq))
                .then(() => {
                    _reconciling[domain] = false;
                })
                .catch((err) => {
                    log.error("RealtimeDedupGuard", `[auto-reconcile] Reconciliation callback failed for domain='${domain}': ${err.message}`);
                    _reconciling[domain] = false;
                });
        }
    },
};

module.exports = ReconcileService;
