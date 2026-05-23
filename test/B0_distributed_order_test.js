/**
 * B0_distributed_order_test.js
 * ============================================================
 * X-NET EMS — [B0-5] 多实例乱序测试脚本
 *
 * 目标：
 *   验证 RealtimeDedupGuard 对分布式环境下，多 Server 实例因为重启、
 *   网络延迟导致的时间回溯（旧 Epoch）和序列号乱序（Out of order）的
 *   正确拒绝行为。
 *
 * 运行方式：
 *   node test/B0_distributed_order_test.js
 */

const assert = require("assert");
const RealtimeDedupGuard = require("../src/realtime-state/RealtimeDedupGuard");

function runTest() {
    console.log("=== B0-5 Distributed Sequence Protection Test ===\n");

    const DOMAIN = "test_domain";
    RealtimeDedupGuard.resetAll();

    // 1. 正常接收 (Epoch 100, Seq 1 -> 2 -> 3)
    console.log("1. Normal sequential delivery (Epoch 100)");
    const epoch100 = 100;
    assert.strictEqual(RealtimeDedupGuard.shouldAccept(DOMAIN, 1, epoch100), true);
    assert.strictEqual(RealtimeDedupGuard.shouldAccept(DOMAIN, 2, epoch100), true);
    assert.strictEqual(RealtimeDedupGuard.shouldAccept(DOMAIN, 3, epoch100), true);
    console.log("   ✅ Accepted seq 1, 2, 3");

    // 2. 拒绝乱序/重放 (Epoch 100)
    console.log("\n2. Replay & Duplicate prevention (Epoch 100)");
    assert.strictEqual(RealtimeDedupGuard.shouldAccept(DOMAIN, 2, epoch100), false); // Replay
    assert.strictEqual(RealtimeDedupGuard.shouldAccept(DOMAIN, 3, epoch100), false); // Duplicate
    try {
        RealtimeDedupGuard.assertAccept(DOMAIN, 5, epoch100); // Gap
        assert.fail("Should have thrown out-of-order");
    } catch (e) {
        assert(e.message.includes("Out of order"));
        console.log("   ✅ Successfully rejected replay/duplicate/gap");
    }

    // 3. 服务端重启/切流 (Epoch 200, Seq 1)
    console.log("\n3. Server Restart / Failover (Epoch 200 > 100)");
    const epoch200 = 200;
    assert.strictEqual(RealtimeDedupGuard.shouldAccept(DOMAIN, 1, epoch200), true); // 新纪元首帧接受并重置
    assert.strictEqual(RealtimeDedupGuard.shouldAccept(DOMAIN, 2, epoch200), true);
    console.log("   ✅ Accepted new epoch seq 1, 2 and reset tracker");

    // 4. 拒绝旧服务端残留包 (Epoch 100, Seq 4) - 这是导致“静默错乱”的元凶
    console.log("\n4. Old Server Zombie Event (Epoch 100 < 200)");
    try {
        RealtimeDedupGuard.assertAccept(DOMAIN, 4, epoch100);
        assert.fail("Should have rejected zombie event from old epoch");
    } catch (e) {
        assert(e.message.includes("Old epoch event"));
        assert.strictEqual(RealtimeDedupGuard.shouldAccept(DOMAIN, 4, epoch100), false);
        console.log("   ✅ Successfully dropped zombie event from dead instance (Epoch 100)");
    }

    // 5. 持续接收当前纪元 (Epoch 200, Seq 3)
    console.log("\n5. Continuation of current epoch");
    assert.strictEqual(RealtimeDedupGuard.shouldAccept(DOMAIN, 3, epoch200), true);
    console.log("   ✅ Accepted seq 3 in current epoch");

    const stats = RealtimeDedupGuard.stats();
    console.log("\n=== Stats Snapshot ===");
    console.log(stats);

    console.log("\n🚀 All B0-5 tests passed!");
}

runTest();
