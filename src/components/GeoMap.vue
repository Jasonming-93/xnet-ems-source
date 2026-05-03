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

let markerInstances = {};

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
        setTimeout(() => {
          this.updateMarkers(false);
        }, 500);
      },
    },
  },
  created() {
    this.markers = [];
    this.myLocationMarker = null;
    this.markersLayer = null;
    this.topologyLines = [];
  },
  mounted() {
    this.$nextTick(() => {
      this.initMap();
    });
    document.addEventListener("visibilitychange", this.handleVisibilityChange);
  },
  beforeUnmount() {
    document.removeEventListener("visibilitychange", this.handleVisibilityChange);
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

      if (!this.map || document.hidden) {
        return;
      }
      
      if (!this.markers) {
        this.markers = [];
      }
      if (!this.topologyLines) {
        this.topologyLines = [];
      }

      // Clean up topology lines
      this.topologyLines.forEach((line) => line.remove());
      this.topologyLines = [];

      const monitorArray = Array.isArray(this.monitors) ? this.monitors : Object.values(this.monitors || {});
      const currentValidIds = new Set(monitorArray.filter(m => m.lat && m.lng).map(m => String(m.id)));

      // Remove obsolete markers that are no longer valid
      Object.keys(markerInstances).forEach(id => {
          if (!currentValidIds.has(id)) {
              markerInstances[id].remove();
              this.markers = this.markers.filter(m => m !== markerInstances[id]);
              delete markerInstances[id];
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
                  'power_node': `⚡ ${this.$t('role_power_node')}`, 
                  'ring_switch': `💠 ${this.$t('role_standard_switch')}`, 
                  'standard_switch': `💠 ${this.$t('role_standard_switch')}`, 
                  'router': `🥏 ${this.$t('role_router')}`,
                  'starlink': `🛰️ ${this.$t('role_starlink')}`, 
                  'pppoe_onu': `📶 ${this.$t('role_pppoe_onu')}`,
                  'standard': `📶 ${this.$t('role_standard')}` 
              };
              const roleName = roleMap[role] || this.$t('Unknown');

              // --- 2. 动态图标定制渲染 (全局 UI 精修 + 饱满型水滴重构) ---
              let iconHtml = ''; 
              let iSize = [8, 8]; 
              let iAnchor = [4, 4];
              const animClass = theme.pulseClass;

              if (role === 'power_node') {
                  // 独立供电：17x17 黄底方块（与 AP 水滴宽度对齐）
                  iconHtml = `<div style="width: 17px; height: 17px; background: #ffc107; border-radius: 3px; display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: bold; color: black; border: 1px solid white; box-shadow: 0 1px 3px rgba(0,0,0,0.4);">⚡</div>`;
                  iSize = [17, 17]; 
                  iAnchor = [8, 8];
              } else if (role === 'ring_switch' || role === 'standard_switch') {
                  // 交换机：精仿 Cisco 3D 蓝色方块风格（带状态规则联动）
                  const sColorTop = theme.switch.top;
                  const sColorLeft = theme.switch.left;
                  const sColorRight = theme.switch.right;
                  
                  iconHtml = `<div class="${animClass}" style="position: relative; width: 30px; height: 24px; display: flex; align-items: center; justify-content: center;">
                      <svg width="30" height="24" viewBox="0 0 28 20" style="filter: drop-shadow(0px 3px 4px rgba(0,0,0,0.5));">
                          <!-- 右侧面 -->
                          <path d="M 14 14 L 26 8 L 26 12 L 14 18 Z" fill="${sColorRight}" stroke="none"/>
                          <!-- 左侧面 -->
                          <path d="M 2 8 L 14 14 L 14 18 L 2 12 Z" fill="${sColorLeft}" stroke="none"/>
                          <!-- 顶面 -->
                          <polygon points="14,2 26,8 14,14 2,8" fill="${sColorTop}" stroke="none"/>
                          <!-- 轮廓线 -->
                          <path d="M 14 2 L 26 8 L 26 12 L 14 18 L 2 12 L 2 8 Z" fill="none" stroke="white" stroke-width="1.2" stroke-linejoin="round"/>
                          <path d="M 14 14 L 2 8 M 14 14 L 26 8 M 14 14 L 14 18" fill="none" stroke="white" stroke-width="1.2" stroke-linejoin="round"/>
                          
                          <!-- 左侧面的 SWITCH 文字 -->
                          <text x="3.5" y="12.5" fill="rgba(255,255,255,0.9)" font-size="2.6" font-family="Arial, sans-serif" font-weight="900" transform="rotate(26.5, 3.5, 12.5)">SWITCH</text>

                          <!-- Cisco 经典向外箭头 -->
                          <ellipse cx="14" cy="8" rx="2.8" ry="1.4" fill="none" stroke="white" stroke-width="1.5"/>
                          <g stroke="white" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none">
                              <!-- 右上 -->
                              <path d="M 16.5 6.7 L 21 4.5 M 21 4.5 L 18 4 M 21 4.5 L 20 6.5" />
                              <!-- 左上 -->
                              <path d="M 11.5 6.7 L 7 4.5 M 7 4.5 L 10 4 M 7 4.5 L 8 6.5" />
                              <!-- 右下 -->
                              <path d="M 16.5 9.3 L 21 11.5 M 21 11.5 L 20 9.5 M 21 11.5 L 18 12" />
                              <!-- 左下 -->
                              <path d="M 11.5 9.3 L 7 11.5 M 7 11.5 L 8 9.5 M 7 11.5 L 10 12" />
                          </g>
                      </svg>
                  </div>`;
                  iSize = [30, 24]; 
                  iAnchor = [15, 12];
              } else if (role === 'router') {
                  // 路由器：精仿 Cisco 3D 风格（带状态规则联动）
                  const rColorBody = theme.router.body;
                  const rColorTop = theme.router.top;
                  
                  iconHtml = `<div class="${animClass}" style="position: relative; width: 24px; height: 24px; border-radius: 50%; display: flex; align-items: center; justify-content: center;">
                      <svg width="24" height="20" viewBox="0 0 24 20" style="filter: drop-shadow(0px 2px 3px rgba(0,0,0,0.5));">
                          <path d="M 2 8 L 2 14 C 2 18 22 18 22 14 L 22 8 Z" fill="${rColorBody}" stroke="white" stroke-width="1.2"/>
                          <ellipse cx="12" cy="8" rx="10" ry="4" fill="${rColorTop}" stroke="white" stroke-width="1.2"/>
                          <g stroke="white" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" fill="none">
                              <path d="M 11 7.5 L 7 7.5 L 7 6 M 7 6 L 5.5 7 M 7 6 L 8.5 7" />
                              <path d="M 13 7.5 L 17 7.5 L 17 6 M 17 6 L 15.5 7 M 17 6 L 18.5 7" />
                              <path d="M 11 8.5 L 7 8.5 L 7 10 M 7 10 L 5.5 9 M 7 10 L 8.5 9" />
                              <path d="M 13 8.5 L 17 8.5 L 17 10 M 17 10 L 15.5 9 M 17 10 L 18.5 9" />
                          </g>
                      </svg>
                  </div>`;
                  iSize = [24, 24]; 
                  iAnchor = [12, 12];
              } else if (role === 'starlink') {
                  // 星链：20x20 深色科技圆点，故障联动报警
                  const slColor = theme.starlink; 
                  
                  iconHtml = `<div class="${animClass}" style="width: 20px; height: 20px; background: ${slColor}; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 11px; color: white; border: 1.5px solid white; box-shadow: 0 1px 4px rgba(0,0,0,0.4);">🛰️</div>`;
                  iSize = [20, 20]; 
                  iAnchor = [10, 10];
              } else if (role === 'pppoe_onu') {
                  // PPPoE ONU
                  const dotColor = theme.pppoe;
                  const glowHtml = theme.level === THEME_LEVELS.CRITICAL ? `<div class="${animClass}" style="position: absolute; top: 1px; left: 1px; width: 15px; height: 15px; background: ${dotColor}; border-radius: 50%;"></div>` : '';
                  iconHtml = `<div style="position: relative; width: 17px; height: 24px;">
                      ${glowHtml}
                      <svg width="17" height="24" viewBox="0 0 24 32" style="position: absolute; top: 0; left: 0; filter: drop-shadow(0px 2px 3px rgba(0,0,0,0.4)); z-index: 2;">
                          <path d="M12 2C6.48 2 2 6.48 2 12c0 6 10 18 10 18s10-12 10-18c0-5.52-4.48-10-10-10z" fill="${dotColor}" stroke="white" stroke-width="2"/>
                          <g transform="translate(12, 13.5) scale(0.78) translate(-12, -12)">
                              <path d="M12 18l2.4-1.6c-0.67-0.5-1.5-0.8-2.4-0.8s-1.73 0.3-2.4 0.8L12 18zM12 10c-1.8 0-3.46 0.6-4.8 1.6l1.2 1.6c1.03-0.75 2.29-1.2 3.6-1.2s2.57 0.45 3.6 1.2l1.2-1.6c-1.34-1-3-1.6-4.8-1.6zM12 6c-3.1 0-5.9 1.1-8.1 3l1.2 1.6c1.8-1.4 4.15-2.2 6.9-2.2s5.1 0.8 6.9 2.2l1.2-1.6c-2.2-1.9-5-3-8.1-3z" fill="white"/>
                          </g>
                      </svg>
                  </div>`;
                  iSize = [17, 24]; 
                  iAnchor = [8, 23];
              } else {
                  // Hotspot ONU 接入节点
                  const dotColor = theme.hotspot;
                  const glowHtml = theme.level === THEME_LEVELS.CRITICAL ? `<div class="${animClass}" style="position: absolute; top: 1px; left: 1px; width: 15px; height: 15px; background: ${dotColor}; border-radius: 50%;"></div>` : '';
                  
                  iconHtml = `<div style="position: relative; width: 17px; height: 24px;">
                      ${glowHtml}
                      <svg width="17" height="24" viewBox="0 0 24 32" style="position: absolute; top: 0; left: 0; filter: drop-shadow(0px 2px 3px rgba(0,0,0,0.4)); z-index: 2;">
                          <path d="M12 2C6.48 2 2 6.48 2 12c0 6 10 18 10 18s10-12 10-18c0-5.52-4.48-10-10-10z" fill="${dotColor}" stroke="white" stroke-width="2"/>
                          <g transform="translate(12, 13.5) scale(0.78) translate(-12, -12)">
                              <path d="M12 18l2.4-1.6c-0.67-0.5-1.5-0.8-2.4-0.8s-1.73 0.3-2.4 0.8L12 18zM12 10c-1.8 0-3.46 0.6-4.8 1.6l1.2 1.6c1.03-0.75 2.29-1.2 3.6-1.2s2.57 0.45 3.6 1.2l1.2-1.6c-1.34-1-3-1.6-4.8-1.6zM12 6c-3.1 0-5.9 1.1-8.1 3l1.2 1.6c1.8-1.4 4.15-2.2 6.9-2.2s5.1 0.8 6.9 2.2l1.2-1.6c-2.2-1.9-5-3-8.1-3z" fill="white"/>
                          </g>
                      </svg>
                  </div>`;
                  iSize = [17, 24]; 
                  iAnchor = [8, 23]; // 锚点精确对齐缩小后的针尖
              }

              // --- 3. 动态拼接物资卡片 (从标准化模型读取) ---
              const safeName = escapeHtml(m.name);
              const rawHost = escapeHtml(String(m.hostname || ''));
              const safeUrl = rawHost ? (rawHost.startsWith('http') ? rawHost : 'http://' + rawHost) : 'javascript:void(0);';
              const hostDisplay = rawHost.replace(/https?:\/\//, '') || this.$t('not_configured');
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
              let marker = markerInstances[m.id];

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
                  markerInstances[m.id] = marker;
              }

              // --- [拓扑连线：从标准化模型的 upstream 字段查找] ---
              if (m.upstream.dataId) {
                  const parent = monitorArray.find(x => x.id === m.upstream.dataId);

                  if (parent && parent.lat && parent.lng) {
                      const parentState = getStatus(parent);
                      const parentTheme = getTheme(parentState);
                      const isLineCritical = theme.level === THEME_LEVELS.CRITICAL || parentTheme.level === THEME_LEVELS.CRITICAL;
                      const flowTheme = getThemeByLevel(isLineCritical ? THEME_LEVELS.CRITICAL : THEME_LEVELS.NORMAL);

                      const physicalColor = '#2b2b2b';
                      const energyColor   = flowTheme.flowColor;
                      const latlngs = [[parent.lat, parent.lng], [m.lat, m.lng]];

                      const baseLine = window.L.polyline(latlngs, {
                          color: physicalColor, weight: 1, opacity: 0.85, dashArray: ''
                      }).addTo(this.map);
                      this.topologyLines.push(baseLine);
                      const flowLine = window.L.polyline(latlngs, {
                          color: energyColor, weight: 1, opacity: 1,
                          dashArray: '8, 8', className: 'xnet-data-flow'
                      }).addTo(this.map);
                      this.topologyLines.push(flowLine);
                  }
              }

              // 独立供电链路
              if (m.upstream.powerId) {
                  const powerParent = monitorArray.find(x => x.id === m.upstream.powerId);
                  if (powerParent && powerParent.lat && powerParent.lng) {
                      const pwLatlngs = [[powerParent.lat, powerParent.lng], [m.lat, m.lng]];
                      const pwFlowTheme = getThemeByLevel(theme.level === THEME_LEVELS.CRITICAL ? THEME_LEVELS.CRITICAL : THEME_LEVELS.NORMAL);
                      const pwEnergyColor = pwFlowTheme.flowColor;
                      
                      const pwBase = window.L.polyline(pwLatlngs, {
                          color: '#2b2b2b', weight: 1, opacity: 0.85, dashArray: ''
                      }).addTo(this.map);
                      this.topologyLines.push(pwBase);
                      const pwFlow = window.L.polyline(pwLatlngs, {
                          color: pwEnergyColor, weight: 1, opacity: 1,
                          dashArray: '8, 8', className: 'xnet-data-flow'
                      }).addTo(this.map);
                      this.topologyLines.push(pwFlow);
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

