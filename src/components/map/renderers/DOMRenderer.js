import { BaseRenderer } from "./BaseRenderer.js";
import { createIcon } from "../IconFactory.js";
import { getStatus } from "../../../engine/statusEngine.js";
import { getTheme } from "../../../design/themeSystem.js";
import { createVNode, render } from "vue";
import MapPopup from "../MapPopup.vue";
import { patchCoords } from "../../../engine/coordService.js";

/**
 * DOMRenderer.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — DOM 渲染引擎 (基于 Leaflet L.divIcon + SVG 图标)
 */

function buildRoleMap(t) {
    return {
        'power_node':      t('role_power_node'),
        'ats_power_node':  t('role_ats_power_node'),
        'ring_switch':     t('role_ring_switch'),
        'standard_switch': t('role_standard_switch'),
        'router':          t('role_router'),
        'starlink':        t('role_starlink'),
        'pppoe_onu':       t('role_pppoe_onu'),
        'bridge_tx':       t('role_bridge_tx'),
        'bridge_rx':       t('role_bridge_rx'),
        'standard':        t('role_standard'),
    };
}

export class DOMRenderer extends BaseRenderer {
    constructor(map, vueInstance) {
        super(vueInstance);
        this.map = map;
        this.markersLayer = window.L.layerGroup().addTo(map);
        this._markerMap  = new Map(); // id (string) → { leafletMarker, monitor }
        this._lastMonitors = [];

        // Popup state
        this._activePopupContainer  = null;
        this._activePopupMonitorId  = null;
        this._activePopupThemeKey   = null;
        this._leafletPopup          = null;
        this.myLocationMarkerGetter = null;
        this.onMarkerSaved          = null;
    }

    // ─── BaseRenderer interface ───────────────────────────────

    render(monitorArray, showOnlyAlerts, myLocationMarkerGetter, onMarkerSaved, editMode = false) {
        this._lastMonitors          = monitorArray;
        this.myLocationMarkerGetter = myLocationMarkerGetter;
        this.onMarkerSaved          = onMarkerSaved;

        const roleMap    = buildRoleMap(this.vue.$t.bind(this.vue));
        const activeIds  = new Set();

        for (const m of monitorArray) {
            const lat = parseFloat(m.lat);
            const lng = parseFloat(m.lng);
            if (!lat && !lng) continue;
            if (isNaN(lat) || isNaN(lng) || (lat === 0 && lng === 0)) continue;

            const isUp = m.status === 1;
            if (showOnlyAlerts && isUp) continue;

            const idStr = String(m.id);
            activeIds.add(idStr);

            const state   = getStatus(m);
            const theme   = getTheme(state);
            const { iconHtml, iSize, iAnchor } = createIcon(m.role, theme, m.name);
            const icon    = window.L.divIcon({
                className:  'xnet-dom-marker' + (editMode ? ' draggable-mode' : ''),
                html:       iconHtml,
                iconSize:   iSize,
                iconAnchor: iAnchor,
            });

            const entry = this._markerMap.get(idStr);
            if (entry) {
                // 更新已有 marker
                entry.leafletMarker.setIcon(icon);
                entry.leafletMarker.setLatLng([lat, lng]);
                entry.monitor = m;

                // 动态更新拖拽状态
                if (editMode) {
                    entry.leafletMarker.dragging.enable();
                } else {
                    entry.leafletMarker.dragging.disable();
                }
            } else {
                // 创建新 marker
                const leafletMarker = window.L.marker([lat, lng], { 
                    icon,
                    draggable: editMode 
                });

                leafletMarker.on('click', (e) => {
                    // 如果在编辑模式下拖动后触发了点击，可能需要额外处理，这里默认允许打开弹窗
                    window.L.DomEvent.stopPropagation(e);
                    this._openPopupForMonitor(m);
                });

                // ── [P3] 处理拖拽结束事件 ────────────────────────────
                leafletMarker.on('dragend', async (event) => {
                    const marker = event.target;
                    const position = marker.getLatLng();
                    const newLat = parseFloat(position.lat.toFixed(6));
                    const newLng = parseFloat(position.lng.toFixed(6));

                    try {
                        await patchCoords(m.id, newLat, newLng);
                        if (this.onMarkerSaved) {
                            this.onMarkerSaved(m.id, newLat, newLng);
                        }
                        this.vue.$root.toastSuccess?.(`${m.name} 坐标已更新`);
                    } catch (err) {
                        this.vue.$root.toastError?.(`坐标保存失败: ${err.message}`);
                        // 失败时回滚位置
                        marker.setLatLng([lat, lng]);
                    }
                });

                leafletMarker.addTo(this.markersLayer);
                this._markerMap.set(idStr, { leafletMarker, monitor: m });
            }
        }

        // 移除不再可见的 markers
        for (const [idStr, entry] of this._markerMap) {
            if (!activeIds.has(idStr)) {
                this.markersLayer.removeLayer(entry.leafletMarker);
                this._markerMap.delete(idStr);
            }
        }

        // 如果弹窗当前打开，更新其内容（状态/主题变化时刷新）
        if (this._activePopupMonitorId && this._leafletPopup?.isOpen()) {
            const m = monitorArray.find(x => String(x.id) === this._activePopupMonitorId);
            if (m) {
                const state    = getStatus(m);
                const theme    = getTheme(state);
                const roleMap2 = buildRoleMap(this.vue.$t.bind(this.vue));
                const roleName = roleMap2[m.role] || this.vue.$t('Unknown');
                const themeKey = `${theme.badgeColor}|${m.status}|${m.name}`;
                if (this._activePopupThemeKey !== themeKey) {
                    this._renderVuePopup(m, theme, roleName);
                    this._activePopupThemeKey = themeKey;
                }
            } else {
                this.map.closePopup(this._leafletPopup);
            }
        }
    }

    getMarkerById(id) {
        return this._markerMap.get(String(id))?.leafletMarker || null;
    }

    getAllMarkerInstances() {
        return Array.from(this._markerMap.values()).map(e => e.leafletMarker);
    }

    openPopup(monitorId) {
        const entry = this._markerMap.get(String(monitorId));
        if (entry) {
            this._openPopupForMonitor(entry.monitor);
        }
    }

    destroy() {
        this.markersLayer.clearLayers();
        this._markerMap.clear();
        if (this._leafletPopup && this.map) {
            this.map.closePopup(this._leafletPopup);
        }
        if (this._activePopupContainer) {
            render(null, this._activePopupContainer);
        }
    }

    // ─── 内部：弹窗渲染 (与 CanvasRenderer 保持一致) ─────────

    _openPopupForMonitor(m) {
        const state    = getStatus(m);
        const theme    = getTheme(state);
        const roleMap  = buildRoleMap(this.vue.$t.bind(this.vue));
        const roleName = roleMap[m.role] || this.vue.$t('Unknown');

        this._activePopupMonitorId = String(m.id);
        this._activePopupThemeKey  = `${theme.badgeColor}|${m.status}|${m.name}`;

        if (!this._activePopupContainer) {
            this._activePopupContainer = document.createElement('div');
        }

        this._renderVuePopup(m, theme, roleName);

        if (!this._leafletPopup) {
            this._leafletPopup = window.L.popup({
                maxWidth:  280,
                minWidth:  170,
                className: 'xnet-custom-popup',
            });
            this._leafletPopup.on('remove', () => {
                this._activePopupMonitorId = null;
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

    _renderVuePopup(m, theme, roleName) {
        const vnode = createVNode(MapPopup, {
            monitor:     m,
            theme:       theme,
            roleName:    roleName,
            getLocation: this.myLocationMarkerGetter
                ? () => { const mk = this.myLocationMarkerGetter(); return mk ? mk.getLatLng() : null; }
                : null,
            onSaved: this.onMarkerSaved
                ? (monitorId, lat, lng) => this.onMarkerSaved(monitorId, lat, lng)
                : null,
        });
        vnode.appContext = this.vue.$.appContext;
        render(vnode, this._activePopupContainer);
    }
}
