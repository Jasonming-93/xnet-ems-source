/**
 * coordService.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — 唯一坐标服务 (Architecture Simplification Phase)
 *
 * 核心职责（唯一真源）：
 * 1. 统一提供坐标缓存（无 TTL，单纯字典）
 * 2. 代理 REST 写入（代替原 AssetStore）
 * 3. 统一提供坐标解析，无冗长优先级链：存在 cache 用 cache，否则用原始 Socket。
 */

const _cache = {};
const _pathCache = {};

function getAuthHeaders() {
    const headers = { "Content-Type": "application/json" };
    try {
        if (typeof window !== "undefined") {
            const token = window.localStorage?.getItem("token") || window.sessionStorage?.getItem("token");
            if (token && token !== "autoLogin") {
                headers.Authorization = `Bearer ${token}`;
            }
        }
    } catch (_) {
        // Ignore storage access restrictions
    }
    return headers;
}

/**
 * REST API 代理写入坐标，并缓存到本地
 */
export async function patchCoords(monitorId, lat, lng) {
    const response = await fetch(`/api/monitor/${monitorId}/coords`, {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({ lat, lng }),
    });

    if (!response.ok) {
        const text = await response.text();
        throw new Error(`HTTP ${response.status}: ${text.slice(0, 100)}`);
    }

    const data = await response.json();
    if (!data.ok) {
        throw new Error(data.msg || "保存失败");
    }

    // 写入缓存
    _cache[String(monitorId)] = { lat, lng };

    // 通知渲染层（native CustomEvent，无需 Event Bus）
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("xnet:coords-updated", {
            detail: { monitorId: String(monitorId), lat, lng },
        }));
    }
}

/**
 * REST API 代理写入线缆路径
 */
export async function patchLinePath(monitorId, pathData) {
    const response = await fetch(`/api/monitor/${monitorId}/cable-path`, {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({ path: pathData }),
    });

    if (!response.ok) {
        const text = await response.text();
        throw new Error(`HTTP ${response.status}: ${text.slice(0, 100)}`);
    }

    const data = await response.json();
    if (!data.ok) {
        throw new Error(data.msg || "保存失败");
    }

    // 写入缓存
    _pathCache[String(monitorId)] = pathData;

    // 通知渲染层
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("xnet:path-updated", {
            detail: { monitorId: String(monitorId), cablePath: pathData },
        }));
    }
}

/**
 * 使坐标缓存失效（收到远端 Delta 或全量 monitorList 时调用，防止旧缓存覆写新坐标）
 */
export function invalidateCoordCache(monitorId = null) {
    if (monitorId === null || monitorId === undefined) {
        for (const k of Object.keys(_cache)) delete _cache[k];
    } else {
        delete _cache[String(monitorId)];
    }
}

/**
 * 使线缆路径缓存失效
 */
export function invalidatePathCache(monitorId = null) {
    if (monitorId === null || monitorId === undefined) {
        for (const k of Object.keys(_pathCache)) delete _pathCache[k];
    } else {
        delete _pathCache[String(monitorId)];
    }
}

/**
 * 解析坐标：缓存 > 原始
 */
export function resolveCoords(monitorId, rawLat, rawLng) {
    const cached = _cache[String(monitorId)];
    if (cached) {
        return { lat: cached.lat, lng: cached.lng };
    }

    const lat = parseFloat(rawLat);
    const lng = parseFloat(rawLng);

    if (isNaN(lat) || isNaN(lng)) return null;

    return { lat, lng };
}

/**
 * 解析线缆路径：缓存 > 原始
 */
export function resolveLinePath(monitorId, rawPath) {
    const cached = _pathCache[String(monitorId)];
    if (cached !== undefined) {
        return cached;
    }
    return rawPath || [];
}
