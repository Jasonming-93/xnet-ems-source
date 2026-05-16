/**
 * WSQueueMonitor.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — Phase 4: WS 队列与事件风暴监控
 *
 * 职责：
 *   - 跟踪 WebSocket 消息的到达率和处理延迟
 *   - 识别 Event Storm (短时间大量事件) 和 Queue Backlog (积压)
 *   - 监控 Event Loop 延迟
 *
 * @module WSQueueMonitor
 */

function createWSQueueMonitor() {
    const state = {
        incomingQueueSize: 0,
        droppedMessages: 0,
        burstCount: 0,
        maxBurstSize: 0,
        eventLoopLagAvg: 0,
        lastTickTime: Date.now(),
    };

    let _timer = null;
    let _currentBurst = 0;
    let _burstTimer = null;

    function _checkLag() {
        const now = Date.now();
        const lag = now - state.lastTickTime - 1000;
        state.lastTickTime = now;
        
        if (lag > 0) {
            // 平滑移动平均
            state.eventLoopLagAvg = (state.eventLoopLagAvg * 0.8) + (lag * 0.2);
            
            if (lag > 200) {
                console.warn(`[WSQueueMonitor] ⚠️ 检测到 Event Loop 卡顿: ${lag}ms`);
            }
        }
    }

    return {
        start() {
            if (_timer) return;
            state.lastTickTime = Date.now();
            _timer = setInterval(_checkLag, 1000);
        },
        
        stop() {
            if (_timer) { clearInterval(_timer); _timer = null; }
            if (_burstTimer) { clearTimeout(_burstTimer); _burstTimer = null; }
        },

        recordIncoming() {
            state.incomingQueueSize++;
            _currentBurst++;

            if (_currentBurst > state.maxBurstSize) {
                state.maxBurstSize = _currentBurst;
            }

            if (_currentBurst > 50) {
                state.burstCount++;
                console.warn(`[WSQueueMonitor] ⚠️ 检测到 Event Storm (Burst Size: ${_currentBurst})`);
            }

            if (_burstTimer) clearTimeout(_burstTimer);
            _burstTimer = setTimeout(() => {
                _currentBurst = 0;
            }, 100); // 100ms 内的消息算作一个 burst
        },

        recordProcessed() {
            if (state.incomingQueueSize > 0) {
                state.incomingQueueSize--;
            }
        },

        recordDropped() {
            state.droppedMessages++;
            if (state.incomingQueueSize > 0) {
                state.incomingQueueSize--;
            }
        },

        get stats() {
            return { ...state };
        }
    };
}

export const WSQueueMonitor = createWSQueueMonitor();
