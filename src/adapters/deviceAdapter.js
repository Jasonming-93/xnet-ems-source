/**
 * X-NET EMS — Data Adapter Layer (数据适配层)
 * ============================================================
 * 职责：将 Uptime Kuma 的原始数据结构 (monitorList, heartbeatList) 
 * 转换为标准化设备模型，供 GeoMap 等 UI 组件统一消费。
 *
 * 核心原则：
 * 1. 纯数据映射：仅处理字段映射、重命名、null 清洗。
 * 2. 零业务逻辑：无 up/down 状态衍生、无告警判定、无关系推导。
 * 3. 状态透传：status 字段直接使用传入的原始状态值。
 * @module adapters/deviceAdapter
 */

/**
 * @typedef {object} DeviceLink
 * @property {string} data  - 数据链路线缆类型
 * @property {string} power - 供电链路线缆类型
 */

/**
 * @typedef {object} UpstreamLink
 * @property {number|null} dataId    - 上游数据链路设备 ID
 * @property {number|null} powerId   - 上游供电链路设备 ID
 */

/**
 * @typedef {object} StandardDevice
 * @property {number}       id          - 设备唯一标识
 * @property {string}       name        - 设备显示名称
 * @property {number}       status      - 原始状态码 (0/1/2/3) 直接透传
 * @property {number}       lat         - 纬度
 * @property {number}       lng         - 经度
 * @property {string}       role        - 设备角色
 * @property {string|null}  lastSeen    - 最近心跳时间
 * @property {number|null}  uptime      - 可用率
 * @property {DeviceLink}   links       - 线缆链路信息透传
 * @property {UpstreamLink} upstream    - 上游链路 ID 透传
 * @property {string}       hostname    - 管理后台地址
 * @property {string}       mac         - MAC 地址
 * @property {string|null}  pppoeUser   - PPPoE 用户名
 * @property {Array}        tags        - 标签集合
 * @property {string|null}  district    - 区域/地区标签
 */

/**
 * 安全解析浮点坐标
 * @param {*} value - 待解析的坐标值
 * @returns {number|null}
 */
function safeCoord(value) {
    const num = parseFloat(value);
    return isNaN(num) ? null : num;
}

/**
 * 将一条 Kuma monitor 原始记录转换为标准设备模型 (纯映射)
 * @param {object} rawMonitor - 原始 monitor 对象
 * @param {number} currentStatus - 外部解析好的当前原始状态值
 * @param {string|null} lastSeen - 外部解析好的最后心跳时间
 * @param {number|null} uptime - 可用率
 * @returns {StandardDevice|null} 转换后的标准设备，无有效坐标时返回 null
 */
export function toStandardDevice(rawMonitor, currentStatus, lastSeen, uptime) {
    const lat = safeCoord(rawMonitor.latitude);
    const lng = safeCoord(rawMonitor.longitude);

    // 无有效坐标 → 数据清洗拦截
    if (lat === null || lng === null) {
        return null;
    }

    return {
        // ── 基础身份 ──
        id:       rawMonitor.id,
        name:     rawMonitor.name || "",

        // ── 状态透传 (无二次计算) ──
        status:   currentStatus,
        lastSeen: lastSeen,
        uptime:   uptime,

        // ── 地理坐标 ──
        lat,
        lng,

        // ── 字段透传 ──
        role: rawMonitor.device_role || "standard",

        links: {
            data:  rawMonitor.data_cable_type  || null,
            power: rawMonitor.power_cable_type || null,
        },

        upstream: {
            dataId:  rawMonitor.upstream_data_id  ? Number(rawMonitor.upstream_data_id)  : null,
            powerId: rawMonitor.upstream_power_id ? Number(rawMonitor.upstream_power_id) : null,
        },

        // ── 管理信息字段清洗 ──
        hostname:  rawMonitor.hostname || rawMonitor.url || "",
        mac:       rawMonitor.mac || rawMonitor.macAddress || rawMonitor.mac_address || "",
        pppoeUser: rawMonitor.pppoe_username || null,
        district:  rawMonitor.district || null,
        tags:      rawMonitor.tags || [],
    };
}

/**
 * 批量转换：聚合数据源并映射出标准化设备列表
 * @param {object} options
 * @param {Array}  options.publicGroupList       - $root.publicGroupList
 * @param {object} options.monitorList           - $root.monitorList
 * @param {object} options.publicLastHeartbeatList - $root.publicLastHeartbeatList
 * @param {object} options.lastHeartbeatList     - $root.lastHeartbeatList
 * @param {object} options.uptimeList            - $root.uptimeList
 * @returns {StandardDevice[]} 纯结构化化设备列表
 */
export function buildStandardDeviceList({
    publicGroupList = [],
    monitorList = {},
    publicLastHeartbeatList = {},
    lastHeartbeatList = {},
    uptimeList = {},
} = {}) {
    const seen = new Set();
    const result = [];

    for (const group of publicGroupList) {
        if (!group.monitorList) {
            continue;
        }

        for (const m of group.monitorList) {
            if (seen.has(m.id)) {
                continue;
            }
            seen.add(m.id);

            const fullData = monitorList[m.id]
                ? { ...m, ...monitorList[m.id] }
                : m;

            // 获取最新状态与心跳时间 (数据 Join)
            let currentStatus = fullData.status;
            let lastSeen = null;
            if (publicLastHeartbeatList[m.id]) {
                currentStatus = publicLastHeartbeatList[m.id].status;
                lastSeen = publicLastHeartbeatList[m.id].time || null;
            } else if (lastHeartbeatList[m.id]) {
                currentStatus = lastHeartbeatList[m.id].status;
                lastSeen = lastHeartbeatList[m.id].time || null;
            }
            
            // 获取可用率
            const uptimeKey = `${m.id}_24`;
            const uptime = uptimeList[uptimeKey] != null ? Number(uptimeList[uptimeKey]) : null;

            const device = toStandardDevice(fullData, currentStatus, lastSeen, uptime);
            if (device) {
                result.push(device);
            }
        }
    }

    return result;
}
