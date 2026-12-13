const { BeanModel } = require("redbean-node/dist/bean-model");
const { R } = require("redbean-node");

class Group extends BeanModel {
    /**
     * Return an object that ready to parse to JSON for public Only show
     * necessary data to public
     * @param {boolean} showTags Should the JSON include monitor tags
     * @param {boolean} certExpiry Should JSON include info about
     * certificate expiry?
     * @returns {Promise<object>} Object ready to parse
     */
    async toPublicJSON(showTags = false, certExpiry = false) {
        let monitorBeanList = await this.getMonitorList();
        let monitorList = [];

        // [N+1 修复] 批量预加载当前组内所有设备的物理资产数据
        // 原来：每个 monitor.toPublicJSON() 都单独查一次 monitor_assets（N次查询）
        // 现在：一次性 IN 查询拿全组数据，建 Map 缓存后分发给各 monitor（1次查询）
        const monitorIds = monitorBeanList.map((b) => b.id);
        let assetMap = new Map();
        if (monitorIds.length > 0) {
            const placeholders = monitorIds.map(() => "?").join(",");
            const assetRows = await R.getAll(
                `SELECT * FROM monitor_assets WHERE monitor_id IN (${placeholders})`,
                monitorIds
            );
            for (const row of assetRows) {
                assetMap.set(row.monitor_id, row);
            }
            try {
                const snRows = await R.getAll(
                    `SELECT current_monitor_id, serial_number FROM inventory_assets WHERE current_monitor_id IN (${placeholders}) AND serial_number IS NOT NULL`,
                    monitorIds
                );
                for (const snRow of snRows) {
                    if (snRow.current_monitor_id && snRow.serial_number && String(snRow.serial_number).trim()) {
                        const existing = assetMap.get(snRow.current_monitor_id) || {};
                        existing.serial_number = String(snRow.serial_number).trim();
                        assetMap.set(snRow.current_monitor_id, existing);
                    }
                }
            } catch (_) { /* ignore if inventory_assets not migrated yet */ }
        }

        for (let bean of monitorBeanList) {
            const preloadedAsset = assetMap.get(bean.id) ?? null;
            monitorList.push(await bean.toPublicJSON(showTags, certExpiry, preloadedAsset));
        }

        return {
            id: this.id,
            name: this.name,
            weight: this.weight,
            monitorList,
        };
    }


    /**
     * Get all monitors
     * @returns {Promise<Bean[]>} List of monitors
     */
    async getMonitorList() {
        return R.convertToBeans(
            "monitor",
            await R.getAll(
                `
            SELECT monitor.*, monitor_group.send_url, monitor_group.custom_url FROM monitor, monitor_group
            WHERE monitor.id = monitor_group.monitor_id
            AND group_id = ?
            ORDER BY monitor_group.weight
        `,
                [this.id]
            )
        );
    }
}

module.exports = Group;
