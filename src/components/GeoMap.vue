<template>
  <div class="position-relative w-100">
    <div id="leaflet-map" class="w-100" style="height: 500px;"></div>
    
    <!-- Radar Navigation Panel -->
    <div class="geomap-panel shadow" style="border-radius: 8px; overflow: hidden; background: #2b2b36; border: 1px solid rgba(255,255,255,0.1);">
      <div :style="showList ? 'border-bottom: 1px solid rgba(255,255,255,0.1); padding: 12px 14px;' : 'padding: 12px 14px;'">
        <!-- 标题行：监控数量 + 告警过滤开关 -->
        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px;">
          <div class="geomap-panel-title" style="color: rgba(255, 255, 255, 0.85); font-size: 15px; font-weight: 600; margin: 0;">
            {{ $t('Monitors') }}: {{ visibleMonitorCount }}
          </div>
          <!-- 告警过滤按钮 -->
          <button
            id="geomap-alert-filter-btn"
            :title="showOnlyAlerts ? $t('Show All Devices') : $t('Show Only Alerts')"
            @click="showOnlyAlerts = !showOnlyAlerts"
            style="display: flex; align-items: center; gap: 5px; padding: 4px 9px; border-radius: 20px; border: none; cursor: pointer; font-size: 11px; font-weight: 700; transition: all 0.2s ease; outline: none;"
            :style="showOnlyAlerts
              ? 'background: rgba(220,53,69,0.9); color: white; box-shadow: 0 0 8px rgba(220,53,69,0.6);'
              : 'background: rgba(255,255,255,0.1); color: rgba(255,255,255,0.6);'"
          >
            <span style="font-size: 9px;">●</span>
            <span v-if="showOnlyAlerts">{{ alertCount }} {{ $t('alert') }}</span>
            <span v-else>{{ alertCount > 0 ? alertCount : '' }} {{ $t('Alerts') }}</span>
          </button>
        </div>
        <input 
          v-model="searchQuery" 
          type="text" 
          class="form-control form-control-sm text-light" 
          style="width: 100%; box-sizing: border-box; text-align: left; background-color: #1e1e2d; border: 1px solid rgba(255,255,255,0.15); border-radius: 6px; padding: 6px 12px;"
          :placeholder="$t('Search...')"
          @focus="mobileListOpen = true"
          @input="mobileListOpen = true"
        />
      </div>
      <div v-show="showList" class="geomap-list">
        <div 
          v-for="m in filteredMonitors" 
          :key="m.id" 
          class="geomap-list-item"
          @click="flyToDevice(m.lat, m.lng, m.id)"
        >
          <span class="list-item-dot" :style="{ background: m._theme ? m._theme.badgeColor : '#aaa' }"></span>
          <div class="list-item-info">
            <div class="list-item-name">{{ m.name }}</div>
            <div v-if="m.district" class="list-item-sub">{{ m.district }}</div>
          </div>
          <span class="list-item-arrow">›</span>
        </div>
        <div v-if="filteredMonitors.length === 0" class="geomap-empty">
          {{ $t('No Monitors') }}
        </div>
      </div>
    </div>
  </div>
</template>
<script>
import { getStatus } from "../engine/statusEngine.js";
import { getTheme, getThemeByLevel, THEME_LEVELS } from "../design/themeSystem.js";
import { createIcon } from "./map/IconFactory.js";
import { createVNode, render } from "vue";
import MapPopup from "./map/MapPopup.vue";
/**
 * P0 漏洞修复：防 XSS 注入，转义动态变量
 * @param unsafe
 */
function escapeHtml(unsafe) {
    if (unsafe == null) {
        return '';
    }
    return String(unsafe)
         .replace(/&/g, "&amp;")
         .replace(/</g, "&lt;")
         .replace(/>/g, "&gt;")
         .replace(/"/g, "&quot;")
         .replace(/'/g, "&#039;");
}

export default {
  props: ["monitors"],
  data() {
    return {
      watchId: null,
      searchQuery: "",
      mobileListOpen: false, // 移动端列表展开状态，点击列表项后自动折叠
      showOnlyAlerts: false, // [P2] 告警过滤开关：开启后地图仅渲染非正常设备
    };
  },
  computed: {
    // [P2] 计算告警设备数量（状态不为 1=up 的设备）
    alertCount() {
      return this.monitors.filter(m => m.lat && m.lng && m.status !== 1).length;
    },
    // [P2] 面板标题中显示的设备数：开启告警过滤时只显示告警数量，否则全量
    visibleMonitorCount() {
      return this.showOnlyAlerts ? this.alertCount : this.monitors.length;
    },
    filteredMonitors() {
      const q = this.searchQuery.toLowerCase();
      return this.monitors
        .filter((m) => {
          if (!m.lat || !m.lng) return false;
          // [P2] 告警过滤：只保留非正常状态的设备
          if (this.showOnlyAlerts && m.status === 1) return false;
          if (!q) return true;
          return (
            (m.name     && m.name.toLowerCase().includes(q)) ||
            (m.hostname && m.hostname.toLowerCase().includes(q)) ||
            (m.district && m.district.toLowerCase().includes(q))
          );
        })
        .map((m) => ({
          ...m,
          // 注入主题色供列表状态圆点使用，不侵入原始数据
          _theme: getTheme(m.status),
        }));
    },
    // 只有当搜索框内输入了内容时，才展示下拉列表
    showList() {
      return this.searchQuery && this.searchQuery.trim().length > 0;
    },
  },
  watch: {
    // 适配层输出的标准化设备列表变化时刷新地图标记
    // 不再监听 $root.monitorList / $root.publicLastHeartbeatList
    monitors: {
      deep: true,
      handler() {
        if (this._renderTimer) {
          clearTimeout(this._renderTimer);
        }
        this._renderTimer = setTimeout(() => {
          this.updateMarkers(false);
        }, 300);
      },
    },
    // [P2] 告警过滤开关变化时，立即重绘地图标记
    showOnlyAlerts() {
      this.updateMarkers(false);
    },
  },
  created() {
    this.markers = [];
    this.myLocationMarker = null;
    this.markersLayer = null;
    
    // P1 修复：将全局模块变量改为组件实例变量，防止多组件实例冲突
    this._markerInstances = {};
    this._lineInstances = {};
    this._popupInstances = {}; // 缓存每台设备的 popup 容器，避免每次心跳重建 Vue VNode
    
    // 标记是否已经完成过初始缩放对焦
    this._hasFitBounds = false;
  },
  mounted() {
    this.$nextTick(() => {
      this.initMap();
    });
    document.addEventListener("visibilitychange", this.handleVisibilityChange);
  },
  beforeUnmount() {
    document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    // 清理全部拓扑连线缓存
    Object.values(this._lineInstances || {}).forEach(({ base, flow }) => {
      base.remove();
      flow.remove();
    });
    this._lineInstances = {};
    // 清理 marker 缓存
    Object.values(this._markerInstances || {}).forEach(m => m.remove());
    this._markerInstances = {};
    // 清理 popup 缓存
    Object.values(this._popupInstances || {}).forEach(({ container }) => render(null, container));
    this._popupInstances = {};
    if (this.map) {
      if (this._saveMapState) { this.map.off('moveend', this._saveMapState); }
      this.map.remove();
    }
    if (this.watchId) {
      navigator.geolocation.clearWatch(this.watchId);
    }
  },
  methods: {
    handleVisibilityChange() {
      if (!document.hidden && this.map) {
        this.map.invalidateSize();
        this.updateMarkers(false);
      }
    },
    flyToDevice(lat, lng, monitorId) {
      const safeLat = parseFloat(lat);
      const safeLng = parseFloat(lng);
      if (isNaN(safeLat) || isNaN(safeLng) || (safeLat === 0 && safeLng === 0)) {
        console.warn("该设备未配置有效的 GPS 坐标，无法导航");
        return;
      }
      if (!this.map) {
        return;
      }

      this.map.once("moveend", () => {
        const targetMarker = this._markerInstances[monitorId];
        if (targetMarker) {
          targetMarker.openPopup();
        }
      });

      this.map.flyTo([safeLat, safeLng], 18, {
        animate: true,
        duration: 1.2,
      });

      // 移动端：点击设备后立即折叠列表，归还完整地图视野
      const isMobile = typeof window !== "undefined" && window.innerWidth <= 768;
      if (isMobile) {
        this.mobileListOpen = false;
        this.searchQuery = "";
      }
    },
    initMap() {
      if (typeof window.L === "undefined") {
        setTimeout(this.initMap, 500);
        return;
      }

      const L = window.L;

      // 1. 街道图（OSM）
      const osm = L.tileLayer(
        "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
        {
          attribution: "&copy; OpenStreetMap contributors",
        }
      );

      // 2. 卫星图（ESRI）
      const satellite = L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        {
          attribution: "&copy; Esri",
        }
      );

      // 地图视角记忆：从 localStorage 恢复最后的中心点和缩放级别
      let savedCenter = [2.0, 20.0];
      let savedZoom = 3;
      try {
        const saved = JSON.parse(localStorage.getItem('xnet_map_state'));
        if (saved && Array.isArray(saved.center) && typeof saved.zoom === 'number') {
          savedCenter = saved.center;
          savedZoom = saved.zoom;
        }
      } catch (_) { /* 解析失败直接用默认值 */ }

      this.map = L.map("leaflet-map", {
        center: savedCenter,
        zoom: savedZoom,
        layers: [satellite],
      });

      // 每次地图移动结束后，将视角保存到 localStorage
      this._saveMapState = () => {
        try {
          const c = this.map.getCenter();
          localStorage.setItem('xnet_map_state', JSON.stringify({
            center: [c.lat, c.lng],
            zoom: this.map.getZoom()
          }));
        } catch (_) { /* 存储失败静默忽略 */ }
      };
      this.map.on('moveend', this._saveMapState);

      // 图层切换控件
      const baseMaps = {
        [this.$t('map_layer_street')]: osm,
        [this.$t('map_layer_satellite')]: satellite,
      };

      L.control.layers(baseMaps, null, { position: "bottomleft" }).addTo(this.map);

      setTimeout(() => {
        this.map.invalidateSize();
      }, 400);

      this.updateMarkers(true);
      this.startTracking();
    },
    startTracking() {
      if ("geolocation" in navigator) {
        this.watchId = navigator.geolocation.watchPosition(
          (position) => {
            if (!this.map) {
              return;
            }
            const pos = [position.coords.latitude, position.coords.longitude];
            if (!this.myLocationMarker) {
              const blueIcon = window.L.divIcon({
                className: "xnet-map-marker-container",
                html: '<div class="pulse-blue" style="width:100%; height:100%;"></div>',
                iconSize: [10, 10],
                iconAnchor: [5, 5],
              });
              this.myLocationMarker = window.L.marker(pos, {
                icon: blueIcon,
              }).addTo(this.map);
              this.myLocationMarker.bindPopup(`<b>${this.$t('map_my_location')}</b>`);
            } else {
              this.myLocationMarker.setLatLng(pos);
            }
          },
          (err) => {
            console.warn("Geolocation warning:", err);
          },
          { enableHighAccuracy: true }
        );
      }
    },
    updateMarkers(firstLoad = false) {
      if (!document.getElementById('xnet-map-styles')) {
          const style = document.createElement('style');
          style.id = 'xnet-map-styles';
          style.innerHTML = `
              @keyframes xnet-pulse-red {
                  0% { box-shadow: 0 0 0 0 rgba(220, 53, 69, 0.8); }
                  70% { box-shadow: 0 0 0 8px rgba(220, 53, 69, 0); }
                  100% { box-shadow: 0 0 0 0 rgba(220, 53, 69, 0); }
              }
              @keyframes xnet-pulse-yellow {
                  0% { box-shadow: 0 0 0 0 rgba(255, 193, 7, 0.8); }
                  70% { box-shadow: 0 0 0 8px rgba(255, 193, 7, 0); }
                  100% { box-shadow: 0 0 0 0 rgba(255, 193, 7, 0); }
              }
              .xnet-anim-down { animation: xnet-pulse-red 1.2s infinite !important; }
              .xnet-anim-warning { animation: xnet-pulse-yellow 1.2s infinite !important; }
              .xnet-custom-popup .leaflet-popup-content-wrapper { padding: 0; overflow: hidden; border-radius: 6px; }
              .xnet-custom-popup .leaflet-popup-content { margin: 0; width: 100% !important; }
              @media (max-width: 768px) {
                  .xnet-custom-popup { width: 280px !important; margin-left: 0 !important; }
                  .xnet-custom-popup .leaflet-popup-content { min-width: unset !important; }
              }
          `;
          document.head.appendChild(style);
      }

      if (!this.map || document.hidden) {
        return;
      }
      
      if (!this.markers) {
        this.markers = [];
      }

      const monitorArray = Array.isArray(this.monitors) ? this.monitors : Object.values(this.monitors || {});
      const currentValidIds = new Set(monitorArray.filter(m => m.lat && m.lng).map(m => String(m.id)));

      if (!this._markerInstances) this._markerInstances = {};
      if (!this._lineInstances) this._lineInstances = {};

      // Remove obsolete markers that are no longer valid
      Object.keys(this._markerInstances).forEach(id => {
          if (!currentValidIds.has(id)) {
              this._markerInstances[id].remove();
              this.markers = this.markers.filter(m => m !== this._markerInstances[id]);
              delete this._markerInstances[id];
          }
      });

      monitorArray.forEach(m => {
          try {
              // [坐标防雷针]：适配层已过滤，双重保险
              if (!m.lat || !m.lng) {
                  return;
              }

              // [P2] 告警过滤：开启时隐藏正常设备（status===1 表示 up）
              const isUp = m.status === 1;
              if (this.showOnlyAlerts && isUp) {
                  // 如果该设备之前已有 marker，将其从地图上移除
                  const existingMarker = this._markerInstances[String(m.id)];
                  if (existingMarker) {
                      existingMarker.remove();
                      delete this._markerInstances[String(m.id)];
                  }
                  return;
              }

              // [状态] 直接调用引擎获得确切状态
              const state = getStatus(m);
              // [视觉] 交由视觉设计系统分配匹配的 UI 主题
              const theme = getTheme(state);

              // --- 1. 角色判定 (从标准化设备模型读取 role) ---
              const role = m.role;
              const roleMap = { 
                  'power_node': this.$t('role_power_node'), 
                  'ats_power_node': this.$t('role_ats_power_node'),
                  'ring_switch': this.$t('role_ring_switch'), 
                  'standard_switch': this.$t('role_standard_switch'), 
                  'router': this.$t('role_router'),
                  'starlink': this.$t('role_starlink'), 
                  'pppoe_onu': this.$t('role_pppoe_onu'),
                  'standard': this.$t('role_standard') 
              };
              const roleName = roleMap[role] || this.$t('Unknown');

              // --- 2. 动态图标定制渲染 (从工厂获取) ---
              const { iconHtml, iSize, iAnchor } = createIcon(role, theme);

              // --- 3. Popup 卡片渲染（带实例缓存，避免热循环中全量重建 VNode）---
              let popupContent;
              if (this._popupInstances[m.id]) {
                  // 已缓存：复用容器，直接重新渲染更新后的 props
                  const cached = this._popupInstances[m.id];
                  popupContent = cached.container;
                  const updatedVnode = createVNode(MapPopup, { monitor: m, theme: theme, roleName: roleName });
                  updatedVnode.appContext = this.$.appContext;
                  render(updatedVnode, cached.container);
              } else {
                  // 首次：创建容器并渲染
                  const container = document.createElement('div');
                  const vnode = createVNode(MapPopup, { monitor: m, theme: theme, roleName: roleName });
                  vnode.appContext = this.$.appContext;
                  render(vnode, container);
                  this._popupInstances[m.id] = { container };
                  popupContent = container;
              }


              const customIcon = window.L.divIcon({ className: '', html: iconHtml, iconSize: iSize, iconAnchor: iAnchor });
              let marker = this._markerInstances[m.id];

              if (marker) {
                  const currentLatLng = marker.getLatLng();
                  if (currentLatLng.lat !== m.lat || currentLatLng.lng !== m.lng) {
                      marker.setLatLng([m.lat, m.lng]);
                  }
                  marker.setIcon(customIcon);
                  // popup 容器是同一个 DOM 对象，内容已由 render() 直接更新，无需 setPopupContent
              } else {
                  marker = window.L.marker([m.lat, m.lng], { icon: customIcon })
                      .bindPopup(popupContent, { maxWidth: 280, minWidth: 170, className: 'xnet-custom-popup' })
                      .addTo(this.map);
                  this.markers.push(marker);
                  this._markerInstances[m.id] = marker;
              }

              // --- [P1 拓扑连线 Diff：数据链路] ---
              if (m.upstream && m.upstream.dataId) {
                  const parent = monitorArray.find(x => x.id === m.upstream.dataId);

                  if (parent && parent.lat && parent.lng) {
                      const parentState   = getStatus(parent);
                      const parentTheme   = getTheme(parentState);

                      // 任意一端 Down/Unknown → 告警链路（红色静止虚线）
                      const isLineCritical =
                          theme.level    === THEME_LEVELS.CRITICAL ||
                          parentTheme.level === THEME_LEVELS.CRITICAL;

                      const flowTheme   = getThemeByLevel(isLineCritical ? THEME_LEVELS.CRITICAL : THEME_LEVELS.NORMAL);
                      const energyColor = flowTheme.flowColor;
                      // 断路时：基底线变暗红，流动线变红静止虚线
                      const baseColor   = isLineCritical ? '#5c1a1a' : '#2b2b2b';
                      const isBroken    = isLineCritical;

                      const latlngs = [[parent.lat, parent.lng], [m.lat, m.lng]];
                      const sortedIds = [String(parent.id), String(m.id)].sort();
                      const lineKey   = `${sortedIds[0]}-${sortedIds[1]}-data`;

                      if (!this._desiredLines) { this._desiredLines = new Set(); }
                      this._desiredLines.add(lineKey);

                      if (this._lineInstances[lineKey]) {
                          const inst = this._lineInstances[lineKey];
                          // 颜色或断路状态变化时才更新，避免不必要的 DOM 操作
                          if (inst.flowColor !== energyColor || inst.isBroken !== isBroken) {
                              inst.base.setStyle({ color: baseColor });
                              inst.flow.setStyle({
                                  color:     energyColor,
                                  dashArray: isBroken ? '6, 8' : '8, 8',
                                  opacity:   isBroken ? 0.85 : 1,
                              });
                              // 断路时停止流动动画，恢复时重启
                              const el = inst.flow.getElement();
                              if (el) {
                                  el.classList.toggle('xnet-data-flow', !isBroken);
                                  el.classList.toggle('xnet-link-broken', isBroken);
                              }
                              inst.flowColor = energyColor;
                              inst.isBroken  = isBroken;
                          }
                      } else {
                          // 新增：完整创建
                          const baseLine = window.L.polyline(latlngs, {
                              color: baseColor, weight: 1, opacity: 0.85, dashArray: ''
                          }).addTo(this.map);
                          const flowLine = window.L.polyline(latlngs, {
                              color:     energyColor,
                              weight:    1,
                              opacity:   isBroken ? 0.85 : 1,
                              dashArray: isBroken ? '6, 8' : '8, 8',
                              className: isBroken ? 'xnet-link-broken' : 'xnet-data-flow',
                          }).addTo(this.map);
                          this._lineInstances[lineKey] = { base: baseLine, flow: flowLine, flowColor: energyColor, isBroken };
                      }
                  }
              }

              // --- [P1 拓扑连线 Diff：供电链路] ---
              if (m.upstream && m.upstream.powerId) {
                  const powerParent = monitorArray.find(x => x.id === m.upstream.powerId);
                  if (powerParent && powerParent.lat && powerParent.lng) {
                      const pwParentState = getStatus(powerParent);
                      const pwParentTheme = getTheme(pwParentState);

                      // 任意一端 Down → 供电断路（红色静止虚线）
                      const isPwCritical =
                          theme.level       === THEME_LEVELS.CRITICAL ||
                          pwParentTheme.level === THEME_LEVELS.CRITICAL;

                      const pwFlowTheme    = getThemeByLevel(isPwCritical ? THEME_LEVELS.CRITICAL : THEME_LEVELS.NORMAL);
                      const pwEnergyColor  = pwFlowTheme.flowColor;
                      const pwBaseColor    = isPwCritical ? '#5c1a1a' : '#2b2b2b';
                      const isPwBroken     = isPwCritical;

                      const pwLatlngs = [[powerParent.lat, powerParent.lng], [m.lat, m.lng]];
                      const sortedIds = [String(powerParent.id), String(m.id)].sort();
                      const pwKey     = `${sortedIds[0]}-${sortedIds[1]}-power`;

                      if (!this._desiredLines) { this._desiredLines = new Set(); }
                      this._desiredLines.add(pwKey);

                      if (this._lineInstances[pwKey]) {
                          const inst = this._lineInstances[pwKey];
                          if (inst.flowColor !== pwEnergyColor || inst.isBroken !== isPwBroken) {
                              inst.base.setStyle({ color: pwBaseColor });
                              inst.flow.setStyle({
                                  color:     pwEnergyColor,
                                  dashArray: isPwBroken ? '6, 8' : '8, 8',
                                  opacity:   isPwBroken ? 0.85 : 1,
                              });
                              const el = inst.flow.getElement();
                              if (el) {
                                  el.classList.toggle('xnet-data-flow',  !isPwBroken);
                                  el.classList.toggle('xnet-link-broken', isPwBroken);
                              }
                              inst.flowColor = pwEnergyColor;
                              inst.isBroken  = isPwBroken;
                          }
                      } else {
                          const pwBase = window.L.polyline(pwLatlngs, {
                              color: pwBaseColor, weight: 1, opacity: 0.85, dashArray: ''
                          }).addTo(this.map);
                          const pwFlow = window.L.polyline(pwLatlngs, {
                              color:     pwEnergyColor,
                              weight:    1,
                              opacity:   isPwBroken ? 0.85 : 1,
                              dashArray: isPwBroken ? '6, 8' : '8, 8',
                              className: isPwBroken ? 'xnet-link-broken' : 'xnet-data-flow',
                          }).addTo(this.map);
                          this._lineInstances[pwKey] = { base: pwBase, flow: pwFlow, flowColor: pwEnergyColor, isBroken: isPwBroken };
                      }
                  }
              }
          } catch (err) {
              console.error(`节点 [${m.name}] 渲染异常，已被隔离:`, err);
          }
      });

      // --- [P1 拓扑连线 Diff 清理：删除本轮不再需要的线段] ---
      Object.keys(this._lineInstances).forEach(key => {
          if (!this._desiredLines || !this._desiredLines.has(key)) {
              this._lineInstances[key].base.remove();
              this._lineInstances[key].flow.remove();
              delete this._lineInstances[key];
          }
      });
      delete this._desiredLines;

      // --- [P2 强制视角对焦，确保有数据且在下一个 tick 处理边界] ---
      if (firstLoad || (!this._hasFitBounds && this.markers.length > 0)) {
          this.$nextTick(() => {
              if (this.markers && this.markers.length > 0) {
                  const group = window.L.featureGroup(this.markers);
                  this.map.fitBounds(group.getBounds(), { padding: [40, 40], maxZoom: 18 });
                  this._hasFitBounds = true; // 记录对焦完成，之后不再由于数据到达而重置视野
              } else if (firstLoad) {
                  // 如果第一次进来也没有任何标记，先放在默认中间点
                  this.map.setView([2.0, 20.0], 3);
              }
          });
      }
    },
  },
};
</script>
<style>
/* Not scoped so leaflet L.divIcon can inherit them across portal */
.xnet-map-marker-container {
    background: transparent !important;
    border: none !important;
    margin: 0 !important;
    padding: 0 !important;
}

.war-room-beacon {
    position: relative;
    width: 20px;
    height: 20px;
}

.beacon-dot {
    position: absolute;
    left: 1px;
    top: 1px;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    border: 3px solid #ffffff;
    z-index: 2;
}

.beacon-pulse {
    position: absolute;
    left: -1px;
    top: -1px;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    opacity: 1;
    z-index: 1;
    animation: beaconPulseAnim 1.8s ease-out infinite;
}

@keyframes beaconPulseAnim {
    0% {
        transform: scale(1);
        opacity: 1;
        box-shadow: 0 0 0 0px var(--beacon-color, #22c55e);
    }
    100% {
        transform: scale(3.5);
        opacity: 0;
        box-shadow: 0 0 0 15px rgba(34, 197, 94, 0);
    }
}

.pulse-red {
  background-color: #dc3545;
  border-radius: 50%;
  box-shadow: 0 0 0 0 rgba(220, 53, 69, 0.7);
  animation: pulse-red-anim 2s infinite;
}
@keyframes pulse-red-anim {
  0% { transform: scale(0.95); box-shadow: 0 0 0 0 rgba(220, 53, 69, 0.7); }
  70% { transform: scale(1); box-shadow: 0 0 0 10px rgba(220, 53, 69, 0); }
  100% { transform: scale(0.95); box-shadow: 0 0 0 0 rgba(220, 53, 69, 0); }
}

.pulse-blue {
  background-color: #0d6efd;
  border: 2px solid white;
  border-radius: 50%;
  box-shadow: 0 0 0 0 rgba(13, 110, 253, 0.7);
  animation: pulse-blue-anim 2s infinite;
}
@keyframes pulse-blue-anim {
  0% { transform: scale(0.95); box-shadow: 0 0 0 0 rgba(13, 110, 253, 0.7); }
  70% { transform: scale(1); box-shadow: 0 0 0 10px rgba(13, 110, 253, 0); }
  100% { transform: scale(0.95); box-shadow: 0 0 0 0 rgba(13, 110, 253, 0); }
}

.pulse-green {
  background-color: #198754;
  border-radius: 50%;
  box-shadow: 0 0 0 0 rgba(25, 135, 84, 0.7);
  animation: pulse-green-anim 2s infinite;
}
@keyframes pulse-green-anim {
  0% { transform: scale(0.95); box-shadow: 0 0 0 0 rgba(25, 135, 84, 0.7); }
  70% { transform: scale(1); box-shadow: 0 0 0 10px rgba(25, 135, 84, 0); }
  100% { transform: scale(0.95); box-shadow: 0 0 0 0 rgba(25, 135, 84, 0); }
}

.dot-gray {
  background-color: #6c757d;
  border-radius: 50%;
  border: 2px solid white;
}

/* 正常链路：流动动效 */
.xnet-data-flow {
  stroke-dasharray: 8 10;
  animation: xnet-flow-animation 1s linear infinite;
}
@keyframes xnet-flow-animation {
  from { stroke-dashoffset: 18; }
  to   { stroke-dashoffset: 0; }
}

/* 断路链路：静止红色虚线，无动画 */
.xnet-link-broken {
  stroke-dasharray: 6 8;
  animation: none !important;
  opacity: 0.85;
}

</style>
<style scoped>
.geomap-panel {
  position: absolute;
  top: 10px;
  right: 10px;
  width: 250px;
  max-height: 480px;
  background-color: rgba(33, 37, 41, 0.85);
  backdrop-filter: blur(4px);
  z-index: 1000;
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-shadow: 0 4px 6px rgba(0,0,0,0.3);
}

.geomap-list {
  overflow-y: auto;
  max-height: 420px;
}

.geomap-list-item {
  cursor: pointer;
  transition: background-color 0.2s;
}

.geomap-list-item:hover {
  background-color: rgba(255, 255, 255, 0.15);
}

.geomap-list::-webkit-scrollbar {
  width: 6px;
}
.geomap-list::-webkit-scrollbar-track {
  background: rgba(0, 0, 0, 0.1);
}
.geomap-list::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.3);
  border-radius: 3px;
}

#leaflet-map {
  min-height: 400px !important;
  height: calc(100vh - 220px) !important;
  width: 100% !important;
  z-index: 100;
  background-color: #e8e8e8;
  display: block !important;
  visibility: visible !important;
}

/* ════════════════════════════════════════
   列表项：重新设计，兼顾桌面与移动端
   ════════════════════════════════════════ */
.geomap-list-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  cursor: pointer;
  border-bottom: 1px solid rgba(255,255,255,0.06);
  transition: background-color 0.15s;
  min-height: 44px; /* 确保触控热区 */
}
.geomap-list-item:hover {
  background-color: rgba(255, 255, 255, 0.1);
}
.geomap-list-item:active {
  background-color: rgba(255, 255, 255, 0.18);
}

.list-item-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}
.list-item-info {
  flex: 1;
  min-width: 0;
}
.list-item-name {
  font-size: 13px;
  font-weight: 600;
  color: rgba(255,255,255,0.9);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.list-item-sub {
  font-size: 11px;
  color: rgba(255,255,255,0.4);
  margin-top: 2px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.list-item-arrow {
  color: rgba(255,255,255,0.3);
  font-size: 18px;
  flex-shrink: 0;
}
.geomap-empty {
  padding: 16px;
  text-align: center;
  color: rgba(255,255,255,0.35);
  font-size: 13px;
}

@media (max-width: 768px) {
  /* 面板贴顶全宽，留左右边距 */
  .geomap-panel {
    top: 10px !important;
    bottom: auto !important;
    left: 10px !important;
    right: 10px !important;
    width: auto !important;
    max-height: 55vh !important;
    border-radius: 10px !important;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.5) !important;
    background: #1e1e28 !important;
    border: 1px solid rgba(255,255,255,0.12) !important;
    padding: 0 !important; /* 移除外层 padding，子元素自行控制 */
  }

  /* 移动端标题保留（显示告警数量有用） */
  .geomap-panel-title {
    font-size: 13px !important;
    color: rgba(255,255,255,0.7) !important;
  }

  /* 搜索框字号 16px，阻止 iOS Safari 自动缩放页面 */
  .geomap-panel input[type="text"] {
    font-size: 16px !important;
    padding: 10px 14px !important;
    border-radius: 8px !important;
  }

  /* 列表项在手机上加高，更好触控 */
  .geomap-list-item {
    min-height: 52px;
    padding: 12px 16px;
  }
  .list-item-name {
    font-size: 14px;
  }
  .list-item-sub {
    font-size: 12px;
  }
  .list-item-arrow {
    font-size: 22px;
  }
}
</style>

