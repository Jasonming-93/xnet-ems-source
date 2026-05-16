/**
 * CrashRecoveryManager.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — Phase 6: 灾难自动恢复系统
 * 
 * 职责：
 * 1. 监测地图引擎或状态适配器的致命错误
 * 2. 自动清理脏状态 (Dirty State)
 * 3. 自动重建 Marker Registry 与线缆系统
 * 4. 不刷新页面完成无缝恢复
 */

import { ProductionLogger } from "./ProductionLogger.js";
import { RealtimeStateAdapter } from "./RealtimeStateAdapter.js";
import { MarkerRegistry } from "./MarkerRegistry.js";

function createCrashRecoveryManager() {
    let _recoveryCount = 0;
    let _socketRef = null;
    let _mapComponentRef = null;

    return {
        attach(socket, mapComponent) {
            _socketRef = socket;
            _mapComponentRef = mapComponent;
        },

        triggerRecovery(reason, errorObj) {
            _recoveryCount++;
            ProductionLogger.fatal("Recovery", `触发自动故障恢复机制! 原因: ${reason}`, {
                error: errorObj ? errorObj.message : null,
                count: _recoveryCount
            });

            try {
                // 1. 挂起 Socket
                if (_socketRef && _socketRef.connected) {
                    _socketRef.disconnect();
                }

                // 2. 清理全局脏状态
                RealtimeStateAdapter.clear();
                MarkerRegistry.clear();
                
                if (window._xnetMapRef && window._xnetMapRef.lineSystem) {
                    window._xnetMapRef.lineSystem.destroy();
                }

                // 3. 触发组件的紧急卸载和重建机制
                if (_mapComponentRef && typeof _mapComponentRef._emergencyRebuild === "function") {
                    _mapComponentRef._emergencyRebuild();
                }

                // 4. 重连 Socket 获取全新 Snapshot
                setTimeout(() => {
                    if (_socketRef) {
                        ProductionLogger.info("Recovery", "重新连接 Socket 恢复数据通道...");
                        _socketRef.connect();
                    }
                }, 2000);

            } catch (e) {
                ProductionLogger.fatal("Recovery", "灾难恢复失败，系统需要手动刷新页面。", { error: e.message });
            }
        },

        get stats() {
            return {
                recoveryTriggeredCount: _recoveryCount
            };
        }
    };
}

export const CrashRecoveryManager = createCrashRecoveryManager();
