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
import "leaflet.markercluster/dist/MarkerCluster.css";
import "leaflet.markercluster/dist/MarkerCluster.Default.css";
import "leaflet.markercluster";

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
      this.markersLayer = L.markerClusterGroup().addTo(this.map);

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
      if (!this.map || !this.markersLayer) {
        return;
      }
      this.markersLayer.clearLayers();
      markerInstances = {};

      if (this.topologyLines) {
        this.topologyLines.forEach((line) => line.remove());
      }
      this.topologyLines = [];

      let validCount = 0;
      this.monitors.forEach((m) => {
        const lat = parseFloat(m.latitude);
        const lng = parseFloat(m.longitude);
        if (isNaN(lat) || isNaN(lng)) {
          return;
        }

        validCount++;

        let currentStatus = m.status;
        if (
          this.$root &&
          this.$root.publicLastHeartbeatList &&
          this.$root.publicLastHeartbeatList[m.id]
        ) {
          currentStatus = this.$root.publicLastHeartbeatList[m.id].status;
        }

        const isUp = currentStatus === 1;
        const themeColor = isUp ? "#22c55e" : "#ef4444";
        const role = m.device_role || "standard";

        let iconHtml = "";
        let iconSize = [20, 20];
        let iconAnchor = [10, 10];

        if (role === "power_node") {
            iconHtml = `<div style="background-color: #ffc107; width: 24px; height: 24px; display: flex; align-items: center; justify-content: center; border-radius: 4px; border: 2px solid #333; color: #000; font-weight: bold; font-size: 14px;">⚡</div>`;
            iconSize = [24, 24];
            iconAnchor = [12, 12];
        } else if (role === "ring_switch") {
            iconHtml = `<div style="background-color: #6f42c1; width: 28px; height: 28px; border-radius: 50%; border: 2px solid #fff; box-shadow: 0 0 10px rgba(111, 66, 193, 0.8);"></div>`;
            iconSize = [28, 28];
            iconAnchor = [14, 14];
        } else {
            iconHtml = `
                <div class="beacon-dot" style="background-color: ${themeColor};"></div>
                ${
                  !isUp
                    ? `<div class="beacon-pulse" style="--beacon-color: ${themeColor};"></div>`
                    : ""
                }
            `;
        }

        const customIcon = window.L.divIcon({
          className: "xnet-map-marker-container war-room-beacon",
          html: iconHtml,
          iconSize: iconSize,
          iconAnchor: iconAnchor,
          popupAnchor: [0, -iconAnchor[1]],
        });

        // 智能解析设备的真实 IP 或 URL，过滤幻灵残留数据
        let displayIp = "N/A";
        if (m.type === "http" || m.type === "keyword") {
          displayIp =
            m.url && m.url !== "https://" && m.url !== "http://"
              ? m.url
              : m.hostname || "N/A";
        } else {
          displayIp = m.hostname || m.ip || "N/A";
        }

        const marker = window.L.marker([lat, lng], { icon: customIcon });

        marker.bindPopup(`
            <div style="min-width: 150px;">
                <b style="font-size: 14px;">${m.name || this.$t("Unknown")}</b><br>
                <hr style="margin: 5px 0;">
                IP/Host: ${displayIp}<br>
                MAC: ${m.macAddress || m.mac_address || "N/A"}<br>
                <b style="color: ${themeColor}">
                    ${
                      this.$t("Status")
                    }: ${m.physicalStatus || m.physical_status || (isUp ? this.$t("Up") : this.$t("Down"))}
                </b><br>
                <div style="margin-top: 8px;">
                   <a href="https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}" target="_blank" class="btn btn-sm btn-primary" style="color: white; text-decoration: none;">${this.$t("openInMaps")}</a>
                </div>
            </div>
        `);
        this.markersLayer.addLayer(marker);
        markerInstances[m.id] = marker;
      });

      // 绘制物理拓扑线 (Data & Power)
      const allMonitors = this.$root && this.$root.monitorList ? Object.values(this.$root.monitorList) : this.monitors;
      
      this.monitors.forEach((m) => {
        const lat = parseFloat(m.latitude);
        const lng = parseFloat(m.longitude);
        if (isNaN(lat) || isNaN(lng)) return;

        // 数据链路
        if (m.upstream_data_id) {
          const parent = allMonitors.find(p => p.id === m.upstream_data_id);
          if (parent) {
            const pLat = parseFloat(parent.latitude);
            const pLng = parseFloat(parent.longitude);
            if (!isNaN(pLat) && !isNaN(pLng)) {
              let color = "#198754";
              let dashArray = null;
              let weight = 2;
              
              if (m.status !== 1 && m.status !== "1") {
                color = "#dc3545";
                dashArray = "5, 10";
                weight = 3;
              } else if (m.data_cable_type) {
                if (m.data_cable_type.includes("光缆")) {
                  color = "#fd7e14";
                } else if (m.data_cable_type.includes("网线")) {
                  color = "#0d6efd";
                } else if (m.data_cable_type.includes("复合缆")) {
                  color = "#6f42c1";
                }
              }
              
              const line = window.L.polyline([[pLat, pLng], [lat, lng]], {
                color,
                dashArray,
                weight
              }).addTo(this.map);
              this.topologyLines.push(line);
            }
          }
        }

        // 独立供电链路
        if (m.upstream_power_id) {
          const powerParent = allMonitors.find(p => p.id === m.upstream_power_id);
          if (powerParent) {
            const pLat = parseFloat(powerParent.latitude);
            const pLng = parseFloat(powerParent.longitude);
            if (!isNaN(pLat) && !isNaN(pLng)) {
              const line = window.L.polyline([[pLat, pLng], [lat, lng]], {
                color: "#ffc107",
                dashArray: "10, 10",
                weight: 2
              }).addTo(this.map);
              this.topologyLines.push(line);
            }
          }
        }
      });

      if (validCount > 0 && firstLoad) {
        const bounds = this.markersLayer.getBounds();
        if (validCount === 1) {
          // 单点：怼到 OSM 最大安全层级（街道级视野）
          this.map.setView(bounds.getCenter(), 18);
        } else {
          // 多点：自动包裹所有节点，像素边距留白，放开最大缩放至街道级
          this.map.fitBounds(bounds, { padding: [50, 50], maxZoom: 18 });
        }
      } else if (firstLoad) {
        // 该页面无坐标节点，退化为全非洲宏观视角
        this.map.setView([2.0, 20.0], 3);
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

/* ── MarkerCluster 战术雷达视觉覆盖 ── */
/* 强制剥离默认的半透明廉价双层背景 */
.marker-cluster-small,
.marker-cluster-medium,
.marker-cluster-large {
  background-color: transparent !important;
}

/* 重塑核心聚合点的视觉风格：科技绿 + 荧光阴影 + 极客字体 */
.marker-cluster-small div,
.marker-cluster-medium div,
.marker-cluster-large div {
  background-color: #0f172a !important;
  color: #10b981 !important;
  border: 2px solid #10b981 !important;
  box-shadow: 0 0 12px rgba(16, 185, 129, 0.6) !important;
  border-radius: 50% !important;
  font-weight: bold !important;
  font-family: 'Courier New', Courier, monospace !important;
  display: flex;
  align-items: center;
  justify-content: center;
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

