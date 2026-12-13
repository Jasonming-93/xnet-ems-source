/**
 * deviceMapper.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — 纯数据映射层 (Architecture Simplification Phase)
 *
 * 核心职责：将 Socket/REST 的 raw 转换成 UI StandardDevice。
 * 限制：
 * - 无 guard
 * - 无 cache / resolver 依赖
 * - 纯粹的纯函数转换
 */

export function toStandardDevice(rawMonitor, currentStatus, lastSeen, uptime, resolvedCoords, resolvedPath) {
    if (!resolvedCoords) return null;

    return {
        id:   rawMonitor.id,
        name: rawMonitor.name || "",
        status:   currentStatus,
        lastSeen: lastSeen,
        uptime:   uptime,
        lat: resolvedCoords.lat,
        lng: resolvedCoords.lng,
        role: rawMonitor.device_role || "standard",
        links: {
            data:  rawMonitor.data_cable_type  || null,
            power: rawMonitor.power_cable_type || null,
        },
        upstream: {
            dataId:  rawMonitor.upstream_data_id  ? Number(rawMonitor.upstream_data_id)  : null,
            powerId: rawMonitor.upstream_power_id ? Number(rawMonitor.upstream_power_id) : null,
        },
        cablePath: resolvedPath || [],
        hostname:  rawMonitor.hostname || rawMonitor.url || "",
        mac:       rawMonitor.mac || rawMonitor.macAddress || rawMonitor.mac_address || "",
        serialNumber: rawMonitor.serialNumber || rawMonitor.serial_number || null,
        pppoeUser: rawMonitor.pppoe_username || null,
        district:  rawMonitor.district || null,
        tags:      rawMonitor.tags || [],
        parent:    rawMonitor.parent || null,
        type:      rawMonitor.type || "unknown",
        ...(rawMonitor.isMikrotikRoot ? { isMikrotikRoot: true } : {}),
        ...(rawMonitor.mikrotikRegion ? { mikrotikRegion: rawMonitor.mikrotikRegion } : {}),
        ...(rawMonitor.mikrotikWinbox ? { mikrotikWinbox: rawMonitor.mikrotikWinbox } : {}),
        ...(rawMonitor.mikrotikWebfig ? { mikrotikWebfig: rawMonitor.mikrotikWebfig } : {}),
    };
}

export function buildStandardDeviceList({
    publicGroupList = [],
    monitorList = {},
    publicLastHeartbeatList = {},
    lastHeartbeatList = {},
    uptimeList = {},
    coordsResolver = null,
    pathResolver = null,
    includeMikrotikRoots = false,
} = {}) {
    const seen = new Set();
    const result = [];

    for (const group of publicGroupList) {
        if (!group.monitorList) continue;

        for (const m of group.monitorList) {
            if (seen.has(m.id)) continue;
            seen.add(m.id);

            const fullData = monitorList[m.id]
                ? { ...m, ...monitorList[m.id] }
                : m;

            let currentStatus = fullData.status;
            let lastSeen = null;
            if (publicLastHeartbeatList[m.id]) {
                currentStatus = publicLastHeartbeatList[m.id].status;
                lastSeen = publicLastHeartbeatList[m.id].time || null;
            } else if (lastHeartbeatList[m.id]) {
                currentStatus = lastHeartbeatList[m.id].status;
                lastSeen = lastHeartbeatList[m.id].time || null;
            }

            const uptimeKey = `${m.id}_24`;
            const uptime = uptimeList[uptimeKey] != null ? Number(uptimeList[uptimeKey]) : null;

            const resolvedCoords = coordsResolver
                ? coordsResolver(m.id, fullData.latitude, fullData.longitude)
                : null;

            const resolvedPath = pathResolver
                ? pathResolver(m.id, fullData.cablePath)
                : (fullData.cablePath || []);

            const device = toStandardDevice(fullData, currentStatus, lastSeen, uptime, resolvedCoords, resolvedPath);
            if (device) {
                result.push(device);
            }
        }
    }

    // 管理员视角合并区域 MikroTik 根节点（不在 publicGroupList 中，避免公开状态页 JSON 泄露远程入口）
    if (includeMikrotikRoots && monitorList && typeof monitorList === "object") {
        for (const m of Object.values(monitorList)) {
            if (!m || !m.isMikrotikRoot || seen.has(m.id)) continue;
            seen.add(m.id);

            let currentStatus = m.status ?? 1;
            let lastSeen = null;
            if (lastHeartbeatList[m.id]) {
                currentStatus = lastHeartbeatList[m.id].status;
                lastSeen = lastHeartbeatList[m.id].time || null;
            } else if (publicLastHeartbeatList[m.id]) {
                currentStatus = publicLastHeartbeatList[m.id].status;
                lastSeen = publicLastHeartbeatList[m.id].time || null;
            }

            const uptimeKey = `${m.id}_24`;
            const uptime = uptimeList[uptimeKey] != null ? Number(uptimeList[uptimeKey]) : null;

            const resolvedCoords = coordsResolver
                ? coordsResolver(m.id, m.latitude, m.longitude)
                : null;

            const resolvedPath = pathResolver
                ? pathResolver(m.id, m.cablePath)
                : (m.cablePath || []);

            const device = toStandardDevice(m, currentStatus, lastSeen, uptime, resolvedCoords, resolvedPath);
            if (device) {
                result.push(device);
            }
        }
    }

    return result;
}
