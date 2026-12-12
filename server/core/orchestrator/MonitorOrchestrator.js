/**
 * MonitorOrchestrator.js
 * ============================================================
 * X-NET EMS — Monitor 生命周期核心编排 (分离自 LifecycleOrchestrator)
 */
const { R } = require("redbean-node");
const { runInTransaction } = require("../../utils/transaction-context");
const { DomainLogger, DOMAIN, ACTION } = require("../DomainLogger");
const DomainSequence = require("../DomainSequence");
const OutboxPublisher = require("../OutboxPublisher");
const { generateTraceId } = require("../../utils/generateTraceId");

function getMonitor()               { return require("../../model/monitor"); }
function getInventoryAssetService() { return require("../../services/InventoryAssetService"); }
function getTopologyService()       { return require("../../services/TopologyService"); }
function getStatusPage()            { return require("../../model/status_page"); }
function getStatusPageService()     { return require("../../services/StatusPageService"); }
function getApicache()              { return require("../../modules/apicache"); }

async function _deleteGroupStatusPageAndTag(groupName, ctx = {}) {
    if (!groupName) return;
    const StatusPageService = getStatusPageService();
    const deleted = await StatusPageService.deleteGroupStatusPageAndTag(groupName);
    DomainLogger.info(DOMAIN.STATUS_PAGE, ACTION.DELETE, `group:${groupName}`,
        `StatusPageService.deleteGroupStatusPageAndTag: deleted=${deleted}`, ctx);
}

class MonitorOrchestrator {
    static async _deleteMonitorInternal(monitorId, userId, deletedChildren, options = {}) {
        const { deleteChildren = false, traceId } = options;
        const ctx = { traceId };

        const Monitor              = getMonitor();
        const InventoryAssetService = getInventoryAssetService();
        const TopologyService      = getTopologyService();

        const monitor = await R.findOne("monitor", " id = ? AND user_id = ? ", [monitorId, userId]);
        if (!monitor) {
            return;
        }

        const isGroup    = monitor.type === "group";
        const monitorName = monitor.name;

        try {
            await InventoryAssetService.unbindMonitorByMonitorId(monitorId, String(userId));
            DomainLogger.info(DOMAIN.ORCHESTRATOR, ACTION.UNBIND, monitorId, "Inventory asset unbound", ctx);
        } catch (assetErr) {
            DomainLogger.warn(DOMAIN.ORCHESTRATOR, ACTION.UNBIND, monitorId, `Non-blocking asset unbind error: ${assetErr.message}`, ctx);
        }

        try {
            const severed = await TopologyService.severDownstreamCables(monitorId, ctx);
            await TopologyService.severSelfUpstream(monitorId, ctx);
            DomainLogger.info(DOMAIN.ORCHESTRATOR, ACTION.SEVER, monitorId, `Topology severed. ${severed} downstream(s) cleared.`, ctx);
        } catch (topoErr) {
            DomainLogger.warn(DOMAIN.ORCHESTRATOR, ACTION.SEVER, monitorId, `Non-blocking topology sever error: ${topoErr.message}`, ctx);
        }

        if (isGroup) {
            const children = await Monitor.getChildren(monitorId);

            if (deleteChildren && children && children.length > 0) {
                DomainLogger.info(DOMAIN.ORCHESTRATOR, ACTION.DELETE, monitorId,
                    `Cascade-deleting ${children.length} children`, ctx);
                for (const child of children) {
                    await MonitorOrchestrator._deleteMonitorInternal(child.id, userId, deletedChildren, options);
                    deletedChildren.push(child.id);
                }
            } else if (!deleteChildren) {
                await Monitor.unlinkAllChildren(monitorId);
                DomainLogger.info(DOMAIN.ORCHESTRATOR, ACTION.UNBIND, monitorId, "Children unlinked (orphan promoted to root)", ctx);
            }

            if (monitorName) {
                await _deleteGroupStatusPageAndTag(monitorName, ctx);
            }
        }

        const rawDelete = Monitor.rawDeleteMonitor || Monitor.deleteMonitor;
        await rawDelete.call(Monitor, monitorId, userId);
        DomainLogger.info(DOMAIN.ORCHESTRATOR, ACTION.DELETE, monitorId, "Monitor row deleted", ctx);
    }

    static async deleteMonitorOrchestrated(monitorId, userId, options = {}) {
        let { deleteChildren = false, traceId, io, socket } = options;
        const ctx = { traceId };

        DomainLogger.info(DOMAIN.ORCHESTRATOR, ACTION.DELETE, monitorId,
            `deleteMonitorOrchestrated start (deleteChildren=${deleteChildren})`, ctx);

        const StatusPage = getStatusPage();
        const apicache   = getApicache();

        const monitor = await R.findOne("monitor", " id = ? AND user_id = ? ", [monitorId, userId]);
        if (!monitor) {
            throw new Error(`Monitor ${monitorId} not found or permission denied`);
        }

        const isGroup    = monitor.type === "group";
        const monitorName = monitor.name;
        const deletedChildren = [];

        traceId = traceId || generateTraceId("orch");
        options.traceId = traceId;
        const trx = await R.begin();
        try {
            await runInTransaction(trx._transaction, async () => {
                await MonitorOrchestrator._deleteMonitorInternal(monitorId, userId, deletedChildren, options);
                await OutboxPublisher.enqueue("monitor.monitor.deleted", {
                    monitorId,
                    userId,
                    isGroup,
                    monitorName,
                    deletedChildren,
                    ...DomainSequence.stamp("monitor", traceId),
                }, traceId);
            });
            await trx.commit();
            OutboxPublisher.markCommitted(traceId);
            OutboxPublisher.flush(traceId);
        } catch (e) {
            try { await trx.rollback(); } catch (_) { /* ignore */ }
            OutboxPublisher.discard(traceId);
            DomainLogger.error(DOMAIN.ORCHESTRATOR, ACTION.DELETE, monitorId, `Transaction rolled back: ${e.message}`, ctx);
            throw e;
        }

        // Remove deleted monitor(s) from default X-NET status page and prune empty groups
        try {
            const StatusPageService = getStatusPageService();
            const removedIds = [monitorId, ...deletedChildren];
            for (const removedId of removedIds) {
                await StatusPageService.removeMonitorFromDefaultStatusPage(removedId);
            }
        } catch (spErr) {
            DomainLogger.warn(DOMAIN.ORCHESTRATOR, ACTION.DELETE, monitorId, `Non-blocking default status page cleanup error: ${spErr.message}`, ctx);
        }

        apicache.clear();

        if (isGroup && (io || socket)) {
            try {
                await StatusPage.sendStatusPageList(io, socket);
            } catch (e) {
                DomainLogger.warn(DOMAIN.ORCHESTRATOR, ACTION.BROADCAST, monitorId, `StatusPage broadcast error: ${e.message}`, ctx);
            }
        }

        DomainLogger.info(DOMAIN.ORCHESTRATOR, ACTION.DELETE, monitorId, "deleteMonitorOrchestrated complete", ctx);
        return { ok: true, deletedChildren };
    }
}

module.exports = MonitorOrchestrator;
