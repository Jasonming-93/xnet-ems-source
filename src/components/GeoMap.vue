<template>
  <div class="position-relative w-100">
    <div id="leaflet-map" class="w-100" style="height: 500px;"></div>
    
    <!-- Radar Navigation Panel -->
    <div class="geomap-panel shadow-sm">
      <div class="border-bottom border-secondary" style="padding: 10px;">
        <div class="geomap-panel-title" style="color: rgba(255, 255, 255, 0.7); font-size: 15px; font-weight: bold; text-align: center; margin-top: 5px; margin-bottom: 12px;">{{ $t('Monitors') }}: {{ monitors.length }}</div>
        <input 
          v-model="searchQuery" 
          type="text" 
          class="form-control form-control-sm bg-dark text-light border-secondary" 
          style="width: 100%; box-sizing: border-box; text-align: left;"
          :placeholder="$t('Search...')"
          @focus="mobileListOpen = true"
          @input="mobileListOpen = true"
        />
      </div>
      <div class="geomap-list" v-show="showList">
        <div 
          v-for="m in filteredMonitors" 
          :key="m.id" 
          class="geomap-list-item p-2 border-bottom border-secondary"
          @click="flyToDevice(m.latitude, m.longitude, m.id)"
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


let markerInstances = {};

export default {
  props: ["monitors"],
  data() {
    return {
      markers: [],
      myLocationMarker: null,
      watchId: null,
      markersLayer: null,
      searchQuery: "",
      mobileListOpen: false, // 移动端列表展开状态，点击列表项后自动折叠
      topologyLines: [],
    };
  },
  computed: {
    filteredMonitors() {
      const q = this.searchQuery.toLowerCase();
      return this.monitors.filter((m) => {
        if (!m.latitude || !m.longitude) {
          return false;
        }
        if (!q) {
          return true;
        }
        return (
          (m.name && m.name.toLowerCase().includes(q)) ||
          (m.hostname && m.hostname.toLowerCase().includes(q)) ||
          (m.url && m.url.toLowerCase().includes(q)) ||
          (m.ip && m.ip.toLowerCase().includes(q))
        );
      });
    },
    // PC 端始终展示列表；移动端（≤768px）依赖 mobileListOpen 显式控制展开/折叠
    showList() {
      const isMobile = typeof window !== "undefined" && window.innerWidth <= 768;
      if (!isMobile) return true;
      return this.mobileListOpen;
    },
  },
  watch: {
    monitors: {
      deep: true,
      handler() {
        setTimeout(() => {
          this.updateMarkers(false);
        }, 500);
      },
    },
    "$root.monitorList": {
      deep: true,
      handler() {
        setTimeout(() => {
          this.updateMarkers(false);
        }, 500);
      },
    },
    "$root.publicLastHeartbeatList": {
      deep: true,
      handler() {
        setTimeout(() => {
          this.updateMarkers(false);
        }, 500);
      },
    },
  },
  mounted() {
    this.$nextTick(() => {
      this.initMap();
    });
  },
  beforeUnmount() {
    if (this.map) {
      this.map.remove();
    }
    if (this.watchId) {
      navigator.geolocation.clearWatch(this.watchId);
    }
  },
  methods: {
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
        const targetMarker = markerInstances[monitorId];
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
      // Ensure L is loaded
      if (typeof window.L === "undefined") {
        setTimeout(this.initMap, 500);
        return;
      }
      const L = window.L;
      this.map = L.map("leaflet-map").setView([2.0, 20.0], 3);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap contributors",
      }).addTo(this.map);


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
                className: "pulse-blue",
                iconSize: [16, 16],
                iconAnchor: [8, 8],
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
              .xnet-anim-down { animation: xnet-pulse-red 1.2s infinite !important; }
              .xnet-custom-popup .leaflet-popup-content-wrapper { padding: 0; overflow: hidden; border-radius: 6px; }
              .xnet-custom-popup .leaflet-popup-content { margin: 0; width: 100% !important; }
          `;
          document.head.appendChild(style);
      }

      if (!this.map) {
        return;
      }
      
      if (this.markers && this.markers.length > 0) {
        this.markers.forEach(m => m.remove());
      }
      this.markers = [];
      markerInstances = {};

      if (this.topologyLines) {
        this.topologyLines.forEach((line) => line.remove());
      }
      this.topologyLines = [];

      let validCount = 0;
      const monitorArray = Array.isArray(this.monitors) ? this.monitors : Object.values(this.monitors || {});
      
      let searchArray = monitorArray;
      if (this.$root && this.$root.monitorList) {
          const rootArray = Array.isArray(this.$root.monitorList) ? this.$root.monitorList : Object.values(this.$root.monitorList);
          searchArray = [...searchArray, ...rootArray];
      }

      monitorArray.forEach(m => {
          try {
              // [坐标防雷针]：没有坐标的孤儿节点直接跳过，保护大盘不崩！
              if (!m.latitude || !m.longitude) return;

              // [状态深度索敌]
              let currentStatus = m.status;
              if (this.$root && this.$root.publicLastHeartbeatList && this.$root.publicLastHeartbeatList[m.id]) {
                  currentStatus = this.$root.publicLastHeartbeatList[m.id].status;
              } else if (this.$root && this.$root.lastHeartbeatList && this.$root.lastHeartbeatList[m.id]) {
                  currentStatus = this.$root.lastHeartbeatList[m.id].status;
              }

              const isNodeDown = Number(currentStatus) === 0 || Number(currentStatus) === 2 || Number(currentStatus) === 3;

              // --- 1. 角色判定与免死金牌 (纯净版：完全依赖 device_role) ---
              const role = m.device_role || 'standard';
              const roleMap = { 'power_node': '⚡ 独立供电', 'ring_switch': '🟣 交换机节点', 'starlink': '🛰️ 星链终端', 'standard': '📶 接入节点' };
              const roleName = roleMap[role] || '未知设备';

              // 哑设备免死金牌：电源和交换机不参与断网红点闪烁
              const isPassiveDevice = (role === 'power_node' || role === 'ring_switch');
              const displayNodeDown = isPassiveDevice ? false : isNodeDown; 

              // --- 2. 动态图标定制渲染 (全局 UI 极致精修 + 纯圆发光重构) ---
              let iconHtml = ''; let iSize = [8, 8]; let iAnchor = [4, 4];

              if (role === 'power_node') {
                  // 电源：14x14 精致小巧的黄底方块
                  iconHtml = `<div style="width: 14px; height: 14px; background: #ffc107; border-radius: 3px; display: flex; align-items: center; justify-content: center; font-size: 10px; font-weight: bold; color: black; border: 1.5px solid white; box-shadow: 0 1px 3px rgba(0,0,0,0.4);">⚡</div>`;
                  iSize = [14, 14]; iAnchor = [7, 7];
              } else if (role === 'ring_switch') {
                  // 交换机：12x12 纯紫圆点极简风
                  iconHtml = `<div style="width: 12px; height: 12px; background: #a200ff; border-radius: 50%; border: 1.5px solid white; box-shadow: 0 0 6px rgba(162, 0, 255, 0.8);"></div>`;
                  iSize = [12, 12]; iAnchor = [6, 6];
              } else if (role === 'starlink') {
                  // 星链：18x18 深色卫星，避免喧宾夺主
                  const slColor = displayNodeDown ? '#dc3545' : '#1e1e2d'; 
                  const animClass = displayNodeDown ? 'xnet-anim-down' : '';
                  iconHtml = `<div class="${animClass}" style="width: 18px; height: 18px; background: ${slColor}; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 10px; color: white; border: 1.5px solid white; box-shadow: 0 1px 4px rgba(0,0,0,0.4);">🛰️</div>`;
                  iSize = [18, 18]; iAnchor = [9, 9];
              } else {
                  // AP / 普通节点：纯正 SVG 经典水滴气泡 (精缩至 18x26)
                  const dotColor = displayNodeDown ? '#dc3545' : '#5cb85c';
                  // 【核心修复】：剥离呼吸灯层，使用绝对正圆形 div 垫底，彻底消除方形红框阴影！
                  const glowHtml = displayNodeDown ? `<div class="xnet-anim-down" style="position: absolute; top: 0; left: 0; width: 18px; height: 18px; background: ${dotColor}; border-radius: 50%;"></div>` : '';
                  iconHtml = `<div style="position: relative; width: 18px; height: 26px;">
                      ${glowHtml}
                      <svg width="18" height="26" viewBox="0 0 24 35" style="position: absolute; top: 0; left: 0; filter: drop-shadow(0px 2px 3px rgba(0,0,0,0.4)); z-index: 2;">
                          <path d="M12 1.5C6.2 1.5 1.5 6.2 1.5 12c0 7.5 10.5 21.5 10.5 21.5s10.5-14 10.5-21.5C22.5 6.2 17.8 1.5 12 1.5z" fill="${dotColor}" stroke="white" stroke-width="2.5"/>
                          <g transform="translate(12, 11) scale(0.6) translate(-12, -12)">
                              <path d="M12 18l2.4-1.6c-0.67-0.5-1.5-0.8-2.4-0.8s-1.73 0.3-2.4 0.8L12 18zM12 10c-1.8 0-3.46 0.6-4.8 1.6l1.2 1.6c1.03-0.75 2.29-1.2 3.6-1.2s2.57 0.45 3.6 1.2l1.2-1.6c-1.34-1-3-1.6-4.8-1.6zM12 6c-3.1 0-5.9 1.1-8.1 3l1.2 1.6c1.8-1.4 4.15-2.2 6.9-2.2s5.1 0.8 6.9 2.2l1.2-1.6c-2.2-1.9-5-3-8.1-3z" fill="white"/>
                          </g>
                      </svg>
                  </div>`;
                  iSize = [18, 26]; iAnchor = [9, 26]; // 锚点严格对齐水滴最底部尖峰
              }

              // --- 3. 动态拼接物资卡片 (智能做减法) ---
              const rawHost = String(m.hostname || m.url || '');
              const safeUrl = rawHost ? (rawHost.startsWith('http') ? rawHost : 'http://' + rawHost) : 'javascript:void(0);';
              const hostDisplay = rawHost.replace(/https?:\/\//, '') || '未配置';
              const macDisplay = m.mac || m.macAddress || m.mac_address || '未录入';
              const dataCableDisplay = m.data_cable_type || '无';
              const powerCableDisplay = m.power_cable_type || '无';

              // 按需渲染表格行：哑设备(供电/交换)隐藏管理后台和 MAC 地址
              let tableRows = '';
              if (!isPassiveDevice) {
                  tableRows += `<tr><td style="padding: 4px 0; color: #7e8299; width: 60px; border-bottom: 1px dashed #eff2f5;">管理后台</td><td style="padding: 4px 0; font-weight: 500; border-bottom: 1px dashed #eff2f5;"><a href="${safeUrl}" target="_blank" style="color: #009ef7; text-decoration: none; font-weight: bold; font-family: monospace;">${hostDisplay} ↗</a></td></tr>`;
              }
              tableRows += `<tr><td style="padding: 4px 0; color: #7e8299; width: 60px; border-bottom: 1px dashed #eff2f5;">数据链路</td><td style="padding: 4px 0; font-weight: 500; border-bottom: 1px dashed #eff2f5;">${dataCableDisplay}</td></tr>`;
              tableRows += `<tr><td style="padding: 4px 0; color: #7e8299; width: 60px; border-bottom: ${isPassiveDevice ? 'none' : '1px dashed #eff2f5'};">供电链路</td><td style="padding: 4px 0; font-weight: 500; border-bottom: ${isPassiveDevice ? 'none' : '1px dashed #eff2f5'};">${powerCableDisplay}</td></tr>`;
              if (!isPassiveDevice) {
                  tableRows += `<tr><td style="padding: 4px 0; color: #7e8299;">MAC地址</td><td style="padding: 4px 0; font-weight: 600; font-family: monospace; color: #5e6278;">${macDisplay}</td></tr>`;
              }

              const popupContent = `
                  <div style="font-family: system-ui, -apple-system, sans-serif; min-width: 170px; margin: 0; background: #fff;">
                      <div style="background: #1e1e2d; color: #fff; padding: 10px 14px;">
                          <div style="font-size: 14px; font-weight: bold; line-height: 1.1; word-break: break-all;">${m.name}</div>
                          <div style="font-size: 11px; color: #a1a5b7; margin-top: 4px; display: flex; align-items: center; gap: 3px;">
                              <span style="width: 7px; height: 7px; border-radius: 50%; background: ${displayNodeDown ? '#dc3545' : '#198754'};"></span>
                              ${displayNodeDown ? '节点异常' : '运行正常'} · ${roleName}
                          </div>
                      </div>
                      <div style="padding: 10px 14px;">
                          <table style="width: 100%; font-size: 12px; color: #3f4254; border-collapse: collapse;">${tableRows}</table>
                          <div style="margin-top: 10px;">
                              <a href="https://www.google.com/maps/search/?api=1&query=${m.latitude},${m.longitude}" target="_blank" style="display: block; width: 100%; background-color: #1e1e2d; color: #fff; text-align: center; padding: 7px 0; border-radius: 4px; text-decoration: none; font-size: 12px; font-weight: 600;">🧭 导航至此地点</a>
                          </div>
                      </div>
                  </div>`;

              const customIcon = window.L.divIcon({ className: '', html: iconHtml, iconSize: iSize, iconAnchor: iAnchor });
              const marker = window.L.marker([m.latitude, m.longitude], { icon: customIcon })
                  .bindPopup(popupContent, { maxWidth: 280, minWidth: 170, className: 'xnet-custom-popup' })
                  .addTo(this.map);
              this.markers.push(marker);
              markerInstances[m.id] = marker;

              // --- [重构 Phase 2 拓扑连线逻辑] ---
              if (m.upstream_data_id) {
                  const rootList = (this.$root && this.$root.monitorList) ? Object.values(this.$root.monitorList) : [];
                  const upstreamArray = [...rootList, ...monitorArray];
                  const parent = upstreamArray.find(x => x.id == m.upstream_data_id);

                  if (parent && parent.latitude && parent.longitude) {
                      let pStatus = parent.status;
                      if (this.$root && this.$root.publicLastHeartbeatList && this.$root.publicLastHeartbeatList[parent.id]) pStatus = this.$root.publicLastHeartbeatList[parent.id].status;
                      else if (this.$root && this.$root.lastHeartbeatList && this.$root.lastHeartbeatList[parent.id]) pStatus = this.$root.lastHeartbeatList[parent.id].status;

                      const isParentDown = Number(pStatus) === 0 || Number(pStatus) === 2 || Number(pStatus) === 3;
                      const isLineDown = isNodeDown || isParentDown;

                      let lineColor = '#198754';
                      if (isLineDown) lineColor = '#dc3545';
                      else if (dataCableDisplay.includes('光缆')) lineColor = '#fd7e14';
                      else if (dataCableDisplay.includes('网线')) lineColor = '#0d6efd';

                      const line = window.L.polyline(
                          [[parent.latitude, parent.longitude], [m.latitude, m.longitude]],
                          { color: lineColor, weight: isLineDown ? 2 : 3, dashArray: isLineDown ? '5,10' : '', opacity: 0.85 }
                      ).addTo(this.map);
                      this.topologyLines.push(line);
                  }
              }

              // 独立供电链路
              if (m.upstream_power_id) {
                  const rootList2 = (this.$root && this.$root.monitorList) ? Object.values(this.$root.monitorList) : [];
                  const powerParent = [...rootList2, ...monitorArray].find(x => x.id == m.upstream_power_id);
                  if (powerParent && powerParent.latitude && powerParent.longitude) {
                      const line = window.L.polyline(
                          [[powerParent.latitude, powerParent.longitude], [m.latitude, m.longitude]],
                          { color: '#ffc107', dashArray: '10, 10', weight: 2, opacity: 0.8 }
                      ).addTo(this.map);
                      this.topologyLines.push(line);
                  }
              }
          } catch (err) {
              console.error(`节点 [${m.name}] 渲染异常，已被隔离:`, err);
          }
      });

      // --- [强制视角对焦] ---
      if (firstLoad) {
        if (this.markers && this.markers.length > 0) {
            const group = window.L.featureGroup(this.markers);
            this.map.fitBounds(group.getBounds(), { padding: [40, 40], maxZoom: 18 });
        } else {
            this.map.setView([2.0, 20.0], 3);
        }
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

