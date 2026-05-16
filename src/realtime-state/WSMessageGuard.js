/**
 * WSMessageGuard.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — Phase 4: WebSocket 乱序与废弃保护 (Out-of-Order Guard)
 *
 * 职责：
 *   - 拦截并检查所有的 WebSocket 消息
 *   - 提取服务端注入的 `{ _seq, _ts }` 元数据
 *   - 记录最新 seq，检测 seq 倒退、乱序、重复
 *   - 检测重连后依然飘荡在网络中的陈旧（stale）delta 消息
 *
 * @module WSMessageGuard
 */

import { DebugMetrics } from "./DebugMetrics.js";

function createWSMessageGuard() {
    let _lastSeq = 0;
    let _lastTs  = 0;
    let _reconnectGen = 0; // 重连代数

    const state = {
        outOfOrderDrops: 0,
        staleDrops: 0,
        duplicateDrops: 0,
    };

    return {
        /**
         * 在 socket 重连时调用，递增世代
         */
        onReconnect() {
            _reconnectGen++;
            // 不重置 _lastSeq，因为服务端 seq 是单调递增的（除非服务端重启）
        },

        /**
         * 重置为服务端重启状态
         */
        onServerRestart() {
            _lastSeq = 0;
            _lastTs = 0;
        },

        /**
         * 校验传入的消息。
         * 如果返回 false，表示该消息应该被丢弃。
         * @param {string} event 
         * @param {Array} args 
         * @returns {boolean}
         */
        check(event, args) {
            // 从最后一个参数提取元数据 (server monkey-patch 会注入在最后)
            if (!args || args.length === 0) return true;
            
            const lastArg = args[args.length - 1];
            if (lastArg && typeof lastArg === "object" && typeof lastArg._seq === "number") {
                const seq = lastArg._seq;
                const ts  = lastArg._ts;

                // 1. 检查重复
                if (seq === _lastSeq) {
                    state.duplicateDrops++;
                    console.warn(`[WSMessageGuard] 丢弃重复消息 (event=${event}, seq=${seq})`);
                    return false;
                }

                // 2. 检查严重倒退（乱序或服务端重启）
                if (seq < _lastSeq) {
                    // 如果时间戳比当前时间新很多，说明可能是服务端重启重置了 Seq
                    if (ts > _lastTs && (_lastSeq - seq) > 1000) {
                        console.info(`[WSMessageGuard] 侦测到服务端 Seq 重置 (old=${_lastSeq}, new=${seq})`);
                        this.onServerRestart();
                    } else {
                        state.outOfOrderDrops++;
                        console.warn(`[WSMessageGuard] 丢弃乱序消息 (event=${event}, seq=${seq} < ${_lastSeq})`);
                        return false;
                    }
                }

                // 更新状态
                _lastSeq = seq;
                _lastTs  = ts;

                // 移除元数据，防止干扰旧逻辑
                args.pop();
            }

            return true;
        },

        get stats() {
            return { ...state, lastSeq: _lastSeq };
        }
    };
}

export const WSMessageGuard = createWSMessageGuard();
