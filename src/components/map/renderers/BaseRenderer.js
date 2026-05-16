/**
 * BaseRenderer.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — 地理标记渲染器基础接口
 * 强制约束渲染层的标准 API，实现 DOM/Canvas 等多种渲染引擎的无缝切换。
 */

export class BaseRenderer {
    constructor(vueInstance) {
        if (new.target === BaseRenderer) {
            throw new Error("Cannot instantiate BaseRenderer directly");
        }
        this.vue = vueInstance;
    }

    /**
     * 核心渲染接口
     * @param {Array} monitorArray 标准化后的设备列表
     * @param {Boolean} showOnlyAlerts 是否只显示告警设备
     * @param {Function} myLocationMarkerGetter 获取当前定位图标的函数
     * @param {Function} onMarkerSaved 保存 marker 时的回调
     * @param {Boolean} editMode 是否处于拖拽编辑模式
     */
    render(monitorArray, showOnlyAlerts, myLocationMarkerGetter, onMarkerSaved, editMode = false) {
        throw new Error("Method 'render()' must be implemented.");
    }

    getMarkerById(id) {
        throw new Error("Method 'getMarkerById()' must be implemented.");
    }

    getAllMarkerInstances() {
        throw new Error("Method 'getAllMarkerInstances()' must be implemented.");
    }

    openPopup(monitorId) {
        throw new Error("Method 'openPopup()' must be implemented.");
    }

    destroy() {
        throw new Error("Method 'destroy()' must be implemented.");
    }
}
