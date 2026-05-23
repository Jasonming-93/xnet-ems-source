/**
 * MonitorDeleteACL.js
 * ============================================================
 * X-NET EMS — 反腐层 (Anti-Corruption Layer) for Monitor Delete
 *
 * 职责：
 *   - 拦截旧代码对 Monitor.deleteMonitor() 的直接调用
 *   - 静默转发到 LifecycleOrchestrator.deleteMonitorOrchestrated()
 *   - 保证迁移期间旧代码不需要任何改动即可继续运行
 *
 * 使用：
 *   旧代码调用：Monitor.deleteMonitor(id, userId)
 *   本 ACL 拦截并转发到 Orchestrator，实现无感迁移。
 *
 * 迁移阶段：
 *   第一阶段：ACL 透明代理，打印警告日志提示调用方迁移
 *   第二阶段：直接调用方逐步替换为 Orchestrator，ACL 废除
 */

const { DomainLogger, DOMAIN, ACTION } = require("../DomainLogger");

/**
 * 创建一个 Monitor Delete ACL 代理，包装旧的 deleteMonitor 函数。
 * 如果直接调用的是旧 API，拦截并委托给 Orchestrator。
 *
 * @param {Function} originalDeleteMonitor - 原始 Monitor.deleteMonitor 函数引用
 * @returns {Function} - 包装后的函数，签名与原函数一致
 */
function createMonitorDeleteACL(originalDeleteMonitor) {
    return async function monitorDeleteACLProxy(monitorId, userId) {
        const LifecycleOrchestrator = require("../LifecycleOrchestrator");

        // 打印警告：提示开发者迁移到 Orchestrator
        DomainLogger.warn(
            DOMAIN.ORCHESTRATOR, ACTION.DELETE, monitorId,
            `[ACL] Monitor.deleteMonitor(${monitorId}) called directly — ` +
            `consider migrating to LifecycleOrchestrator.deleteMonitorOrchestrated()`,
            {}
        );

        // 转发到 Orchestrator（保证完整生命周期管线执行）
        // 注意：此处调用方没有传 io/socket，所以 WebSocket 广播由调用方自行负责
        return await LifecycleOrchestrator.deleteMonitorOrchestrated(monitorId, userId, {
            deleteChildren: false,  // ACL 透传时保守模式，不强制级联删除子节点
        });
    };
}

/**
 * 创建一个 Inventory deleteAsset ACL 代理。
 * 拦截旧的 InventoryAssetService.deleteAsset() 调用，转发到 Orchestrator。
 *
 * @param {Function} originalDeleteAsset - 原始 InventoryAssetService.deleteAsset 函数引用
 * @returns {Function} - 包装后的函数
 */
function createAssetDeleteACL(originalDeleteAsset) {
    return async function assetDeleteACLProxy(inventoryId, operator, ip) {
        const LifecycleOrchestrator = require("../LifecycleOrchestrator");

        DomainLogger.warn(
            DOMAIN.ORCHESTRATOR, ACTION.DELETE, `asset:${inventoryId}`,
            `[ACL] InventoryAssetService.deleteAsset(${inventoryId}) called directly — ` +
            `consider migrating to LifecycleOrchestrator.deleteAssetOrchestrated()`,
            {}
        );

        return await LifecycleOrchestrator.deleteAssetOrchestrated(inventoryId, operator || "system", {});
    };
}

module.exports = { createMonitorDeleteACL, createAssetDeleteACL };
