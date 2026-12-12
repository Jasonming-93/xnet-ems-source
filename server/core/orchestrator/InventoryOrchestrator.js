/**
 * InventoryOrchestrator.js
 * ============================================================
 * X-NET EMS — Inventory 资产相关编排 (分离自 LifecycleOrchestrator)
 */
const { R } = require("redbean-node");
const { runInTransaction } = require("../../utils/transaction-context");
const { DomainLogger, DOMAIN, ACTION } = require("../DomainLogger");
const OutboxPublisher = require("../OutboxPublisher");
const { generateTraceId } = require("../../utils/generateTraceId");

function getInventoryAssetService() { return require("../../services/InventoryAssetService"); }
function getStatusPageService()     { return require("../../services/StatusPageService"); }

// Removed direct import of MonitorOrchestrator
const DomainRouter = require("./DomainRouter");

class InventoryOrchestrator {
    static async deleteAssetOrchestrated(assetId, userId, options = {}) {
        const { traceId, io, socket } = options;
        const ctx = { traceId };

        DomainLogger.info(DOMAIN.ORCHESTRATOR, ACTION.DELETE, `asset:${assetId}`, "deleteAssetOrchestrated start", ctx);

        const asset = await R.findOne("inventory_assets", " id = ? ", [assetId]);
        if (!asset) {
            throw new Error(`Inventory asset ${assetId} not found`);
        }

        const linkedMonitorId = asset.current_monitor_id;

        if (linkedMonitorId) {
            DomainLogger.info(DOMAIN.ORCHESTRATOR, ACTION.DELETE, `asset:${assetId}`,
                `Delegating linked monitor=${linkedMonitorId} deletion to Domain Router`, ctx);
            try {
                await DomainRouter.dispatch("monitor", "delete", {
                    monitorId: linkedMonitorId,
                    userId: Number(userId)
                }, {
                    deleteChildren: true,
                    traceId,
                    io,
                    socket,
                });
            } catch (monErr) {
                DomainLogger.warn(DOMAIN.ORCHESTRATOR, ACTION.DELETE, `asset:${assetId}`,
                    `Linked monitor ${linkedMonitorId} deletion failed (possibly already deleted): ${monErr.message}`, ctx);
            }
        }

        const beforeState = asset.export ? asset.export() : {};
        await R.trash(asset);

        try {
            await R.exec(
                "INSERT INTO inventory_asset_audit_log (inventory_asset_id, action, before, after, operator, ip) VALUES (?, ?, ?, ?, ?, ?)",
                [assetId, "delete_orchestrated", JSON.stringify(beforeState), null, String(userId), null]
            );
        } catch (auditErr) {
            DomainLogger.warn(DOMAIN.ORCHESTRATOR, ACTION.DELETE, `asset:${assetId}`, `Audit log write failed: ${auditErr.message}`, ctx);
        }

        await OutboxPublisher.enqueue("inventory.asset.deleted", { assetId, userId, linkedMonitorId }, traceId);
        OutboxPublisher.flush(traceId);

        DomainLogger.info(DOMAIN.ORCHESTRATOR, ACTION.DELETE, `asset:${assetId}`, "deleteAssetOrchestrated complete", ctx);
        return { ok: true };
    }

    static async bindAssetToMonitorOrchestrated(assetId, monitorId, userId, options = {}) {
        let { traceId } = options;
        const ctx = { traceId };

        DomainLogger.info(DOMAIN.ORCHESTRATOR, ACTION.BIND, `asset:${assetId}`,
            `Binding to monitor=${monitorId}`, ctx);

        const InventoryAssetService = getInventoryAssetService();

        const existing = await R.findOne("inventory_assets",
            " current_monitor_id = ? AND id != ? ", [monitorId, assetId]);
        if (existing) {
            throw new Error(`Monitor ${monitorId} is already bound to asset ${existing.id}`);
        }

        traceId = traceId || generateTraceId("orch");
        options.traceId = traceId;
        const trx = await R.begin();
        try {
            let bean;
            await runInTransaction(trx._transaction, async () => {
                bean = await InventoryAssetService.bindMonitor(assetId, monitorId, String(userId));
                await OutboxPublisher.enqueue("inventory.asset.bound", { assetId, monitorId, userId }, traceId);
            });
            await trx.commit();
            OutboxPublisher.markCommitted(traceId);
            OutboxPublisher.flush(traceId);
            try {
                await getStatusPageService().syncDeployedMonitorToDefaultStatusPage(monitorId);
            } catch (spErr) {
                DomainLogger.warn(DOMAIN.ORCHESTRATOR, ACTION.BIND, `asset:${assetId}`, `Non-blocking status page sync error: ${spErr.message}`, ctx);
            }
            DomainLogger.info(DOMAIN.ORCHESTRATOR, ACTION.BIND, `asset:${assetId}`, "Bind complete", ctx);
            return { ok: true, bean };
        } catch (e) {
            try { await trx.rollback(); } catch (_) {}
            OutboxPublisher.discard(traceId);
            DomainLogger.error(DOMAIN.ORCHESTRATOR, ACTION.BIND, `asset:${assetId}`, `Transaction rolled back: ${e.message}`, ctx);
            throw e;
        }
    }

    static async unbindAssetFromMonitorOrchestrated(assetId, userId, options = {}) {
        let { traceId } = options;
        const ctx = { traceId };

        DomainLogger.info(DOMAIN.ORCHESTRATOR, ACTION.UNBIND, `asset:${assetId}`, "Unbinding from monitor", ctx);

        const InventoryAssetService = getInventoryAssetService();
        const existingAsset = await R.findOne("inventory_assets", " id = ? ", [assetId]);
        const oldMonitorId = existingAsset?.current_monitor_id || null;

        traceId = traceId || generateTraceId("orch");
        options.traceId = traceId;
        const trx = await R.begin();
        try {
            let bean;
            await runInTransaction(trx._transaction, async () => {
                bean = await InventoryAssetService.unbindMonitor(assetId, String(userId));
                await OutboxPublisher.enqueue("inventory.asset.unbound", { assetId, userId }, traceId);
            });
            await trx.commit();
            OutboxPublisher.markCommitted(traceId);
            OutboxPublisher.flush(traceId);
            if (oldMonitorId) {
                try {
                    await getStatusPageService().removeMonitorFromDefaultStatusPage(oldMonitorId);
                } catch (spErr) {
                    DomainLogger.warn(DOMAIN.ORCHESTRATOR, ACTION.UNBIND, `asset:${assetId}`, `Non-blocking status page cleanup error: ${spErr.message}`, ctx);
                }
            }
            DomainLogger.info(DOMAIN.ORCHESTRATOR, ACTION.UNBIND, `asset:${assetId}`, "Unbind complete", ctx);
            return { ok: true, bean };
        } catch (e) {
            try { await trx.rollback(); } catch (_) {}
            OutboxPublisher.discard(traceId);
            DomainLogger.error(DOMAIN.ORCHESTRATOR, ACTION.UNBIND, `asset:${assetId}`, `Transaction rolled back: ${e.message}`, ctx);
            throw e;
        }
    }
}

module.exports = InventoryOrchestrator;
