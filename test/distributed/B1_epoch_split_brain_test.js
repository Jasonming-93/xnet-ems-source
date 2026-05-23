/**
 * B1_epoch_split_brain_test.js
 * ============================================================
 * X-NET EMS — [B1-3] 分布式乱序与 Epoch 脑裂测试
 *
 * 目标：验证 RealtimeDedupGuard 在真实多实例乱序环境下，
 * 是否仍可能被 stale packet (旧纪元数据包) 覆盖。
 *
 * 运行方式：
 *   node test/distributed/B1_epoch_split_brain_test.js
 */

const assert = require("assert");
const RealtimeDedupGuard = require("../../src/realtime-state/RealtimeDedupGuard");

function runTest() {
    console.log("=== B1-3 Epoch Split-Brain Chaos Test ===\n");

    const DOMAIN = "split_brain_domain";
    RealtimeDedupGuard.resetAll();

    // 1. 初始 Node A 运行
    const EPOCH_A = 1600000000000;
    console.log(`[Time 0] Node A starts (Epoch ${EPOCH_A})`);
    assert.ok(RealtimeDedupGuard.shouldAccept(DOMAIN, 1, EPOCH_A));
    assert.ok(RealtimeDedupGuard.shouldAccept(DOMAIN, 2, EPOCH_A));
    console.log("  Node A packets 1, 2 accepted.");

    // 2. 发生灾难，Node A 网络隔离。Node B 启动（接管）
    const EPOCH_B = 1600000005000; // 5 秒后
    console.log(`\n[Time 5] Node A partitioned. Node B takes over (Epoch ${EPOCH_B})`);
    
    // Node B 发送第一帧
    assert.ok(RealtimeDedupGuard.shouldAccept(DOMAIN, 1, EPOCH_B));
    console.log("  Node B packet 1 accepted. (Seq reset correctly)");
    assert.ok(RealtimeDedupGuard.shouldAccept(DOMAIN, 2, EPOCH_B));
    
    // 3. 网络恢复，僵尸包涌入
    console.log(`\n[Time 10] Network partition heals. Zombie packets from Node A flood the client.`);
    
    // 乱序与延迟到达的 Node A 包（包含重复的 seq=2 和未来的 seq=3,4,5）
    // 旧纪元的事件应该被完全丢弃，无论 seq 是多少
    console.log("  Injecting Node A Zombie seq=2...");
    assert.strictEqual(RealtimeDedupGuard.shouldAccept(DOMAIN, 2, EPOCH_A), false, "Zombie packet must be rejected");
    
    console.log("  Injecting Node A Zombie seq=5 (future seq but old epoch)...");
    assert.strictEqual(RealtimeDedupGuard.shouldAccept(DOMAIN, 5, EPOCH_A), false, "Zombie future packet must be rejected");

    try {
        RealtimeDedupGuard.assertAccept(DOMAIN, 5, EPOCH_A);
        assert.fail("Should throw old epoch error");
    } catch (e) {
        assert(e.message.includes("Old epoch event"), "Error message mismatch");
    }
    console.log("  ✅ Zombie packets successfully blocked. No brain split occurred.");

    // 4. Node B 继续发送
    console.log(`\n[Time 12] Node B continues...`);
    assert.ok(RealtimeDedupGuard.shouldAccept(DOMAIN, 3, EPOCH_B));
    assert.ok(RealtimeDedupGuard.shouldAccept(DOMAIN, 4, EPOCH_B));
    console.log("  Node B packets 3, 4 accepted seamlessly.");

    // 5. Node B 也崩溃了，Node C 启动
    const EPOCH_C = 1600000010000;
    console.log(`\n[Time 15] Node B crashes. Node C takes over (Epoch ${EPOCH_C})`);
    assert.ok(RealtimeDedupGuard.shouldAccept(DOMAIN, 1, EPOCH_C));
    console.log("  Node C packet 1 accepted. (Seq reset correctly)");

    // Node B 的僵尸包
    console.log("  Injecting Node B Zombie seq=5...");
    assert.strictEqual(RealtimeDedupGuard.shouldAccept(DOMAIN, 5, EPOCH_B), false);

    console.log("\n📊 Final Status:");
    console.log(RealtimeDedupGuard.stats());

    console.log("\n🚀 [B1-3] Split-Brain Test Passed: 0 stale overwrites, robust failover.");
}

try {
    runTest();
} catch (e) {
    console.error("❌ Test Failed:", e);
    process.exit(1);
}
