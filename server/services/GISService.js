/**
 * GISService.js
 * ============================================================
 * X-NET EMS — GIS 地理信息领域服务
 *
 * 职责：
 *   - 管理 Monitor 的地理坐标（lat / lng）
 *   - 管理 Monitor 的线缆路径（cable path）
 *   - 禁止 Socket Handler 直接执行 R.exec("UPDATE monitor_assets ...")
 *
 * 从 monitor-socket-handler.js updateMonitorCoordsHandler 迁移（PHASE 3 TASK 2）。
 *
 * 依赖关系（符合领域隔离规则）：
 *   GISService → redbean-node (DB) + DomainLogger
 *   不得 require Orchestrator / Socket Handler / ACL。
 */

const { R } = require("redbean-node");
const { log } = require("../../src/util");

class GISService {

    /**
     * 更新 Monitor 的 GIS 坐标。
     * 包含：权限校验 → 坐标验证 → 数据库写入。
     *
     * BEFORE (monitor-socket-handler.js inline):
     *   await R.exec("UPDATE monitor_assets SET lat=?, lng=? WHERE monitor_id=?", ...)
     *
     * AFTER:
     *   await GISService.updateCoords(monitorId, userId, lat, lng)
     *
     * @param {number|string} monitorId
     * @param {number|string} userId      - 操作用户（用于所有权校验）
     * @param {number|string} lat
     * @param {number|string} lng
     * @returns {Promise<{ lat: number, lng: number }>}
     * @throws {Error} 坐标无效 | 权限拒绝
     */
    static async updateCoords(monitorId, userId, lat, lng) {
        const parsedLat = parseFloat(lat);
        const parsedLng = parseFloat(lng);

        // ── 坐标合法性验证 ─────────────────────────────────────────
        if (
            isNaN(parsedLat) || isNaN(parsedLng) ||
            parsedLat < -90  || parsedLat > 90   ||
            parsedLng < -180 || parsedLng > 180
        ) {
            throw new Error(`GISService.updateCoords: Invalid coordinates lat=${lat} lng=${lng}`);
        }

        // ── 所有权校验 ────────────────────────────────────────────
        const GISRepository = require("../repositories/GISRepository");
        const ownership = await GISRepository.checkOwnership(monitorId, userId);
        if (!ownership) {
            throw new Error(`GISService.updateCoords: Permission denied — monitor ${monitorId} not found or not owned by user ${userId}`);
        }

        // ── 写入坐标 ──────────────────────────────────────────────
        await GISRepository.updateCoordinates(monitorId, parsedLat, parsedLng);

        // 同步更新关联的区域 MikroTik 根节点及库存资产坐标（如存在）
        try {
            await R.exec(
                "UPDATE regional_mikrotik_roots SET latitude = ?, longitude = ?, updated_at = CURRENT_TIMESTAMP WHERE monitor_id = ?",
                [parsedLat, parsedLng, monitorId]
            );
        } catch (syncErr) {
            if (!String(syncErr?.message || "").includes("no such table")) {
                log.warn("GISService", `Sync regional_mikrotik_roots coords failed for monitor ${monitorId}: ${syncErr.message}`);
            }
        }
        try {
            await R.exec(
                "UPDATE inventory_assets SET latitude = ?, longitude = ?, updated_at = CURRENT_TIMESTAMP WHERE current_monitor_id = ?",
                [parsedLat, parsedLng, monitorId]
            );
        } catch (syncErr) {
            if (!String(syncErr?.message || "").includes("no such table")) {
                log.warn("GISService", `Sync inventory_assets coords failed for monitor ${monitorId}: ${syncErr.message}`);
            }
        }

        log.info("GISService", `updateCoords: monitor=${monitorId} lat=${parsedLat} lng=${parsedLng}`);

        return { lat: parsedLat, lng: parsedLng };
    }

    /**
     * 清空 Monitor 的 GIS 坐标（资产坐标被清空时同步）。
     *
     * @param {number|string} monitorId
     * @param {number|string} userId
     * @returns {Promise<void>}
     */
    static async clearCoords(monitorId, userId) {
        const GISRepository = require("../repositories/GISRepository");
        const ownership = await GISRepository.checkOwnership(monitorId, userId);
        if (!ownership) {
            throw new Error(`GISService.clearCoords: Permission denied — monitor ${monitorId} not found or not owned by user ${userId}`);
        }
        await GISRepository.clearCoordinates(monitorId);
        log.info("GISService", `clearCoords: monitor=${monitorId}`);
    }

    /**
     * 更新 Monitor 线缆路径（GIS 连线坐标数组）。
     * 包含：权限校验 → 数据格式验证 → 写入（委托 MonitorAssetsService）。
     *
     * BEFORE: updateLinePath handler 中已经委托 MonitorAssetsService，此方法是未来扩展预留。
     *
     * @param {number|string} monitorId
     * @param {number|string} userId
     * @param {Array}         pathData    - GeoJSON 坐标数组
     * @returns {Promise<void>}
     */
    static async updateLinePath(monitorId, userId, pathData) {
        if (!Array.isArray(pathData)) {
            throw new Error("GISService.updateLinePath: pathData must be an Array");
        }

        // ── 所有权校验 ────────────────────────────────────────────
        const GISRepository = require("../repositories/GISRepository");
        const ownership = await GISRepository.checkOwnership(monitorId, userId);
        if (!ownership) {
            throw new Error(`GISService.updateLinePath: Permission denied — monitor ${monitorId} not owned by user ${userId}`);
        }

        // ── 委托 MonitorAssetsService 执行写入 ────────────────────
        const { updateLinePath } = require("../service/MonitorAssetsService");
        await updateLinePath(monitorId, pathData);

        log.info("GISService", `updateLinePath: monitor=${monitorId} points=${pathData.length}`);
    }
}

module.exports = GISService;
