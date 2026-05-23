/**
 * TopologyService.js
 * ============================================================
 * X-NET EMS — 拓扑领域服务 (Topology Domain Service)
 *
 * 职责：
 *   - 统一管理所有 cables JSON / upstream_data_id / upstream_power_id / line_path 逻辑
 *   - 提供拓扑连接的建立、断开、对账清洗服务
 *   - 禁止其他领域（Monitor/Inventory/GIS/Socket）直接操作 cables JSON
 *
 * 领域边界：
 *   - 只读写 monitor_assets 中的拓扑相关字段（cables, line_path）
 *   - 不直接操作 monitor 主表
 *   - 不触发 WebSocket 广播（由 Orchestrator/EventBus 负责）
 */

const { R } = require("redbean-node");
const { DomainLogger, DOMAIN, ACTION } = require("../core/DomainLogger");

class TopologyService {

    /**
     * 获取指定 Monitor 的拓扑线缆配置
     * @param {number} monitorId
     * @returns {Promise<{upstream_data_id: number|null, data_cable_type: string|null, upstream_power_id: number|null, power_cable_type: string|null, path: Array}>}
     */
    static async getCables(monitorId) {
        const TopologyRepository = require("../repositories/TopologyRepository");
        const asset = await TopologyRepository.findCables(monitorId);
        if (!asset || !asset.cables) {
            return { upstream_data_id: null, data_cable_type: null, upstream_power_id: null, power_cable_type: null, path: [] };
        }
        try {
            return JSON.parse(asset.cables);
        } catch {
            return { upstream_data_id: null, data_cable_type: null, upstream_power_id: null, power_cable_type: null, path: [] };
        }
    }

    /**
     * 更新线缆路径（快速专用更新，不影响 upstream 配置）
     * @param {number} monitorId
     * @param {Array}  pathData - [[lat, lng], ...]
     * @param {object} [ctx]    - traceId 上下文
     */
    static async updateLinePath(monitorId, pathData, ctx = {}) {
        const pathJson = JSON.stringify(pathData || []);
        const TopologyRepository = require("../repositories/TopologyRepository");
        await TopologyRepository.updateLinePath(monitorId, pathJson);
        DomainLogger.debug(DOMAIN.TOPOLOGY, ACTION.UPDATE, monitorId, `Updated line_path (${(pathData || []).length} points)`, ctx);
    }

    /**
     * 设置 upstream 数据线和电力线连接（建立拓扑关系）
     * @param {number} monitorId
     * @param {object} cablesData - { upstream_data_id, data_cable_type, upstream_power_id, power_cable_type, path }
     * @param {object} [ctx]
     */
    static async setCables(monitorId, cablesData, ctx = {}) {
        // 先读取现有 cables，做 merge（防止覆盖其他字段）
        const existing = await TopologyService.getCables(monitorId);
        const merged = { ...existing, ...cablesData };
        const cablesJson = JSON.stringify(merged);

        const TopologyRepository = require("../repositories/TopologyRepository");
        await TopologyRepository.updateCablesAndPath(monitorId, cablesJson);

        // 同步更新 monitor_topology_edges 表
        await TopologyRepository.deleteEdgesByDestination(monitorId);

        if (merged.upstream_data_id) {
            await TopologyRepository.insertEdge(merged.upstream_data_id, monitorId, "data");
        }
        if (merged.upstream_power_id) {
            await TopologyRepository.insertEdge(merged.upstream_power_id, monitorId, "power");
        }

        DomainLogger.info(DOMAIN.TOPOLOGY, ACTION.UPDATE, monitorId, `Cables updated: upstream_data=${merged.upstream_data_id}, upstream_power=${merged.upstream_power_id}`, ctx);

        // Emit edge removed
        const affectedDownstreams = [monitorId];
        if (existing.upstream_data_id && Number(existing.upstream_data_id) !== Number(merged.upstream_data_id)) {
            await TopologyService.emitEdgeRemoved(Number(existing.upstream_data_id), affectedDownstreams, ctx.traceId);
        }
        if (existing.upstream_power_id && Number(existing.upstream_power_id) !== Number(merged.upstream_power_id)) {
            await TopologyService.emitEdgeRemoved(Number(existing.upstream_power_id), affectedDownstreams, ctx.traceId);
        }
    }

    /**
     * 断开指定节点的所有上游连接（当该节点自身被删除前调用）
     * 清空 cables 中 upstream_data_id 和 upstream_power_id
     * @param {number} monitorId - 被删除的节点 ID
     * @param {object} [ctx]
     */
    static async severSelfUpstream(monitorId, ctx = {}) {
        const TopologyRepository = require("../repositories/TopologyRepository");
        const asset = await TopologyRepository.findCables(monitorId);
        if (!asset || !asset.cables) return;

        let cables = {};
        try { cables = JSON.parse(asset.cables); } catch { return; }

        const upstreamDataId = cables.upstream_data_id;
        const upstreamPowerId = cables.upstream_power_id;

        cables.upstream_data_id  = null;
        cables.upstream_power_id = null;

        await TopologyRepository.updateCablesAndPath(monitorId, JSON.stringify(cables), '[]');

        // 清除入边
        await TopologyRepository.deleteEdgesByDestination(monitorId);

        DomainLogger.info(DOMAIN.TOPOLOGY, ACTION.SEVER, monitorId, "Severed own upstream references", ctx);

        // Emit edge removed
        const affectedDownstreams = [monitorId];
        if (upstreamDataId) {
            await TopologyService.emitEdgeRemoved(Number(upstreamDataId), affectedDownstreams, ctx.traceId);
        }
        if (upstreamPowerId) {
            await TopologyService.emitEdgeRemoved(Number(upstreamPowerId), affectedDownstreams, ctx.traceId);
        }
    }

    /**
     * 核心方法：当 deletedMonitorId 被删除时，
     * 扫描所有下游节点，清除指向该 ID 的 cables 引用，并清空 line_path。
     *
     * @param {number} deletedMonitorId - 被删除的上游节点 ID
     * @param {object} [ctx]            - traceId 上下文
     * @returns {Promise<number>}       - 受影响的下游节点数量
     */
    static async severDownstreamCables(deletedMonitorId, ctx = {}) {
        // [CRITICAL TASK 3] 优先读 edge 表以彻底消灭 LIKE '%json%' SQL 查询！
        const TopologyRepository = require("../repositories/TopologyRepository");
        const edges = await TopologyRepository.findEdgesBySource(deletedMonitorId);

        let affected = 0;

        for (const edge of edges) {
            const dstId = edge.dst_monitor_id;
            const asset = await TopologyRepository.findCables(dstId);
            if (!asset || !asset.cables) continue;

            let cables = {};
            try { cables = JSON.parse(asset.cables); } catch { continue; }

            let modified = false;

            if (cables.upstream_data_id === deletedMonitorId) {
                cables.upstream_data_id = null;
                modified = true;
            }
            if (cables.upstream_power_id === deletedMonitorId) {
                cables.upstream_power_id = null;
                modified = true;
            }

            if (modified) {
                await TopologyRepository.updateCablesAndPath(dstId, JSON.stringify(cables), '[]');
                DomainLogger.info(
                    DOMAIN.TOPOLOGY, ACTION.SEVER, dstId,
                    `Severed downstream cable reference to deleted monitor=${deletedMonitorId}`,
                    ctx
                );
                affected++;
            }
        }

        // 清除所有出边
        await TopologyRepository.deleteEdgesBySource(deletedMonitorId);

        if (affected > 0) {
            DomainLogger.info(DOMAIN.TOPOLOGY, ACTION.RECONCILE, deletedMonitorId,
                `Downstream cable severance complete. ${affected} node(s) updated.`, ctx);
        }

        // Emit edge removed
        const affectedDownstreams = edges.map(e => Number(e.dst_monitor_id));
        if (affectedDownstreams.length > 0) {
            await TopologyService.emitEdgeRemoved(deletedMonitorId, affectedDownstreams, ctx.traceId);
        }

        return affected;
    }

    /**
     * 全量对账：扫描数据库中所有 cables 字段，找出指向已不存在的 Monitor 的悬空指针，
     * 自动清洗并同步/重建 monitor_topology_edges 表。
     *
     * @param {object} [ctx]
     * @returns {Promise<number>} - 清洗的悬空引用数量
     */
    static async reconcileAll(ctx = {}) {
        DomainLogger.info(DOMAIN.TOPOLOGY, ACTION.RECONCILE, "*", "Starting full topology reconciliation...", ctx);

        const TopologyRepository = require("../repositories/TopologyRepository");
        const allAssets = await TopologyRepository.findAllAssetsWithCables();
        let totalFixed = 0;

        // 全量重建边表缓存
        await TopologyRepository.deleteAllEdges();

        for (const asset of allAssets) {
            let cables = {};
            try { cables = JSON.parse(asset.cables); } catch { continue; }

            let modified = false;

            // 校验 upstream_data_id
            if (cables.upstream_data_id) {
                const exists = await TopologyRepository.checkMonitorExists(cables.upstream_data_id);
                if (!exists) {
                    DomainLogger.warn(DOMAIN.TOPOLOGY, ACTION.RECONCILE, asset.monitor_id,
                        `Dangling upstream_data_id=${cables.upstream_data_id} — clearing`, ctx);
                    cables.upstream_data_id = null;
                    modified = true;
                } else {
                    await TopologyRepository.insertEdge(cables.upstream_data_id, asset.monitor_id, "data");
                }
            }

            // 校验 upstream_power_id
            if (cables.upstream_power_id) {
                const exists = await TopologyRepository.checkMonitorExists(cables.upstream_power_id);
                if (!exists) {
                    DomainLogger.warn(DOMAIN.TOPOLOGY, ACTION.RECONCILE, asset.monitor_id,
                        `Dangling upstream_power_id=${cables.upstream_power_id} — clearing`, ctx);
                    cables.upstream_power_id = null;
                    modified = true;
                } else {
                    await TopologyRepository.insertEdge(cables.upstream_power_id, asset.monitor_id, "power");
                }
            }

            if (modified) {
                await TopologyRepository.updateCablesAndPath(asset.monitor_id, JSON.stringify(cables), '[]');
                totalFixed++;
            }
        }

        DomainLogger.info(DOMAIN.TOPOLOGY, ACTION.RECONCILE, "*",
            `Reconciliation complete. Fixed ${totalFixed} dangling reference(s).`, ctx);

        return totalFixed;
    }

    /**
     * Emit edge removed event via OutboxPublisher
     */
    static async emitEdgeRemoved(monitorId, affectedDownstreams, traceId) {
        const OutboxPublisher = require("../core/OutboxPublisher");
        const DomainSequence = require("../core/DomainSequence");

        const payload = {
            monitorId,
            affectedDownstreams,
            seq: DomainSequence.next("topology"),
            userId: 1, // Uptime-kuma userId fallback
        };

        if (traceId) {
            await OutboxPublisher.enqueue("topology.edge.removed", payload, traceId);
        } else {
            const fallbackTraceId = `topo-fallback-${Date.now()}`;
            await OutboxPublisher.enqueue("topology.edge.removed", payload, fallbackTraceId);
            OutboxPublisher.flush(fallbackTraceId);
        }
    }
}

module.exports = TopologyService;
