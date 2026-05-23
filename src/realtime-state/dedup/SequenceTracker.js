/**
 * SequenceTracker.js
 * ============================================================
 * X-NET EMS — 各领域序列号 / Epoch 状态存储
 *
 * 分离自 RealtimeDedupGuard.js，仅负责：
 *   - 各领域已接收最后序列号 (_lastSeq)
 *   - 各领域当前绑定 Server Epoch (_currentEpoch)
 *   - 丢弃/重复计数统计 (_stats)
 *
 * 不含任何业务判断逻辑，所有行为与原内联变量完全等同。
 */

// ─── 各领域已接收的最后序列号 ──────────────────────────────────────
const _lastSeq = {};

// ─── [B0-5] 各领域当前绑定的 Server Epoch ──────────────────────────
const _currentEpoch = {};

// ─── 丢弃/重复计数（供 DomainHealthMonitor 采集）──────────────────
const _stats = {
    accepted: {},
    duplicate: {},
    outOfOrder: {},
    replay: {},
};

const SequenceTracker = {
    // ─── 读取 ─────────────────────────────────────────────────────

    getLastSeq(domain) {
        return _lastSeq[domain] || 0;
    },

    getCurrentEpoch(domain) {
        return _currentEpoch[domain] || 0;
    },

    // ─── 写入 ─────────────────────────────────────────────────────

    setLastSeq(domain, seq) {
        _lastSeq[domain] = seq;
    },

    setCurrentEpoch(domain, epoch) {
        _currentEpoch[domain] = epoch;
    },

    deleteLastSeq(domain) {
        delete _lastSeq[domain];
    },

    // ─── 统计计数 ──────────────────────────────────────────────────

    incAccepted(domain) {
        _stats.accepted[domain] = (_stats.accepted[domain] || 0) + 1;
    },

    incDuplicate(domain) {
        _stats.duplicate[domain] = (_stats.duplicate[domain] || 0) + 1;
    },

    incOutOfOrder(domain) {
        _stats.outOfOrder[domain] = (_stats.outOfOrder[domain] || 0) + 1;
    },

    incReplay(domain) {
        _stats.replay[domain] = (_stats.replay[domain] || 0) + 1;
    },

    // ─── 重置 ─────────────────────────────────────────────────────

    reset(domain) {
        delete _lastSeq[domain];
        delete _currentEpoch[domain];
        _stats.accepted[domain]   = 0;
        _stats.duplicate[domain]  = 0;
        _stats.outOfOrder[domain] = 0;
        _stats.replay[domain]     = 0;
    },

    resetAll() {
        for (const domain of Object.keys(_lastSeq)) {
            delete _lastSeq[domain];
        }
        for (const domain of Object.keys(_currentEpoch)) {
            delete _currentEpoch[domain];
        }
        for (const key of Object.keys(_stats)) {
            _stats[key] = {};
        }
    },

    // ─── 快照（供 DomainHealthMonitor） ───────────────────────────

    snapshot() {
        return {
            lastSeq:    { ..._lastSeq },
            accepted:   { ..._stats.accepted },
            duplicate:  { ..._stats.duplicate },
            outOfOrder: { ..._stats.outOfOrder },
            replay:     { ..._stats.replay },
        };
    },
};

module.exports = SequenceTracker;
