<template>
  <div class="position-relative w-100">
    <div id="leaflet-map" class="w-100" style="height: 500px;"></div>
    
    <!-- Radar Navigation Panel -->
    <div class="geomap-panel shadow" style="border-radius: 8px; overflow: hidden; background: #2b2b36; border: 1px solid rgba(255,255,255,0.1);">
      <div :style="showList ? 'border-bottom: 1px solid rgba(255,255,255,0.1); padding: 12px 14px;' : 'padding: 12px 14px;'">
        <div class="geomap-panel-title" style="color: rgba(255, 255, 255, 0.85); font-size: 16px; font-weight: 600; text-align: center; margin-top: 2px; margin-bottom: 12px;">{{ $t('Monitors') }}: {{ monitors.length }}</div>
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
          class="geomap-list-item p-2 border-bottom border-secondary"
          @click="flyToDevice(m.lat, m.lng, m.id)"
        >
          <div class="fw-bold text-light" style="font-size: 0.9rem;">{{ m.name }}</div>
        </div>
        <div v-if="filteredMonitors.length === 0" class="p-3 text-center text-muted small">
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
    };
  },
  computed: {
    filteredMonitors() {
      const q = this.searchQuery.toLowerCase();
      return this.monitors.filter((m) => {
        if (!m.lat || !m.lng) {
          return false;
        }
        if (!q) {
          return true;
        }
        return (
          (m.name && m.name.toLowerCase().includes(q)) ||
          (m.hostname && m.hostname.toLowerCase().includes(q))
        );
      });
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
  },
  created() {
    this.markers = [];
    this.myLocationMarker = null;
    this.markersLayer = null;
    
    // P1 修复：将全局模块变量改为组件实例变量，防止多组件实例冲突
    this._markerInstances = {};
    this._lineInstances = {};
    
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
    if (this.map) {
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

      // 默认先用街道图
      this.map = L.map("leaflet-map", {
        center: [2.0, 20.0],
        zoom: 3,
        layers: [satellite],
      });

      // 图层切换控件
      const baseMaps = {
        "街道地图": osm,
        "卫星地图": satellite,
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
              this.myLocationMarker.bindPopup("<b>My Location</b>");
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

              // --- 3. 动态拼接物资卡片 (从标准化模型读取) ---
              const safeName = escapeHtml(m.name);
              const unescapedHost = String(m.hostname || '');
              const builtUrl = unescapedHost ? (unescapedHost.startsWith('http') ? unescapedHost : 'http://' + unescapedHost) : 'javascript:void(0);';
              const safeUrl = escapeHtml(builtUrl);
              const hostDisplay = escapeHtml(unescapedHost.replace(/https?:\/\//, '')) || this.$t('not_configured');
              const macDisplay = escapeHtml(m.mac) || this.$t('not_entered');
              const cableMap = {
                  '2芯光缆': this.$t('optics_2_core'),
                  '4芯光缆': this.$t('optics_4_core'),
                  '8芯纯网线': this.$t('eth_8_core'),
                  '4电4网': this.$t('hybrid_4p_4e'),
                  '光电复合缆': this.$t('hybrid_optic_power'),
                  '2芯电源线': this.$t('power_2_core'),
                  '4芯电源线': this.$t('power_4_core')
              };
              const dataCableDisplay = cableMap[m.links.data] || m.links.data || this.$t('none');
              const powerCableDisplay = cableMap[m.links.power] || m.links.power || this.$t('none');

              // 按需渲染表格行：哑设备(供电/交换)隐藏管理后台和 MAC 地址
              const tdLabel = `style="padding: 5px 0; color: #7e8299; width: 80px; white-space: nowrap; border-bottom: 1px dashed #eff2f5; vertical-align: top;"`;
              const tdValue = `style="padding: 5px 0; font-weight: 500; border-bottom: 1px dashed #eff2f5;"`;

              let tableRows = '';

              // 1. PPPoE 用户名（仅 pppoe_onu 且有值时）
              if (role === 'pppoe_onu' && m.pppoeUser) {
                  const safePppoeUser = escapeHtml(m.pppoeUser);
                  tableRows += `<tr><td ${tdLabel}>${this.$t('pppoe_username')}</td><td style="padding: 5px 0; font-weight: 600; font-family: monospace; border-bottom: 1px dashed #eff2f5;">${safePppoeUser}</td></tr>`;
              }
              // 2. 管理后台
              if (role !== 'power_node') {
                  tableRows += `<tr><td ${tdLabel}>${this.$t('admin_dashboard')}</td><td ${tdValue}><a href="${safeUrl}" target="_blank" style="color: #009ef7; text-decoration: none; font-weight: bold; font-family: monospace;">${hostDisplay} ↗</a></td></tr>`;
              }
              // 3. 数据链路
              tableRows += `<tr><td ${tdLabel}>${this.$t('data_link')}</td><td ${tdValue}>${escapeHtml(dataCableDisplay)}</td></tr>`;
              // 4. 供电链路
              tableRows += `<tr><td ${tdLabel}>${this.$t('power_link')}</td><td ${tdValue}>${escapeHtml(powerCableDisplay)}</td></tr>`;
              // 5. MAC 地址最后
              if (role !== 'power_node') {
                  tableRows += `<tr><td style="padding: 5px 0; color: #7e8299; white-space: nowrap; vertical-align: top;">${this.$t('mac_address')}</td><td style="padding: 5px 0; font-weight: 500; font-family: monospace; color: #5e6278;">${macDisplay}</td></tr>`;
              }

              // 导航链接
              const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${m.lat},${m.lng}`;

              const popupContent = `
                  <div style="font-family: system-ui, -apple-system, sans-serif; min-width: 210px; margin: 0; background: #fff; border-radius: 6px; overflow: hidden;">
                      <!-- Header -->
                      <div style="background: #1e1e2d; color: #fff; padding: 10px 14px; position: relative;">
                          <div style="font-size: 14px; font-weight: bold; line-height: 1.2; word-break: break-all; padding-right: 28px;">${safeName}</div>
                          <div style="font-size: 11px; color: #a1a5b7; margin-top: 5px; display: flex; align-items: center; gap: 5px; flex-wrap: wrap;">
                              <span style="width: 7px; height: 7px; border-radius: 50%; background: ${theme.badgeColor}; flex-shrink: 0; display:inline-block;"></span>
                              <span>${this.$t(theme.i18nKey)}</span>
                              <span style="color:#4a4a6a;">·</span>
                              <span style="white-space: nowrap;">${roleName}</span>
                          </div>
                          <!-- 导航图标按钮（右上角） -->
                          <a href="${mapsUrl}" target="_blank"
                             title="${this.$t('navigate_here')}"
                             style="position: absolute; top: 10px; right: 10px; width: 24px; height: 24px; border-radius: 50%; background: rgba(255,255,255,0.12); display: flex; align-items: center; justify-content: center; text-decoration: none; font-size: 14px; line-height: 1; transition: background 0.2s;"
                             onmouseover="this.style.background='rgba(255,255,255,0.25)'"
                             onmouseout="this.style.background='rgba(255,255,255,0.12)'"
                          >🧭</a>
                      </div>
                      <!-- Body -->
                      <div style="padding: 8px 14px 10px;">
                          <table style="width: 100%; font-size: 12px; color: #3f4254; border-collapse: collapse;">${tableRows}</table>
                      </div>
                  </div>`;


              const customIcon = window.L.divIcon({ className: '', html: iconHtml, iconSize: iSize, iconAnchor: iAnchor });
              let marker = this._markerInstances[m.id];

              if (marker) {
                  const currentLatLng = marker.getLatLng();
                  if (currentLatLng.lat !== m.lat || currentLatLng.lng !== m.lng) {
                      marker.setLatLng([m.lat, m.lng]);
                  }
                  marker.setIcon(customIcon);
                  marker.setPopupContent(popupContent);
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
                      const parentState = getStatus(parent);
                      const parentTheme = getTheme(parentState);
                      const isLineCritical = theme.level === THEME_LEVELS.CRITICAL || parentTheme.level === THEME_LEVELS.CRITICAL;
                      const flowTheme = getThemeByLevel(isLineCritical ? THEME_LEVELS.CRITICAL : THEME_LEVELS.NORMAL);
                      const energyColor = flowTheme.flowColor;
                      const latlngs = [[parent.lat, parent.lng], [m.lat, m.lng]];
                      
                      // 使用排序的 ID 避免双向绑定引起的拓扑环路(重复绘制)
                      const sortedIds = [String(parent.id), String(m.id)].sort();
                      const lineKey = `${sortedIds[0]}-${sortedIds[1]}-data`;

                      if (!this._desiredLines) { this._desiredLines = new Set(); }
                      this._desiredLines.add(lineKey);

                      if (this._lineInstances[lineKey]) {
                          // 已存在：仅当颜色变化时才更新流动线颜色
                          if (this._lineInstances[lineKey].flowColor !== energyColor) {
                              this._lineInstances[lineKey].flow.setStyle({ color: energyColor });
                              this._lineInstances[lineKey].flowColor = energyColor;
                          }
                      } else {
                          // 新增：完整创建
                          const baseLine = window.L.polyline(latlngs, {
                              color: '#2b2b2b', weight: 1, opacity: 0.85, dashArray: ''
                          }).addTo(this.map);
                          const flowLine = window.L.polyline(latlngs, {
                              color: energyColor, weight: 1, opacity: 1,
                              dashArray: '8, 8', className: 'xnet-data-flow'
                          }).addTo(this.map);
                          this._lineInstances[lineKey] = { base: baseLine, flow: flowLine, flowColor: energyColor };
                      }
                  }
              }

              // --- [P1 拓扑连线 Diff：供电链路] ---
              if (m.upstream && m.upstream.powerId) {
                  const powerParent = monitorArray.find(x => x.id === m.upstream.powerId);
                  if (powerParent && powerParent.lat && powerParent.lng) {
                      const pwFlowTheme = getThemeByLevel(theme.level === THEME_LEVELS.CRITICAL ? THEME_LEVELS.CRITICAL : THEME_LEVELS.NORMAL);
                      const pwEnergyColor = pwFlowTheme.flowColor;
                      const pwLatlngs = [[powerParent.lat, powerParent.lng], [m.lat, m.lng]];
                      
                      // 使用排序的 ID 避免双向绑定引起的拓扑环路(重复绘制)
                      const sortedIds = [String(powerParent.id), String(m.id)].sort();
                      const pwKey = `${sortedIds[0]}-${sortedIds[1]}-power`;

                      if (!this._desiredLines) { this._desiredLines = new Set(); }
                      this._desiredLines.add(pwKey);

                      if (this._lineInstances[pwKey]) {
                          // 已存在：仅当颜色变化时才更新流动线颜色
                          if (this._lineInstances[pwKey].flowColor !== pwEnergyColor) {
                              this._lineInstances[pwKey].flow.setStyle({ color: pwEnergyColor });
                              this._lineInstances[pwKey].flowColor = pwEnergyColor;
                          }
                      } else {
                          // 新增：完整创建
                          const pwBase = window.L.polyline(pwLatlngs, {
                              color: '#2b2b2b', weight: 1, opacity: 0.85, dashArray: ''
                          }).addTo(this.map);
                          const pwFlow = window.L.polyline(pwLatlngs, {
                              color: pwEnergyColor, weight: 1, opacity: 1,
                              dashArray: '8, 8', className: 'xnet-data-flow'
                          }).addTo(this.map);
                          this._lineInstances[pwKey] = { base: pwBase, flow: pwFlow, flowColor: pwEnergyColor };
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

/* 实时数据流线缆动效 (非 scoped，直接作用到 Leaflet SVG 节点) */
.xnet-data-flow {
  stroke-dasharray: 8 10; /* 8px 光带，10px 间隔 */
  animation: xnet-flow-animation 1s linear infinite;
}
@keyframes xnet-flow-animation {
  from { stroke-dashoffset: 18; }
  to   { stroke-dashoffset: 0; }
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
  min-height: 500px !important;
  height: 500px !important;
  width: 100% !important;
  z-index: 100;
  background-color: #e8e8e8;
  display: block !important;
  visibility: visible !important;
}

@media (max-width: 768px) {
  /* 移动端：顶部悬浮搜索框，不遮挡地图手势区域 */
  .geomap-panel {
    top: 15px !important;
    bottom: auto !important;
    left: 15px !important;
    right: 15px !important;
    width: auto !important;
    max-height: 60vh !important;
    border-radius: 8px !important;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4) !important;
    background: var(--theme-background, #1e1e22) !important; /* 兼容暗黑主题底色，防止透明度叠加失控 */
    padding: 10px !important;
  }

  /* 移动端隐藏计数标题，节省纵向空间 */
  .geomap-panel-title {
    display: none !important;
  }
}
</style>

