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
     * 更新资产的 GIS 经纬度坐标
     * @param {number|string} monitorId
     * @param {number} lat
     * @param {number} lng
     */
    static async updateCoordinates(monitorId, lat, lng) {
        await R.exec(
            "UPDATE monitor_assets SET lat = ?, lng = ? WHERE monitor_id = ?",
            [lat, lng, monitorId]
        );
    }
}

module.exports = GISRepository;
