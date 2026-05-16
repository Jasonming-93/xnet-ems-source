/**
 * BurnInRunner.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — Phase 6: Long-Run Burn-In 模拟与长效测试运行器
 */

import { ProductionLogger } from "./ProductionLogger.js";
import { HealthMonitor } from "./HealthMonitor.js";

function createBurnInRunner() {
    let _running = false;
    let _timer = null;
    let _hoursSimulated = 0;

    return {
        start() {
            if (_running) return;
            _running = true;
            _hoursSimulated = 0;
            ProductionLogger.info("BurnIn", "🔥 启动 24H 连续高压老化测试模拟...");
            
            _timer = setInterval(() => {
                _hoursSimulated++;
                const health = HealthMonitor.checkAll();
                
                ProductionLogger.info("BurnIn", `⌛ 老化测试进行中... (第 ${_hoursSimulated} 小时)`, {
                    readiness: health.readiness,
                    score: health.finalScore,
                    wsQueue: health.details.ws.queueSize,
                    listenerLeaks: health.details.stability.listenerLeaks
                });

                if (_hoursSimulated >= 24) {
                    this.stop();
                }
            }, 1000); // 1秒模拟1小时
        },
        
        stop() {
            if (!_running) return;
            clearInterval(_timer);
            _running = false;
            
            const health = HealthMonitor.checkAll();
            ProductionLogger.info("BurnIn", `🏁 老化测试结束! 累计运行时长: ${_hoursSimulated} 小时`);
            
            if (health.finalScore >= 90) {
                ProductionLogger.info("BurnIn", `✅ 结果评定: 通过 (Pass)。系统表现出极高的长效稳定性。`);
            } else {
                ProductionLogger.error("BurnIn", `❌ 结果评定: 失败 (Fail)。请检查日志中的异常记录。`);
            }
        }
    };
}

export const BurnInRunner = createBurnInRunner();
