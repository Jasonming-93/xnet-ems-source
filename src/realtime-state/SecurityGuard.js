/**
 * SecurityGuard.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — Phase 6: 业务安全守卫
 * 
 * 职责：
 * 1. 监测异常流量 (Socket Spam)
 * 2. 阻断非法负载 (Oversized payload, Invalid JSON)
 * 3. 防止恶意利用 Delta 更新污染核心状态
 */

import { ProductionLogger } from "./ProductionLogger.js";

function createSecurityGuard() {
    const _spamTracker = new Map();
    const SPAM_THRESHOLD = 200; // 每秒最多允许处理200个同一事件
    let _securityEvents = 0;

    return {
        checkPayloadSize(eventName, payload) {
            try {
                const str = JSON.stringify(payload);
                if (str.length > 5000000) { // 5MB 限制
                    _securityEvents++;
                    ProductionLogger.error("Security", `拦截超大负载攻击! 事件: ${eventName}`, { size: str.length });
                    return false;
                }
                return true;
            } catch (e) {
                _securityEvents++;
                ProductionLogger.error("Security", `拦截畸形JSON! 事件: ${eventName}`);
                return false;
            }
        },

        checkRateLimit(eventName) {
            const now = Date.now();
            const second = Math.floor(now / 1000);
            const key = `${eventName}_${second}`;
            
            const count = (_spamTracker.get(key) || 0) + 1;
            _spamTracker.set(key, count);

            // 清理旧记录
            if (count === 1) {
                setTimeout(() => _spamTracker.delete(key), 2000);
            }

            if (count > SPAM_THRESHOLD) {
                if (count === SPAM_THRESHOLD + 1) {
                    _securityEvents++;
                    ProductionLogger.warn("Security", `触发频控拦截! 事件: ${eventName} 频率过高 (> ${SPAM_THRESHOLD}/s)`);
                }
                return false;
            }
            return true;
        },

        get stats() {
            return {
                securityIncidents: _securityEvents
            };
        }
    };
}

export const SecurityGuard = createSecurityGuard();
