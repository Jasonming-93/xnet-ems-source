/**
 * HealthMonitor.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — Phase 6: 全局健康度检查系统
 * 
 * 汇集了底层队列、内存、渲染、崩溃恢复等所有模块的状态，
 * 给出最终的系统健康评分。
 */

import { WSMessageGuard } from "./WSMessageGuard.js";
import { WSQueueMonitor } from "./WSQueueMonitor.js";
import { MemoryStabilityMonitor } from "./MemoryStabilityMonitor.js";
import { ListenerAudit } from "./ListenerAudit.js";
import { CrashRecoveryManager } from "./CrashRecoveryManager.js";
import { SecurityGuard } from "./SecurityGuard.js";
import { ReconnectRecoveryManager } from "./ReconnectRecoveryManager.js";

function createHealthMonitor() {
    return {
        checkAll() {
            const wsHealth = WSQueueMonitor.report() || {};
            const memoryHealth = MemoryStabilityMonitor.report() || {};
            const listenerHealth = ListenerAudit.report() || {};
            const guardStats = WSMessageGuard.stats;
            const recoveryStats = CrashRecoveryManager.stats;
            const securityStats = SecurityGuard.stats;

            // 1. WebSocket 队列评分
            let wsScore = 100;
            if (wsHealth.currentSize > 500) wsScore -= 10;
            if (wsHealth.currentSize > 1000) wsScore -= 30;
            if (wsHealth.totalDropped > 0) wsScore -= 20;

            // 2. 内存评分
            let memoryScore = 100;
            if (memoryHealth.memoryLeakRisk === "High") memoryScore -= 50;
            if (memoryHealth.memoryLeakRisk === "Moderate") memoryScore -= 20;

            // 3. 安全与稳定评分
            let stabilityScore = 100;
            if (recoveryStats.recoveryTriggeredCount > 0) stabilityScore -= 30;
            if (securityStats.securityIncidents > 0) stabilityScore -= 10;
            if (listenerHealth.leaksDetected > 0) stabilityScore -= 40;

            const finalScore = Math.floor((wsScore + memoryScore + stabilityScore) / 3);

            let readiness = "Production Ready";
            if (finalScore < 90) readiness = "Needs Attention";
            if (finalScore < 70) readiness = "Unstable";
            if (finalScore < 50) readiness = "Critical Failure";

            return {
                finalScore,
                readiness,
                details: {
                    ws: {
                        score: wsScore,
                        queueSize: wsHealth.currentSize || 0,
                        droppedEvents: wsHealth.totalDropped || 0,
                        stalePacketsBlocked: guardStats.stalePacketsDropped,
                        duplicatePacketsBlocked: guardStats.duplicatePacketsDropped
                    },
                    memory: {
                        score: memoryScore,
                        riskLevel: memoryHealth.memoryLeakRisk || "Low",
                        markerCount: memoryHealth.markerCount || 0
                    },
                    stability: {
                        score: stabilityScore,
                        listenerLeaks: listenerHealth.leaksDetected || 0,
                        crashRecoveries: recoveryStats.recoveryTriggeredCount,
                        securityIncidents: securityStats.securityIncidents,
                        reconnectGenerations: ReconnectRecoveryManager.currentGeneration
                    }
                }
            };
        }
    };
}

export const HealthMonitor = createHealthMonitor();
