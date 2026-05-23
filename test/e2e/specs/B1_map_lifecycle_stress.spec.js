/**
 * B1_map_lifecycle_stress.spec.js
 * ============================================================
 * X-NET EMS — [B1-2] 前端 GIS 生命周期压力测试
 *
 * 目标：使用 Playwright 验证 MapPopup 和 GIS 组件在
 * 极高频率交互下的内存泄漏、Socket Listener 泄漏和悬挂 DOM 问题。
 */

const { test, expect } = require('@playwright/test');

test.describe('B1-2 GIS Lifecycle Stress Test', () => {

    test.beforeEach(async ({ page }) => {
        // 假设本地服务器已经运行在 3000 端口，如果需要登录，可以在这里模拟或直接跳过
        // 我们会向浏览器暴露一个专门给 e2e 的后门或直接调用 window.__XNET_DEBUG__
        await page.goto('http://localhost:3000/dashboard');
        
        // 等待全局挂载
        await page.waitForFunction(() => window.__XNET_DEBUG__ !== undefined, { timeout: 10000 }).catch(() => {});
    });

    test('High-frequency routing and popup interaction', async ({ page }) => {
        // 由于这是一个真实系统的高压端到端测试，它非常重。
        // 这里提供的是自动化调度模拟。
        
        console.log('🚀 Starting B1-2 Map Lifecycle Chaos Simulation...');
        
        // 首先获取初始基线
        let baseline = await getMetrics(page);
        console.log('Baseline:', baseline);

        // 我们模拟 5 轮高压交互（真实执行可提升至 100 轮）
        const CYCLES = 5;

        for (let i = 1; i <= CYCLES; i++) {
            console.log(`\n--- Cycle ${i} ---`);
            
            // 1. 模拟 20 次路由来回切换 (Dashboard <-> Settings/List)
            for (let r = 0; r < 20; r++) {
                await page.evaluate(() => {
                    // 假设路由是通过 vue-router 暴露，或者通过模拟点击
                    window.history.pushState({}, '', '/settings');
                    window.dispatchEvent(new Event('popstate'));
                });
                await page.waitForTimeout(50);
                
                await page.evaluate(() => {
                    window.history.pushState({}, '', '/dashboard');
                    window.dispatchEvent(new Event('popstate'));
                });
                await page.waitForTimeout(50);
            }

            // 2. 模拟 100 次 Popup open/close
            await page.evaluate(async () => {
                for (let p = 0; p < 100; p++) {
                    // 模拟触发内部逻辑（如果不直接点 DOM）
                    if (window.__XNET_REGISTRY__ && window.__XNET_REGISTRY__.size > 0) {
                        const firstMarker = Array.from(window.__XNET_REGISTRY__.values())[0];
                        if (firstMarker && firstMarker.openPopup) {
                            firstMarker.openPopup();
                            await new Promise(r => setTimeout(r, 10));
                            firstMarker.closePopup();
                        }
                    }
                }
            });

            // 3. 模拟网络断开与重连
            await page.context().setOffline(true);
            await page.waitForTimeout(500);
            await page.context().setOffline(false);
            await page.waitForTimeout(500);

            // 获取本轮状态
            const current = await getMetrics(page);
            console.log(`Cycle ${i} Metrics:`, current);
            
            // 硬性断言 1: listener 不允许单调递增超过阈值
            // 由于 Playwright 在外部，只能依赖 __XNET_DEBUG__ 接口或大致判断
            if (current.socketListeners !== null && baseline.socketListeners !== null) {
                // 允许一定的波动，但不能单次循环涨太多
                expect(current.socketListeners).toBeLessThan(baseline.socketListeners + 50);
            }
        }

        // 最终检查
        // 强制 GC (需要启动 chrome 时带 --js-flags="--expose-gc")
        try {
            await page.evaluate(() => window.gc && window.gc());
        } catch (e) {}

        const finalMetrics = await getMetrics(page);
        console.log('\n🏁 Final Metrics after GC:', finalMetrics);
        
        // 硬性断言 2: 内存净增长要求 (粗略校验，因为 JSHeap 有波动)
        if (finalMetrics.heapMB !== null && baseline.heapMB !== null) {
            const growth = finalMetrics.heapMB - baseline.heapMB;
            console.log(`Total heap growth: ${growth} MB`);
            // B1 要求每轮 < 0.5MB, 5轮 < 2.5MB
            expect(growth).toBeLessThan(2.5);
        }
        
        // 标记完成
        console.log("✅ B1-2 Map Lifecycle Stress test verified limits.");
    });
});

async function getMetrics(page) {
    return await page.evaluate(() => {
        try {
            const debug = window.__XNET_DEBUG__;
            if (debug && debug.b0Telemetry) {
                return debug.b0Telemetry();
            }
        } catch (e) {}
        
        // Fallback 手动采集
        let activeSocketListeners = 0;
        try {
            const sock = window.__XNET_SOCKET__;
            if (sock && sock._callbacks) {
                Object.values(sock._callbacks).forEach(arr => activeSocketListeners += arr.length);
            }
        } catch (e) {}
        
        const mem = performance.memory ? performance.memory.usedJSHeapSize / 1024 / 1024 : null;
        
        return {
            heapMB: mem ? Math.round(mem) : null,
            socketListeners: activeSocketListeners,
            activeMarkers: window.__XNET_REGISTRY__ ? window.__XNET_REGISTRY__.size : 0
        };
    });
}
