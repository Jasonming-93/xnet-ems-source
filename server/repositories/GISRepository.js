/**
 * GISRepository.js
 * ============================================================
 * X-NET EMS — GIS 地理信息仓储层 (GIS Repository)
 *
 * 职责：
 *   - 提供对 monitor 主表和 monitor_assets 表 GIS 属性的直接数据读写服务
 */

const { R } = require("redbean-node");

class GISRepository {
    /**
     * 校验 Monitor 的所有权与存在性
     * @param {number|string} monitorId
     * @param {number|string} userId
     * @returns {Promise<object|null>}
     */
    static async checkOwnership(monitorId, userId) {
        return await R.findOne(
            "monitor",
            "id = ? AND user_id = ?",
            [monitorId, userId]
        );
    }

    /**
     * 更新资产的 GIS 经纬度坐标（若 monitor_assets 记录尚不存在则自动补建）
     * @param {number|string} monitorId
     * @param {number|null} lat
     * @param {number|null} lng
     */
    static async updateCoordinates(monitorId, lat, lng) {
        const exists = await R.getCell(
            "SELECT COUNT(*) FROM monitor_assets WHERE monitor_id = ?",
            [monitorId]
        );
        if (Number(exists) > 0) {
            await R.exec(
                "UPDATE monitor_assets SET lat = ?, lng = ? WHERE monitor_id = ?",
                [lat, lng, monitorId]
            );
        } else {
            await R.exec(
                "INSERT INTO monitor_assets (monitor_id, lat, lng) VALUES (?, ?, ?)",
                [monitorId, lat, lng]
            );
        }
    }

    /**
     * 清空监控项的 GIS 经纬度坐标
     * @param {number|string} monitorId
     */
    static async clearCoordinates(monitorId) {
        await R.exec(
            "UPDATE monitor_assets SET lat = NULL, lng = NULL WHERE monitor_id = ?",
            [monitorId]
        );
    }
}

module.exports = GISRepository;
