/**
 * ChaosSimulator.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — Phase 4: Chaos Recovery Simulation
 *
 * 职责：
 *   - 模拟极端网络与状态异常：断网、乱序、重复、陈旧包、风暴
 *   - 验证 Phase 4 的各种防护机制 (MessageGuard, VersionGuard)
 *
 * @module ChaosSimulator
 */

function createChaosSimulator() {
    let _socket = null;

    return {
        attach(socket) {
            _socket = socket;
        },

        simulateDisconnect() {
            if (!_socket) return;
            console.warn("🔥 [Chaos] 模拟断开连接...");
            _socket.disconnect();
            setTimeout(() => _socket.connect(), 3000);
        },

        simulateDuplicatePacket(event, payload) {
            if (!_socket) return;
            console.warn(`🔥 [Chaos] 模拟重复包: ${event}`);
            // 发送两次完全相同的包（含相同的 _seq）
            const mockedArgs = [payload, { _seq: 999999, _ts: Date.now() }];
            _socket._callbacks[`$${event}`]?.forEach(cb => cb.apply(null, mockedArgs));
            _socket._callbacks[`$${event}`]?.forEach(cb => cb.apply(null, mockedArgs));
        },

        simulateStaleDelta(deviceId) {
            if (!_socket) return;
            console.warn(`🔥 [Chaos] 模拟陈旧 Delta (State Rollback) : ${deviceId}`);
            // 发出一个时间戳很旧的增量更新
            const payload = { monitorID: deviceId, status: 0 }; // status 0 = down
            const mockedArgs = [payload, { _seq: 888888, _ts: Date.now() - 100000 }];
            _socket._callbacks[`$updateMonitorIntoList`]?.forEach(cb => cb.apply(null, mockedArgs));
        },

        simulateEventBurst(count = 100) {
            if (!_socket) return;
            console.warn(`🔥 [Chaos] 模拟 Event Burst (${count} 条消息)...`);
            for (let i = 0; i < count; i++) {
                const payload = { monitorID: "chaos_" + i, status: 1 };
                const mockedArgs = [payload, { _seq: 1000000 + i, _ts: Date.now() }];
                _socket._callbacks[`$updateMonitorIntoList`]?.forEach(cb => cb.apply(null, mockedArgs));
            }
        }
    };
}

export const ChaosSimulator = createChaosSimulator();
