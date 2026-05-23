/**
 * B1_long_run_simulation.js
 * ============================================================
 * X-NET EMS — [B1-4] 长时间运行 Leak Simulation
 *
 * 目标：模拟“真实生产连续运行 7 天”的行为模型。
 * 通过时间流逝加速，生成内存增长曲线、监听器趋势及队列积压风险。
 *
 * 运行方式：
 *   node scripts/B1_long_run_simulation.js
 */

const fs = require('fs');
const path = require('path');
const EventBus = require('../server/core/EventBus');
const OutboxPublisher = require('../server/core/OutboxPublisher');
const { generateTraceId } = require('../server/utils/generateTraceId');
const { register, unregister } = require('../server/core/register-domain-events');

// Mock OutboxRepository and Worker for testing without DB
const OutboxRepository = require('../server/repositories/OutboxRepository');
OutboxRepository.enqueue = async () => {};
const OutboxWorker = require('../server/core/OutboxWorker');
OutboxWorker.flushBatch = async () => {};

// Mock Redis pub/sub behavior for testing
const RedisManager = require('../server/core/RedisManager');
RedisManager.isRedisActive = () => true;
RedisManager.getPubClient = () => ({ publish: async () => {} });

// Ensure events are registered
register();

async function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function runSimulation() {
    console.log("=== B1-4 7-Day Long Run Simulation (Accelerated) ===\n");
    
    // 我们将 7 天压缩成 70 个循环（即 1循环 = 0.1天 = 2.4小时）
    // 为了加速，每个循环只在真实时间中等待极短时间，但内部发起海量交互
    const DAYS = 7;
    const CYCLES_PER_DAY = 10;
    const TOTAL_CYCLES = DAYS * CYCLES_PER_DAY;

    const reportData = [];
    const startTime = Date.now();

    for (let cycle = 1; cycle <= TOTAL_CYCLES; cycle++) {
        // 1. 模拟一周期内的高频交互
        const eventsInCycle = 500;
        
        // 并发发包模拟（GIS interaction, inventory bind/unbind）
        const promises = [];
        for (let i = 0; i < eventsInCycle; i++) {
            const traceId = generateTraceId("sim");
            promises.push((async () => {
                await OutboxPublisher.enqueue("inventory.asset.bound", { assetId: i, monitorId: cycle }, traceId);
                OutboxPublisher.markCommitted(traceId);
                OutboxPublisher.flush(traceId);
            })());
            
            // 随机模拟断网重连导致的事件注销重注册 (Mocking frontend/socket behavior lightly)
            if (Math.random() < 0.01) {
                // Not actually unregistering domain events, just emitting a lot to bus
                EventBus.emitSafe("sim.reconnect", { cycle });
            }
        }
        
        await Promise.allSettled(promises);
        
        // 允许微小的 GC 间隔
        await sleep(10);
        
        // 采集指标
        const mem = process.memoryUsage();
        const outboxStatus = OutboxPublisher.status();
        
        let listenerCount = 0;
        for (const name of EventBus.eventNames()) {
            listenerCount += EventBus.listenerCount(name);
        }

        const stats = {
            cycle,
            simulatedHour: (cycle * 2.4).toFixed(1),
            rssMB: Math.round(mem.rss / 1024 / 1024),
            heapUsedMB: Math.round(mem.heapUsed / 1024 / 1024),
            listenerCount,
            queueDepth: outboxStatus.queueDepth
        };
        
        reportData.push(stats);

        if (cycle % 10 === 0) {
            console.log(`[Day ${cycle / 10}] Stats: RSS=${stats.rssMB}MB, Heap=${stats.heapUsedMB}MB, Listeners=${stats.listenerCount}, Queue=${stats.queueDepth}`);
        }
    }

    const duration = Date.now() - startTime;
    console.log(`\n✅ Simulation finished in ${duration}ms.`);

    // 验证规则
    const initialMem = reportData[0].heapUsedMB;
    const finalMem = reportData[reportData.length - 1].heapUsedMB;
    const memSlope = finalMem - initialMem;
    
    const initialListeners = reportData[0].listenerCount;
    const finalListeners = reportData[reportData.length - 1].listenerCount;

    console.log("\n=== 7-Day Leak Analysis ===");
    console.log(`Memory Slope (Start to End): ${memSlope} MB`);
    console.log(`Listener Growth: ${finalListeners - initialListeners}`);
    console.log(`Final Queue Depth: ${reportData[reportData.length - 1].queueDepth}`);

    let leakSuspicion = memSlope > 50 ? "HIGH" : (memSlope > 20 ? "MEDIUM" : "LOW");
    if (finalListeners > initialListeners) leakSuspicion = "CRITICAL (Listener Leak)";

    // 生成报告
    const reportContent = `
# PHASE B1 长时间运行 Leak Simulation 报告 (7-Day Accelerated)

## 执行摘要
* 模拟总天数：7 天
* 总循环数：${TOTAL_CYCLES}
* 周期内总事务：${TOTAL_CYCLES * 500} 条 Outbox

## 内存趋势 (Memory Slope)
* 初始 HeapUsed: ${initialMem} MB
* 最终 HeapUsed: ${finalMem} MB
* 净增长: ${memSlope} MB
* 泄漏嫌疑级别 (Leak Suspicion): **${leakSuspicion}**

## Listener 趋势 (Listener Trend)
* 初始 Listeners: ${initialListeners}
* 最终 Listeners: ${finalListeners}
* 净增长: ${finalListeners - initialListeners}

## 队列积压风险 (Queue Accumulation Risk)
* 最终 Outbox Pending: ${reportData[reportData.length - 1].queueDepth}

## 详细数据抽样
| Day | Simulated Hour | RSS (MB) | Heap Used (MB) | Listeners | Queue Depth |
|-----|----------------|----------|----------------|-----------|-------------|
${reportData.filter((r, i) => i % 10 === 0 || i === reportData.length - 1).map(r => `| ${(r.cycle / 10).toFixed(1)} | ${r.simulatedHour} | ${r.rssMB} | ${r.heapUsedMB} | ${r.listenerCount} | ${r.queueDepth} |`).join('\n')}
    `;

    const reportPath = path.join(__dirname, '../PHASE_B1_LONG_RUN_REPORT.md');
    fs.writeFileSync(reportPath, reportContent.trim());
    console.log(`\n📄 Report saved to: ${reportPath}`);
}

runSimulation().catch(e => {
    console.error("Simulation failed:", e);
    process.exit(1);
});
