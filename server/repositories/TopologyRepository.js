/**
 * TopologyRepository.js
 * ============================================================
 * X-NET EMS — 拓扑领域仓储层 (Topology Repository)
 *
 * 职责：
 *   - 提供对 monitor_assets 和 monitor_topology_edges 的直接 DML/DQL 操作
 *   - 支持事务传递与底层连接解耦
 */

const { R } = require("redbean-node");

class TopologyRepository {
    /**
     * 根据 monitorId 查询拓扑资产属性
     */
    static async findCables(monitorId) {
        return await R.findOne("monitor_assets", " monitor_id = ? ", [monitorId]);
    }

    /**
     * 更新线缆路径（同步写入 cables.path 与 line_path，避免读写分叉）
     */
    static async updateLinePath(monitorId, pathJson) {
        const asset = await R.findOne("monitor_assets", " monitor_id = ? ", [monitorId]);
        let cables = {};
        if (asset && asset.cables) {
            try {
                cables = typeof asset.cables === "string" ? JSON.parse(asset.cables) : asset.cables;
                if (!cables || typeof cables !== "object" || Array.isArray(cables)) {
                    cables = {};
                }
            } catch (_) {
                cables = {};
            }
        }
        try {
            cables.path = typeof pathJson === "string" ? JSON.parse(pathJson) : pathJson;
        } catch (_) {
            cables.path = [];
        }
        await R.exec(
            "UPDATE monitor_assets SET cables = ?, line_path = ? WHERE monitor_id = ?",
            [JSON.stringify(cables), pathJson, monitorId]
        );
    }

    /**
     * 更新 cables 字段并重置 line_path
     */
    static async updateCablesAndPath(monitorId, cablesJson, pathJson = null) {
        if (pathJson !== null) {
            await R.exec(
                "UPDATE monitor_assets SET cables = ?, line_path = ? WHERE monitor_id = ?",
                [cablesJson, pathJson, monitorId]
            );
        } else {
            await R.exec(
                "UPDATE monitor_assets SET cables = ? WHERE monitor_id = ?",
                [cablesJson, monitorId]
            );
        }
    }

    /**
     * 清除指定节点为目标的所有拓扑连线边
     */
    static async deleteEdgesByDestination(dstMonitorId) {
        await R.exec("DELETE FROM monitor_topology_edges WHERE dst_monitor_id = ?", [dstMonitorId]);
    }

    /**
     * 清除以指定节点为源头的所有拓扑连线边
     */
    static async deleteEdgesBySource(srcMonitorId) {
        await R.exec("DELETE FROM monitor_topology_edges WHERE src_monitor_id = ?", [srcMonitorId]);
    }

    /**
     * 插入拓扑连线边
     */
    static async insertEdge(srcMonitorId, dstMonitorId, type) {
        await R.exec(
            "INSERT INTO monitor_topology_edges (src_monitor_id, dst_monitor_id, type) VALUES (?, ?, ?)",
            [Number(srcMonitorId), Number(dstMonitorId), type]
        );
    }

    /**
     * 获取以某节点为源头的所有拓扑连线边
     */
    static async findEdgesBySource(srcMonitorId) {
        return await R.getAll(
            "SELECT dst_monitor_id, type FROM monitor_topology_edges WHERE src_monitor_id = ?",
            [srcMonitorId]
        );
    }

    /**
     * 批量查询一组 monitorId 对应的 monitor_assets 行
     */
    static async findAssetsByMonitorIds(monitorIds) {
        if (!monitorIds || monitorIds.length === 0) return [];
        const placeholders = monitorIds.map(() => "?").join(",");
        return await R.getAll(
            `SELECT monitor_id, cables FROM monitor_assets WHERE monitor_id IN (${placeholders})`,
            monitorIds
        );
    }

    /**
     * 删除所有拓扑连线边
     */
    static async deleteAllEdges() {
        await R.exec("DELETE FROM monitor_topology_edges");
    }

    /**
     * 获取所有带有线缆配置的资产
     */
    static async findAllAssetsWithCables() {
        return await R.getAll("SELECT monitor_id, cables FROM monitor_assets WHERE cables IS NOT NULL");
    }

    /**
     * 检查某个 Monitor 是否存在
     */
    static async checkMonitorExists(monitorId) {
        const count = await R.getCell("SELECT COUNT(*) FROM monitor WHERE id = ?", [monitorId]);
        return Number(count) > 0;
    }
}

module.exports = TopologyRepository;
