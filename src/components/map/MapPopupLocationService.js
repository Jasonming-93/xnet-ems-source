/**
 * MapPopupLocationService.js
 * ============================================================
 * X-NET EMS — MapPopup 定位逻辑服务层
 *
 * 分离自 MapPopup.vue 的 doLocate / _ipFallback / saveCoords 方法。
 *
 * 约束：
 *   - 不引入任何新的机制或防御层
 *   - 所有的错误吐出、状态标志变动 (locatingState) 依然完全遵循旧有表现
 *   - 生命周期控制权由调用方注入的 Context 对象提供（isAlive / toast / setState）
 *
 * Context 对象接口：
 *   {
 *     isAlive()              → boolean          // 检查组件是否仍存活
 *     setState(state)        → void             // 更新 locatingState
 *     setCoords(lat, lng)    → void             // 更新 editLat / editLng
 *     toastWarn(msg)         → void             // 显示警告 toast
 *     toastError(msg)        → void             // 显示错误 toast
 *     getMapLocation()       → {lat,lng}|null   // 获取蓝点 GPS 坐标
 *     monitorId              → number|string    // monitor.id
 *     patchCoords            → Function         // 委托给 coordService.patchCoords
 *     onSaved(id, lat, lng)  → void             // 保存成功回调
 *   }
 */

import LocationFallbackBackendService from "../../services/LocationFallbackBackendService";

const MapPopupLocationService = {
    /**
     * 三级兜底定位主流程：
     *   ① 地图蓝点 GPS → ② 浏览器 geolocation → ③ IP 粗定位
     *
     * @param {object} ctx - Context 注入对象（见文件头注释）
     */
    async doLocate(ctx) {
        if (!ctx.isAlive()) return;
        ctx.setState("locating");

        // ① 地图蓝点已有 GPS 坐标 → 直接用（瞬间，精度 5-20m）
        const mapLoc = ctx.getMapLocation();
        if (mapLoc) {
            if (!ctx.isAlive()) return;
            ctx.setCoords(mapLoc.lat.toFixed(6), mapLoc.lng.toFixed(6));
            ctx.setState("ready_to_save");
            return;
        }

        // ② 等待浏览器 GPS 定位（最多 8 秒，enableHighAccuracy）
        if (navigator.geolocation) {
            const gpsPos = await new Promise((resolve) => {
                let settled = false;
                const done = (val) => { if (!settled) { settled = true; resolve(val); } };
                const timer = setTimeout(() => done(null), 8000);
                navigator.geolocation.getCurrentPosition(
                    (p) => { clearTimeout(timer); done(p); },
                    () =>  { clearTimeout(timer); done(null); },
                    { timeout: 8000, enableHighAccuracy: true, maximumAge: 0 }
                );
            });

            if (!ctx.isAlive()) return;
            if (gpsPos && ctx.getState() === "locating") {
                ctx.setCoords(gpsPos.coords.latitude.toFixed(6), gpsPos.coords.longitude.toFixed(6));
                ctx.setState("ready_to_save");
                return;
            }
        }

        // ③ IP 粗定位兜底
        if (ctx.isAlive() && ctx.getState() === "locating") {
            await MapPopupLocationService._ipFallback(ctx);
        }
    },

    /**
     * IP 粗定位兜底逻辑（原 _ipFallback）
     * @private
     */
    async _ipFallback(ctx) {
        try {
            const data = await LocationFallbackBackendService.fetchIpFallback();
            if (!ctx.isAlive()) return;
            ctx.setCoords(
                data.latitude.toFixed(6),
                data.longitude.toFixed(6)
            );
            ctx.setState("ready_to_save");
            if (ctx.isAlive()) {
                ctx.toastWarn(`IP 粗定位（${data.city}），精度约 10km，确认后请微调`);
            }
        } catch (_) {
            if (!ctx.isAlive()) return;
            ctx.setState("idle");
            ctx.toastError("定位失败，请检查系统/浏览器位置权限");
        }
    },

    /**
     * 保存坐标（原 saveCoords）
     * @param {object} ctx
     * @param {string|number} rawLat - editLat 原始值
     * @param {string|number} rawLng - editLng 原始值
     */
    async saveCoords(ctx, rawLat, rawLng) {
        if (!ctx.isAlive()) return;
        const lat = parseFloat(rawLat);
        const lng = parseFloat(rawLng);
        if (isNaN(lat) || isNaN(lng)) {
            ctx.toastError("坐标无效，请重新定位");
            return;
        }
        ctx.setState("saving");

        try {
            // 委托 coordService 处理 REST + 缓存更新
            await ctx.patchCoords(ctx.monitorId, lat, lng);

            if (!ctx.isAlive()) return;

            ctx.onSaved(ctx.monitorId, lat, lng);
            if (ctx.isAlive()) {
                ctx.toastSuccess("坐标已保存 ✓");
            }
        } catch (err) {
            if (!ctx.isAlive()) return;
            ctx.setState("ready_to_save");
            ctx.toastError(`保存失败: ${err.message}`);
        }
    },
};

export default MapPopupLocationService;
