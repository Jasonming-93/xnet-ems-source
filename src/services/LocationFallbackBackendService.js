/**
 * LocationFallbackBackendService.js
 * ============================================================
 * X-NET EMS — 后端服务抽象层：定位 Fallback 策略
 *
 * 职责：
 *   - 封装对外的网络请求，隔离 UI 层与网络策略
 *   - 提供无副作用的纯异步接口供 UI Service 编排
 */

class LocationFallbackBackendService {
    /**
     * 执行 IP 粗定位策略
     * @returns {Promise<{ latitude: number, longitude: number, city: string }>}
     */
    static async fetchIpFallback() {
        const resp = await fetch("https://ipapi.co/json/", { signal: AbortSignal.timeout(6000) });
        if (!resp.ok) throw new Error("HTTP " + resp.status);
        
        const data = await resp.json();
        if (!data.latitude || !data.longitude) {
            throw new Error("API returned no coordinates");
        }
        
        return {
            latitude: parseFloat(data.latitude),
            longitude: parseFloat(data.longitude),
            city: data.city || ""
        };
    }
}

export default LocationFallbackBackendService;
