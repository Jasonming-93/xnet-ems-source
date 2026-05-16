/**
 * ReconnectRecoveryManager.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — Phase 4: Reconnect State Recovery
 *
 * 职责：
 *   - 维护 WebSocket 重连世代 (Generation)
 *   - 重连断开期间：暂停并丢弃所有的 Delta 更新，防止污染旧状态
 *   - 重连成功后：等待服务端发送全量 monitorList (Snapshot) 后，再恢复 Delta 处理
 *   - 防止 Snapshot 被旧网络中飘荡的 Delta 覆盖
 *
 * @module ReconnectRecoveryManager
 */

import { StateVersionGuard } from "./StateVersionGuard.js";

function createReconnectRecoveryManager() {
    let _generation = 0;
    let _isReconnecting = false;
    let _waitForSnapshot = false;

    const state = {
        reconnects: 0,
        droppedDeltasDuringReconnect: 0,
        lastSnapshotTime: 0,
    };

    return {
        onDisconnect() {
            _isReconnecting = true;
            _waitForSnapshot = true;
            state.reconnects++;
            console.warn(`[ReconnectRecoveryManager] WS Disconnected. Generation: ${_generation}. 暂停接收 Delta。`);
        },

        onReconnect() {
            _generation++;
            // 依然保持 _waitForSnapshot = true，直到收到 monitorList
            console.info(`[ReconnectRecoveryManager] WS Reconnected. Generation: ${_generation}. 等待全量 Snapshot...`);
        },

        onSnapshotReceived() {
            if (_isReconnecting || _waitForSnapshot) {
                console.info(`[ReconnectRecoveryManager] 全量 Snapshot 接收完毕。恢复 Delta 接收。`);
                _isReconnecting = false;
                _waitForSnapshot = false;
                state.lastSnapshotTime = Date.now();
                // 收到全量数据，重置版本保护
                StateVersionGuard.reset();
            }
        },

        /**
         * 检查当前是否允许处理 Delta 消息
         */
        canProcessDelta() {
            if (_isReconnecting || _waitForSnapshot) {
                state.droppedDeltasDuringReconnect++;
                return false;
            }
            return true;
        },

        get stats() {
            return {
                generation: _generation,
                isReconnecting: _isReconnecting,
                isWaitingForSnapshot: _waitForSnapshot,
                ...state
            };
        }
    };
}

export const ReconnectRecoveryManager = createReconnectRecoveryManager();
