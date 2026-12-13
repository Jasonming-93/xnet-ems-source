import { BaseRenderer } from "./BaseRenderer.js";
import { CanvasMarkerLayer } from "../CanvasMarkerLayer.js";
import { getStatus } from "../../../engine/statusEngine.js";
import { getTheme } from "../../../design/themeSystem.js";
import { createVNode, render } from "vue";
import MapPopup from "../MapPopup.vue";
import { patchCoords } from "../../../engine/coordService.js";

function buildRoleMap(t) {
    return {
        'power_node':      t('role_power_node'),
        'ats_power_node':  t('role_ats_power_node'),
        'ring_switch':     t('role_ring_switch'),
        'standard_switch': t('role_standard_switch'),
        'router':          t('role_router'),
        'starlink':        t('role_starlink'),
        'pppoe_onu':       t('role_pppoe_onu'),
        'pppoe_customer':  t('role_pppoe_customer'),
        'bridge_tx':       t('role_bridge_tx'),
        'bridge_rx':       t('role_bridge_rx'),
        'standard':        t('role_standard'),
    };
}

export class CanvasRenderer extends BaseRenderer {
    constructor(map, vueInstance) {
        super(vueInstance);
        this.map = map;
        this.canvasLayer = new CanvasMarkerLayer().addTo(map);
        
        // Popup state
        this._activePopupContainer = null;
        this._activePopupMonitorId = null;
        this._activePopupThemeKey = null;
        this._leafletPopup = null;

        // Register click handler
        this.canvasLayer.onClick((monitor, e) => {
            this._openPopupForMonitor(monitor);
        });

        // [New] Drag and drop support for Canvas
        // 记录拖拽前的原始坐标，用于失败时回滚
        this._dragOrigLat = null;
        this._dragOrigLng = null;

        this.canvasLayer.onDragStart((m) => {
            // 记录拖拽开始时的坐标，保证回滚能还原
            this._dragOrigLat = m.lat;
            this._dragOrigLng = m.lng;
        });

        this.canvasLayer.onDrag((m) => {
            // 拖拽过程中实时同步拓扑连线端点
            if (this.vue?.lineSystem && this._lastMonitors) {
                this.vue.lineSystem.renderAllLines(this._lastMonitors, this.editMode);
            }
            if (this._leafletPopup && this._leafletPopup.isOpen() && String(m.id) === this._activePopupMonitorId) {
                this._leafletPopup.setLatLng([m.lat, m.lng]);
            }
        });

        this.canvasLayer.onDragCancel((m) => {
            if (this._dragOrigLat !== null && this._dragOrigLng !== null) {
                m.lat = this._dragOrigLat;
                m.lng = this._dragOrigLng;
                this.canvasLayer.spatialIndex.updateMarker(m);
                this.canvasLayer.requestRedraw();
                if (this.vue?.lineSystem && this._lastMonitors) {
                    this.vue.lineSystem.renderAllLines(this._lastMonitors, this.editMode);
                }
            }
        });

        this.canvasLayer.onDragEnd(async (m) => {
            const newLat = parseFloat(m.lat.toFixed(6));
            const newLng = parseFloat(m.lng.toFixed(6));
            const origLat = this._dragOrigLat;
            const origLng = this._dragOrigLng;

            // [CORE-FIX] 必须先调 REST API 持久化！
            // 之前此处只调 onMarkerSaved → socket emit → checkLogin 失败 → 从未写 DB
            try {
                await patchCoords(m.id, newLat, newLng);
                // REST 保存成功：更新父层状态（触发 GeoMap 重渲染）
                if (this.onMarkerSaved) {
                    this.onMarkerSaved(m.id, newLat, newLng);
                }
            } catch (err) {
                // 保存失败：回滚 Canvas 上的 marker 位置
                console.error('[CanvasRenderer] patchCoords failed, rolling back:', err);
                if (origLat !== null && origLng !== null) {
                    m.lat = origLat;
                    m.lng = origLng;
                    this.canvasLayer.spatialIndex.updateMarker(m);
                    this.canvasLayer.requestRedraw();
                    if (this.vue?.lineSystem && this._lastMonitors) {
                        this.vue.lineSystem.renderAllLines(this._lastMonitors, this.editMode);
                    }
                }
                // 通知 Vue 层显示错误 toast
                this.vue?.$root?.toastError?.(`坐标保存失败: ${err.message}`);
            }
        });
    }

    render(monitorArray, showOnlyAlerts, myLocationMarkerGetter, onMarkerSaved, editMode = false) {
        this._lastMonitors          = monitorArray;
        // Cache callbacks for popup use
        this.myLocationMarkerGetter = myLocationMarkerGetter;
        this.onMarkerSaved          = onMarkerSaved;
        this.editMode               = editMode;

        // [FIX] 通过 flag 控制拖拽开关，而不是覆盖 onDragStart 回调
        // 覆盖 onDragStart 会破坏 constructor 中注册的有状态 handler（async patchCoords）
        this.canvasLayer._editModeEnabled = !!editMode;

        const roleMap = buildRoleMap(this.vue.$t.bind(this.vue));
        const filteredMarkers = [];

        for (const m of monitorArray) {
            const isUp = m.status === 1;
            if (showOnlyAlerts && isUp) continue;
            filteredMarkers.push(m);
        }

        // Draw circles
        this.canvasLayer.render(filteredMarkers);

        // Update popup if it's currently open
        if (this._activePopupMonitorId && this._leafletPopup && this._leafletPopup.isOpen()) {
            const m = filteredMarkers.find(x => String(x.id) === String(this._activePopupMonitorId));
            if (m) {
                const state = getStatus(m);
                const theme = getTheme(state);
                const roleName = roleMap[m.role] || this.vue.$t('Unknown');
                const themeKey = `${theme.badgeColor}|${m.status}|${m.name}|${m.serialNumber || ''}|${m.lastSeen || ''}|${m.mikrotikWinbox || ''}|${m.mikrotikWebfig || ''}`;

                // Update coord if changed
                const ll = this._leafletPopup.getLatLng();
                if (ll.lat !== m.lat || ll.lng !== m.lng) {
                    this._leafletPopup.setLatLng([m.lat, m.lng]);
                }

                if (this._activePopupThemeKey !== themeKey) {
                    this._renderVuePopup(m, theme, roleName);
                    this._activePopupThemeKey = themeKey;
                }
            } else {
                // Monitor no longer valid/filtered, close popup
                this.map.closePopup(this._leafletPopup);
            }
        }
    }

    _openPopupForMonitor(m) {
        const state = getStatus(m);
        const theme = getTheme(state);
        const roleMap = buildRoleMap(this.vue.$t.bind(this.vue));
        const roleName = roleMap[m.role] || this.vue.$t('Unknown');

        this._activePopupMonitorId = String(m.id);
        this._activePopupThemeKey = `${theme.badgeColor}|${m.status}|${m.name}|${m.serialNumber || ''}|${m.lastSeen || ''}|${m.mikrotikWinbox || ''}|${m.mikrotikWebfig || ''}`;

        if (!this._activePopupContainer) {
            this._activePopupContainer = document.createElement('div');
        }

        this._renderVuePopup(m, theme, roleName);

        if (!this._leafletPopup) {
            const isMobile = typeof window !== "undefined" && window.innerWidth <= 768;
            this._leafletPopup = window.L.popup({
                maxWidth: 340,
                minWidth: 240,
                autoPanPaddingTopLeft: isMobile ? [14, 152] : [16, 16],
                autoPanPaddingBottomRight: [14, 24],
                className: 'xnet-custom-popup'
            });
            // Clear reference when closed
            this._leafletPopup.on('remove', () => {
                this._activePopupMonitorId = null;
                // [P5] 彻底释放 VNode 内存，防止 Detached DOM 累积
                if (this._activePopupContainer) {
                    render(null, this._activePopupContainer);
                }
            });
        }

        this._leafletPopup
            .setLatLng([m.lat, m.lng])
            .setContent(this._activePopupContainer)
            .openOn(this.map);
    }

    getMarkerById(id) {
        return this.canvasLayer._markers.get(String(id)) || null;
    }

    getAllMarkerInstances() {
        return Array.from(this.canvasLayer._markers.values());
    }

    openPopup(monitorId) {
        if (!this._lastMonitors) return;
        const m = this._lastMonitors.find(x => String(x.id) === String(monitorId));
        if (m) this._openPopupForMonitor(m);
    }

    _renderVuePopup(m, theme, roleName) {
        const xnetGetLocation = () => {
            if (this.myLocationMarkerGetter) {
                const mk = this.myLocationMarkerGetter();
                if (mk) {
                    const ll = mk.getLatLng();
                    return { lat: ll.lat, lng: ll.lng };
                }
            }
            return null;
        };

        const xnetOnSaved = (monitorId, lat, lng) => {
            // Refresh coordinates in canvas layer immediately
            const circle = this.canvasLayer._markers.get(String(monitorId));
            if (circle) {
                circle.lat = lat;
                circle.lng = lng;
                this.canvasLayer.spatialIndex.updateMarker(circle);
                this.canvasLayer.requestRedraw();
            }
            if (this._leafletPopup && String(monitorId) === this._activePopupMonitorId) {
                this._leafletPopup.setLatLng([lat, lng]);
            }
            if (this.onMarkerSaved) this.onMarkerSaved(monitorId, lat, lng);
        };

        const vnode = createVNode(MapPopup, {
            monitor: m,
            theme: theme,
            roleName: roleName,
            isAdmin: Boolean(this.vue?.$root?.loggedIn),
            getLocation: xnetGetLocation,
            onSaved: xnetOnSaved,
        });
        vnode.appContext = this.vue.$.appContext;
        render(vnode, this._activePopupContainer);
    }

    destroy() {
        this.canvasLayer.destroy();
        if (this._leafletPopup && this.map) {
            this.map.closePopup(this._leafletPopup);
            this._leafletPopup = null;
        }
        if (this._activePopupContainer) {
            render(null, this._activePopupContainer);
            this._activePopupContainer = null;
        }
    }

    // ═══════════════════════════════════════════════════════════════════════
    // [Phase 3] 增量渲染 API
    // 以下方法完全独立于 render()，不清图层，不重建索引。
    // 旧 render() 不做任何修改，这些方法只在 ENABLE_INCREMENTAL_MAP_RENDER=ON 时被调用。
    // ═══════════════════════════════════════════════════════════════════════

    /**
     * 单设备状态颜色增量更新。
     * 仅修改 Canvas 内部 marker 对象的颜色元数据，触发 RAF 重绘。
     * 不清图层、不重建索引、不遍历其他设备。
     *
     * @param {string} deviceId - 设备 ID（字符串）
     * @param {number} status   - 新状态（0=Down, 1=Up, 2=Pending, 3=Maintenance）
     * @returns {boolean} true=成功更新，false=设备不在当前 canvas 中（触发 Fallback）
     */
    updateSingleMarkerStatus(deviceId, status) {
        const id = String(deviceId);
        const m  = this.canvasLayer._markers.get(id);
        if (!m) return false; // 设备不在画布中，返回 false 触发 Fallback

        // 重新计算状态颜色（复用 getStatus / getTheme）
        const prevStatus = m.status;
        if (prevStatus === status) return true; // 无变化，跳过重绘

        m.status = status;

        // 注意：m 是 CanvasMarkerLayer 中的原始对象引用，直接改属性即可
        const state = getStatus(m);
        const theme = getTheme(state);
        m._xnet_color       = m.role === 'pppoe_customer' ? (theme.pppoeCustomer || '#7c3aed') : theme.badgeColor;
        m._xnet_is_critical = (theme.level === 'critical');

        // 触发 Canvas 重绘（RAF，不阻塞主线程）
        this.canvasLayer.requestRedraw();

        // 同步更新已打开的 Popup（如果是当前设备）
        if (this._activePopupMonitorId === id && this._leafletPopup && this._leafletPopup.isOpen()) {
            const roleMap = buildRoleMap(this.vue.$t.bind(this.vue));
            const roleName = roleMap[m.role] || this.vue.$t('Unknown');
            this._renderVuePopup(m, theme, roleName);
        }

        return true;
    }

    /**
     * 单设备坐标增量更新。
     * 仅在 Canvas 内部数据结构中更新坐标，刷新空间索引，触发 RAF 重绘。
     * 不清图层、不重建索引、不遍历其他设备。
     *
     * @param {string} deviceId - 设备 ID（字符串）
     * @param {number} lat      - 新纬度
     * @param {number} lng      - 新经度
     * @returns {boolean} true=成功更新，false=设备不在当前 canvas 中
     */
    updateSingleMarkerPosition(deviceId, lat, lng) {
        const id = String(deviceId);
        const m  = this.canvasLayer._markers.get(id);
        if (!m) return false;

        const safeLat = parseFloat(lat);
        const safeLng = parseFloat(lng);
        if (isNaN(safeLat) || isNaN(safeLng)) return false;

        // 无变化时跳过（避免无意义的 spatialIndex 更新）
        if (m.lat === safeLat && m.lng === safeLng) return true;

        m.lat = safeLat;
        m.lng = safeLng;

        // 刷新空间索引（保持 hit-test 精准）
        this.canvasLayer.spatialIndex.updateMarker(m);

        // 触发 RAF 重绘
        this.canvasLayer.requestRedraw();

        // 同步更新 Popup 位置（如果打开中）
        if (this._activePopupMonitorId === id && this._leafletPopup && this._leafletPopup.isOpen()) {
            this._leafletPopup.setLatLng([safeLat, safeLng]);
        }

        return true;
    }

    /**
     * 单设备状态 + 坐标联合增量更新（快速通道）。
     * 一次 RAF 触发，比分开调用两次更高效。
     *
     * @param {string} deviceId
     * @param {{ status?: number, lat?: number, lng?: number }} partial
     * @returns {boolean}
     */
    updateSingleMarkerIncremental(deviceId, partial) {
        const id = String(deviceId);
        const m  = this.canvasLayer._markers.get(id);
        if (!m) return false;

        let changed = false;

        if (partial.status !== undefined && partial.status !== m.status) {
            m.status = partial.status;
            const state = getStatus(m);
            const theme = getTheme(state);
            m._xnet_color       = m.role === 'pppoe_customer' ? (theme.pppoeCustomer || '#7c3aed') : theme.badgeColor;
            m._xnet_is_critical = (theme.level === 'critical');
            changed = true;
        }

        if (partial.lat !== undefined && partial.lng !== undefined) {
            const safeLat = parseFloat(partial.lat);
            const safeLng = parseFloat(partial.lng);
            if (!isNaN(safeLat) && !isNaN(safeLng) && (m.lat !== safeLat || m.lng !== safeLng)) {
                m.lat = safeLat;
                m.lng = safeLng;
                this.canvasLayer.spatialIndex.updateMarker(m);
                changed = true;
            }
        }

        if (changed) {
            this.canvasLayer.requestRedraw();
        }
        return true;
    }
}

