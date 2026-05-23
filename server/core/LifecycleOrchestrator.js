/**
 * LifecycleOrchestrator.js
 * ============================================================
 * X-NET EMS — 生命周期编排器 (Lifecycle Orchestrator) FACADE
 *
 * 职责：
 *   - 作为外界调用的统一入口，屏蔽内部的 MonitorOrchestrator 和 InventoryOrchestrator 的拆分细节。
 *   - 保证调用签名完全不变。
 */

const MonitorOrchestrator = require("./orchestrator/MonitorOrchestrator");
const InventoryOrchestrator = require("./orchestrator/InventoryOrchestrator");

class LifecycleOrchestrator {
    // ─────────────────────────────────────────────────────────
    // MONITOR DOMAIN
    // ─────────────────────────────────────────────────────────

    static async _deleteMonitorInternal(monitorId, userId, deletedChildren, options = {}) {
        return MonitorOrchestrator._deleteMonitorInternal(monitorId, userId, deletedChildren, options);
    }

    static async deleteMonitorOrchestrated(monitorId, userId, options = {}) {
        return MonitorOrchestrator.deleteMonitorOrchestrated(monitorId, userId, options);
    }

    // ─────────────────────────────────────────────────────────
    // INVENTORY DOMAIN
    // ─────────────────────────────────────────────────────────

    static async deleteAssetOrchestrated(assetId, userId, options = {}) {
        return InventoryOrchestrator.deleteAssetOrchestrated(assetId, userId, options);
    }

    static async bindAssetToMonitorOrchestrated(assetId, monitorId, userId, options = {}) {
        return InventoryOrchestrator.bindAssetToMonitorOrchestrated(assetId, monitorId, userId, options);
    }

    static async unbindAssetFromMonitorOrchestrated(assetId, userId, options = {}) {
        return InventoryOrchestrator.unbindAssetFromMonitorOrchestrated(assetId, userId, options);
    }
}

module.exports = LifecycleOrchestrator;
