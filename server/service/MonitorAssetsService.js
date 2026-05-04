/**
 * MonitorAssetsService.js
 * ============================================================
 * X-NET EMS — 物理资产数据服务层
 *
 * 职责：封装所有 monitor_assets 表的原生 SQL 读写操作。
 * 从 server.js 中剥离，保持主控制器纯净。
 *
 * 关键说明：
 *   - 本表无 `id` 自增列，Redbean ORM 的 store() 会失败。
 *   - 必须使用 R.exec() / R.getCell() 等原生 SQL 方法操作。
 *   - 禁止回退到 Redbean bean.store() 模式。
 */

const { R } = require("redbean-node");

// ─────────────────────────────────────────────────────────
// 内部工具：坐标合法性校验
// ─────────────────────────────────────────────────────────

/**
 * 将任意输入安全解析为浮点坐标，如果不合法则返回 null。
 * 合法范围：纬度 [-90, 90]，经度 [-180, 180]
 * @param {*}        value - 原始输入
 * @param {"lat"|"lng"} type - 坐标类型
 * @returns {number|null}
 */
function sanitizeCoord(value, type) {
    if (value === null || value === undefined || value === "") {
        return null;
    }
    const num = parseFloat(value);
    if (isNaN(num) || !isFinite(num)) {
        return null;
    }
    if (type === "lat" && (num < -90 || num > 90)) {
        return null;
    }
    if (type === "lng" && (num < -180 || num > 180)) {
        return null;
    }
    return num;
}

/**
 * 清洗 MAC 地址：只允许标准 HH:HH:HH:HH:HH:HH 格式或空值。
 * 不合法的字符串返回 null 而非抛出异常。
 * @param {*} value
 * @returns {string|null}
 */
function sanitizeMac(value) {
    if (!value) return null;
    const s = String(value).trim();
    // 支持冒号和连字符两种分隔
    if (/^([0-9A-Fa-f]{2}[:\-]){5}[0-9A-Fa-f]{2}$/.test(s)) {
        return s.toUpperCase().replace(/-/g, ":");
    }
    // 如果格式不对，丢弃（防止乱码入库）
    return null;
}

/**
 * 从前端请求 payload 中提取物理资产字段，进行合法性校验后返回规范化数据对象。
 * @param {object} monitor - 前端传来的完整 monitor 对象
 * @returns {object} 规范化并已校验的物理资产数据
 */
function extractPhysicalAssetData(monitor) {
    const lat = sanitizeCoord(monitor.latitude,  "lat");
    const lng = sanitizeCoord(monitor.longitude, "lng");

    if ((monitor.latitude !== undefined && monitor.latitude !== null && monitor.latitude !== "") && lat === null) {
        console.warn(`[MonitorAssetsService] Invalid latitude value discarded: ${monitor.latitude}`);
    }
    if ((monitor.longitude !== undefined && monitor.longitude !== null && monitor.longitude !== "") && lng === null) {
        console.warn(`[MonitorAssetsService] Invalid longitude value discarded: ${monitor.longitude}`);
    }

    return {
        latitude:        lat,
        longitude:       lng,
        macAddress:      sanitizeMac(monitor.macAddress),
        physicalStatus:  monitor.physicalStatus ?? null,
        district:        monitor.district       ?? null,
        device_role:     monitor.device_role    || "standard",
        upstream_data_id:  monitor.upstream_data_id  || null,
        data_cable_type:   monitor.data_cable_type   || null,
        upstream_power_id: monitor.upstream_power_id || null,
        power_cable_type:  monitor.power_cable_type  || null,
        pppoe_username:  monitor.pppoe_username  ?? null,
    };
}

/**
 * 前端 monitor payload 中不应写入 monitor 核心表的物理资产字段清单。
 * 在 addMonitor / editMonitor 的 bean.import(monitor) 之前必须调用此函数清洗。
 * @param {object} monitor - 前端传来的完整 monitor 对象（会被原地修改）
 */
function cleanPhysicalFieldsFromMonitor(monitor) {
    const frontendOnlyProperties = [
        "humanReadableInterval",
        "globalpingdnsresolvetypeoptions",
        "responsecheck",
        // 物理资产字段（已迁移到 monitor_assets 表）
        "latitude",
        "longitude",
        "macAddress",
        "mac_address",
        "physicalStatus",
        "physical_status",
        "district",
        "device_role",
        "upstream_data_id",
        "data_cable_type",
        "upstream_power_id",
        "power_cable_type",
        "pppoe_username",
    ];
    for (const prop of frontendOnlyProperties) {
        if (prop in monitor) {
            delete monitor[prop];
        }
    }
}

/**
 * 新增设备时，向 monitor_assets 插入一条物理资产记录。
 * @param {number} monitorId  - 刚创建的 monitor 的 ID (bean.id)
 * @param {object} assetData  - 由 extractPhysicalAssetData() 返回的数据对象
 */
async function insertMonitorAsset(monitorId, assetData) {
    const cablesJson = JSON.stringify({
        upstream_data_id:  assetData.upstream_data_id,
        data_cable_type:   assetData.data_cable_type,
        upstream_power_id: assetData.upstream_power_id,
        power_cable_type:  assetData.power_cable_type,
    });

    await R.exec(
        "INSERT INTO monitor_assets (monitor_id, lat, lng, role, mac_address, physical_status, district, pppoe_username, cables) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
            monitorId,
            assetData.latitude,
            assetData.longitude,
            assetData.device_role,
            assetData.macAddress,
            assetData.physicalStatus,
            assetData.district,
            assetData.pppoe_username,
            cablesJson,
        ]
    );
}

/**
 * 编辑设备时，对 monitor_assets 执行 UPSERT 操作（有则更新，无则插入）。
 * 内部会对坐标和 MAC 地址做二次校验，确保不写入非法数据。
 * @param {number} monitorId  - monitor 的 ID (bean.id)
 * @param {object} monitor    - 前端传来的完整 monitor 对象（物理字段尚未清洗）
 */
async function upsertMonitorAsset(monitorId, monitor) {
    // 对 upsert 路径同样做坐标校验
    const lat = sanitizeCoord(monitor.latitude,  "lat");
    const lng = sanitizeCoord(monitor.longitude, "lng");
    const mac = sanitizeMac(monitor.macAddress);

    const cablesJson = JSON.stringify({
        upstream_data_id:  monitor.upstream_data_id  || null,
        data_cable_type:   monitor.data_cable_type   || null,
        upstream_power_id: monitor.upstream_power_id || null,
        power_cable_type:  monitor.power_cable_type  || null,
    });

    const exists = await R.getCell(
        "SELECT COUNT(*) FROM monitor_assets WHERE monitor_id = ?",
        [monitorId]
    );

    if (exists > 0) {
        await R.exec(
            "UPDATE monitor_assets SET lat=?, lng=?, role=?, mac_address=?, physical_status=?, district=?, pppoe_username=?, cables=? WHERE monitor_id=?",
            [
                lat,
                lng,
                monitor.device_role    || "standard",
                mac,
                monitor.physicalStatus ?? null,
                monitor.district       ?? null,
                monitor.pppoe_username ?? null,
                cablesJson,
                monitorId,
            ]
        );
    } else {
        await R.exec(
            "INSERT INTO monitor_assets (monitor_id, lat, lng, role, mac_address, physical_status, district, pppoe_username, cables) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
                monitorId,
                lat,
                lng,
                monitor.device_role    || "standard",
                mac,
                monitor.physicalStatus ?? null,
                monitor.district       ?? null,
                monitor.pppoe_username ?? null,
                cablesJson,
            ]
        );
    }
}

/**
 * 删除设备时，级联删除对应的物理资产记录。
 * @param {number} monitorId
 */
async function deleteMonitorAsset(monitorId) {
    await R.exec(
        "DELETE FROM monitor_assets WHERE monitor_id = ?",
        [monitorId]
    );
}

module.exports = {
    extractPhysicalAssetData,
    cleanPhysicalFieldsFromMonitor,
    insertMonitorAsset,
    upsertMonitorAsset,
    deleteMonitorAsset,
    // 导出内部工具供单元测试使用
    _sanitizeCoord: sanitizeCoord,
    _sanitizeMac:   sanitizeMac,
};
