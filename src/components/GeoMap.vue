<template>
  <div class="position-relative w-100">
    <div id="leaflet-map" class="w-100" :class="{ 'xnet-map-edit-mode': editMode }" style="height: 500px;"></div>
    
    <!-- Radar Navigation Panel -->
    <div class="geomap-panel shadow" style="border-radius: 8px; overflow: hidden; background: #2b2b36; border: 1px solid rgba(255,255,255,0.1);">
      <div :style="showList ? 'border-bottom: 1px solid rgba(255,255,255,0.1); padding: 12px 14px;' : 'padding: 12px 14px;'">
        <!-- 标题行：监控数量 + 告警过滤开关 -->
        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px;">
          <div class="geomap-panel-title" style="color: rgba(255, 255, 255, 0.85); font-size: 15px; font-weight: 600; margin: 0;">
            {{ $t('Monitors', visibleMonitorCount) }}
          </div>
          <!-- 告警过滤按钮 -->
          <button
            id="geomap-alert-filter-btn"
            :title="showOnlyAlerts ? $t('Show All Devices') : $t('Show Only Alerts')"
            @click="showOnlyAlerts = !showOnlyAlerts"
            style="display: flex; align-items: center; gap: 5px; padding: 4px 9px; border-radius: 20px; border: none; cursor: pointer; font-size: 11px; font-weight: 700; transition: all 0.2s ease; outline: none; margin-right: 6px;"
            :style="showOnlyAlerts
              ? 'background: rgba(220,53,69,0.9); color: white; box-shadow: 0 0 8px rgba(220,53,69,0.6);'
              : 'background: rgba(255,255,255,0.1); color: rgba(255,255,255,0.6);'"
          >
            <span style="font-size: 9px;">●</span>
            <span v-if="showOnlyAlerts">{{ $t('alertCount', alertCount) }}</span>
            <span v-else>{{ alertCount > 0 ? $t('alertCount', alertCount) : $t('Alerts') }}</span>
          </button>

          <!-- 拖拽编辑按钮 (自定义 Move 图标；viewer 只读角色隐藏) -->
          <button
            v-if="$root?.canWrite !== false"
            id="geomap-drag-edit-btn"
            :title="editMode ? $t('Exit Drag Mode') : $t('Enter Drag Mode')"
            @click="toggleEditMode"
            class="geomap-control-btn"
            style="display: flex; align-items: center; justify-content: center; width: 34px; height: 34px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.25); cursor: pointer; transition: all 0.25s cubic-bezier(0.4, 0, 0.2, 1); outline: none; background: rgba(30, 30, 45, 0.85); color: white;"
            :style="editMode
              ? 'background: #009ef7; border-color: #009ef7; box-shadow: 0 0 15px rgba(0,158,247,0.6); transform: scale(1.08);'
              : 'box-shadow: 0 2px 8px rgba(0,0,0,0.5);'"
          >
            <svg v-if="!editMode" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="5 9 2 12 5 15"></polyline>
                <polyline points="9 5 12 2 15 5"></polyline>
                <polyline points="15 19 12 22 9 19"></polyline>
                <polyline points="19 9 22 12 19 15"></polyline>
                <line x1="2" y1="12" x2="22" y2="12"></line>
                <line x1="12" y1="2" x2="12" y2="22"></line>
            </svg>
            <font-awesome-icon v-else icon="check" style="font-size: 16px;" />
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
import { TopologyLineSystem } from "./map/TopologyLineSystem.js";
import { CanvasRenderer } from "./map/renderers/CanvasRenderer.js";

// ─── [Phase 1 Stabilization] 增量渲染旁路模块 ──────────────────────────────
// 当 FeatureFlags.ENABLE_INCREMENTAL_MAP_RENDER = false 时，以下模块不参与任何逻辑
import { FeatureFlags } from "../realtime-state/FeatureFlags.js";
import { MarkerRegistry } from "../realtime-state/MarkerRegistry.js";
import { DebugMetrics } from "../realtime-state/DebugMetrics.js";
import { XNET_EVENTS } from "../realtime-state/RealtimeStateAdapter.js";
import { IncrementalConsistencyValidator } from "../realtime-state/IncrementalConsistencyValidator.js";
// ───────────────────────────────────────────────────────────────────────────

export default {
  props: ["monitors"],
  data() {
    return {
      watchId: null,
      searchQuery: "",
      mobileListOpen: false,
      showOnlyAlerts: false,
      editMode: false,
    };
  },
  computed: {
    alertCount() {
      return (this.monitors || []).filter(m => m.lat && m.lng && m.status !== 1).length;
    },
    visibleMonitorCount() {
      return this.showOnlyAlerts ? this.alertCount : (this.monitors || []).length;
    },
    filteredMonitors() {
      const q = this.searchQuery.toLowerCase();
      const monList = this.monitors || [];
      return monList
        .filter((m) => {
          if (!m.lat || !m.lng) return false;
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
          _theme: getTheme(getStatus(m)),
        }))
        .sort((a, b) => {
          const rank = (s) => (s === 0 ? 0 : s === 2 ? 1 : s === 1 ? 2 : 3);
          const diff = rank(a.status) - rank(b.status);
          if (diff !== 0) return diff;
          return String(a.name || "").localeCompare(String(b.name || ""));
        });
    },
    showList() {
      return this.searchQuery && this.searchQuery.trim().length > 0;
    },
  },
  watch: {
    monitors: {
      deep: false,
      handler(newList) {
        const fingerprint = (newList || [])
          .map((m) => [
            m.id,
            m.status,
            m.lat,
            m.lng,
            m.role || "",
            m.upstream?.dataId || "",
            m.upstream?.powerId || "",
            m.links?.data || "",
            m.links?.power || "",
            m.isMikrotikRoot ? 1 : 0,
            m.mikrotikWinbox || "",
            m.mikrotikWebfig || "",
            m.lastSeen || "",
          ].join(":"))
          .join("|");
        if (fingerprint === this._lastMonitorFingerprint) {
          return;
        }
        this._lastMonitorFingerprint = fingerprint;
        // ─── [Phase 1 旁路] 指纹变动时记录全量刷新次数
        DebugMetrics.recordFullRefresh();
        // ───────────────────────────────────────────────
        if (this._renderTimer) clearTimeout(this._renderTimer);
        this._renderTimer = setTimeout(() => {
          this.updateMarkers(false);
        }, 300);
      },
    },
    showOnlyAlerts() {
      this.updateMarkers(false);
    },
    editMode() {
      this.updateMarkers(false);
    },
  },
  created() {
    this.markers = [];
    this.myLocationMarker = null;
    this.markersLayer = null;
    this.markerRenderer = null;
    this.lineSystem = null;
    this._hasFitBounds = false;
    this._lastMonitorFingerprint = null;
    // xnet:coords-updated — REST 路径（patchCoords / MapPopup 保存按钮）
    this._boundOnCoordsUpdated = (e) => this._onCoordsUpdated(e.detail);
    // xnet:position-delta — WebSocket Delta 路径（多客户端广播同步）
    this._boundOnPositionDelta = (e) => this._onCoordsUpdated(e.detail);
    // xnet:path-updated — REST 路径 (patchLinePath)
    this._boundOnPathUpdated = (e) => this._onPathUpdated(e.detail);

    // ─── [Phase 1] 增量渲染事件处理器（绑定到实例，确保 removeEventListener 可精准移除）
    this._boundOnStatusChanged   = (e) => this._onIncrementalStatusChanged(e.detail);
    this._boundOnPositionChanged = (e) => this._onIncrementalPositionChanged(e.detail);
    this._boundOnCableUpdated    = (e) => this._onIncrementalCableUpdated(e.detail);
    // ────────────────────────────────────────────────────────────────────────
  },
  mounted() {
    this.$nextTick(() => {
      this.initMap();
    });
    document.addEventListener("visibilitychange", this.handleVisibilityChange);
    // 监听两条更新路径：REST保存 + WebSocket Delta广播
    window.addEventListener("xnet:coords-updated", this._boundOnCoordsUpdated);
    window.addEventListener("xnet:position-delta", this._boundOnPositionDelta);
    window.addEventListener("xnet:path-updated", this._boundOnPathUpdated);

    // ─── [Phase 1] 增量渲染事件监听（仅当 Flag 开启时生效，否则这些事件不会改变渲染行为）
    window.addEventListener(XNET_EVENTS.STATUS_CHANGED,   this._boundOnStatusChanged);
    window.addEventListener(XNET_EVENTS.POSITION_CHANGED, this._boundOnPositionChanged);
    window.addEventListener(XNET_EVENTS.CABLE_UPDATED,    this._boundOnCableUpdated);
    // ────────────────────────────────────────────────────────────────────────

    // ─── [Phase 3] 启动增量一致性校验器
    IncrementalConsistencyValidator.start(
      () => this.$root.monitorList,
      () => this.markerRenderer
    );
  },
  beforeUnmount() {
    window.removeEventListener("xnet:coords-updated", this._boundOnCoordsUpdated);
    window.removeEventListener("xnet:position-delta", this._boundOnPositionDelta);
    window.removeEventListener("xnet:path-updated", this._boundOnPathUpdated);
    // ─── [Phase 1] 清理增量渲染监听器（防止 listener 泄漏）
    window.removeEventListener(XNET_EVENTS.STATUS_CHANGED,   this._boundOnStatusChanged);
    window.removeEventListener(XNET_EVENTS.POSITION_CHANGED, this._boundOnPositionChanged);
    window.removeEventListener(XNET_EVENTS.CABLE_UPDATED,    this._boundOnCableUpdated);
    IncrementalConsistencyValidator.stop();
    // ────────────────────────────────────────────────────────────────────────
    document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    if (this.markerRenderer) this.markerRenderer.destroy();
    if (this.lineSystem) this.lineSystem.destroy();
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
      if (isNaN(safeLat) || isNaN(safeLng) || (safeLat === 0 && safeLng === 0)) return;
      if (!this.map) return;

      this.map.once("moveend", () => {
        if (this.markerRenderer) this.markerRenderer.openPopup(monitorId);
      });

      this.map.flyTo([safeLat, safeLng], 18, { animate: true, duration: 1.2 });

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

      const googleHybrid = L.tileLayer("https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}", { 
          attribution: "&copy; Google",
          maxZoom: 20 
      });
      
      const googleSatellite = L.tileLayer("https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}", { 
          attribution: "&copy; Google",
          maxZoom: 20 
      });

      let savedCenter = [2.0, 20.0];
      let savedZoom = 3;
      try {
        const saved = JSON.parse(localStorage.getItem('xnet_map_state'));
        if (saved && Array.isArray(saved.center) && typeof saved.zoom === 'number') {
          savedCenter = saved.center;
          savedZoom = saved.zoom;
        }
      } catch (_) {}

      this.map = L.map("leaflet-map", { 
          center: savedCenter, 
          zoom: savedZoom, 
          layers: [googleSatellite],
          zoomControl: false
      });

      L.control.zoom({ position: 'bottomright' }).addTo(this.map);

      // Initialize zoom classes on map container and update on zoom change
      this._updateMapZoomClass();
      this.map.on('zoomend', () => this._updateMapZoomClass());

      this._saveMapState = () => {
        try {
          const c = this.map.getCenter();
          localStorage.setItem('xnet_map_state', JSON.stringify({ center: [c.lat, c.lng], zoom: this.map.getZoom() }));
        } catch (_) {}
      };
      this.map.on('moveend', this._saveMapState);

      const lightMap = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
          maxNativeZoom: 19,
          maxZoom: 20
      });

      const baseMaps = { 
          "Google Earth": googleHybrid,
          [this.$t('map_layer_satellite')]: googleSatellite,
          "Light Map": lightMap
      };
      
      L.control.layers(baseMaps, null, { position: "bottomleft" }).addTo(this.map);

      // [Performance Fix] Use CanvasRenderer by default for high-concurrency
      this.markerRenderer = new CanvasRenderer(this.map, this);
      this.lineSystem = new TopologyLineSystem(this.map, this);

      this.updateMarkers(true);
      this.startTracking();
    },
    startTracking() {
      if ("geolocation" in navigator) {
        this.watchId = navigator.geolocation.watchPosition(
          (position) => {
            if (!this.map) return;
            const pos = [position.coords.latitude, position.coords.longitude];
            if (!this.myLocationMarker) {
              const blueIcon = window.L.divIcon({
                className: "xnet-map-marker-container",
                html: '<div class="pulse-blue" style="width:100%; height:100%;"></div>',
                iconSize: [10, 10],
                iconAnchor: [5, 5],
              });
              this.myLocationMarker = window.L.marker(pos, { icon: blueIcon }).addTo(this.map);
              this.myLocationMarker.bindPopup(`<b>${this.$t('map_my_location')}</b>`);
            } else {
              this.myLocationMarker.setLatLng(pos);
            }
          },
          (err) => console.warn("Geolocation warning:", err),
          { enableHighAccuracy: true }
        );
      }
    },
    toggleEditMode() {
      this.editMode = !this.editMode;
      if (this.editMode) {
          this.$root.toastInfo?.(this.$t('map_edit_mode_on'));
      } else {
          this.$root.toastSuccess?.(this.$t('map_edit_mode_off'));
      }
    },
    updateMarkers(firstLoad = false) {
      if (!this.map || document.hidden || !this.markerRenderer) return;
      
      const monitorArray = Array.isArray(this.monitors) ? this.monitors : Object.values(this.monitors || {});
 
      // ─── [Phase 1 旁路] 全量刷新时重置 MarkerRegistry（使其与地图实际状态同步）
      if (!firstLoad) MarkerRegistry.reset();
      // ─────────────────────────────────────────────────────────────
      
      const onMarkerSaved = (monitorId, lat, lng) => {
          if (this.$root.updateMonitorCoordsLocally) {
              this.$root.updateMonitorCoordsLocally(monitorId, lat, lng);
          }
      };
 
      const myLocationMarkerGetter = () => this.myLocationMarker;
 
      if (!Array.isArray(monitorArray)) {
          console.debug('[GeoMap] updateMarkers: monitors is not an array, skipping.');
          return;
      }
 
      const t0 = performance.now();
      this.markerRenderer.render(monitorArray, this.showOnlyAlerts, myLocationMarkerGetter, onMarkerSaved, this.editMode);
      DebugMetrics.recordRenderTime(performance.now() - t0);
      
      this.markers = this.markerRenderer.getAllMarkerInstances();
      DebugMetrics.setMarkerCount(this.markers.length);
 
      if (this.lineSystem) {
          this.lineSystem.renderAllLines(monitorArray, this.editMode);
      }
 
      if (firstLoad || (!this._hasFitBounds && this.markers.length > 0)) {
          this.$nextTick(() => {
              if (this.markers && this.markers.length > 0) {
                  const bounds = window.L.latLngBounds(this.markers.map(m => [m.lat, m.lng]));
                  this.map.fitBounds(bounds, { padding: [40, 40], maxZoom: 18 });
                  this._hasFitBounds = true;
              } else if (firstLoad) {
                  this.map.setView([2.0, 20.0], 3);
              }
          });
      }
    },
    _onCoordsUpdated({ monitorId, lat, lng }) {
        // [FIX-Root-Cause] 不再调用 updateMonitorCoordsLocally
        // 原来：_onCoordsUpdated → updateMonitorCoordsLocally → socket.emit("updateMonitorPosition")
        // 问题：socket 保存要求 checkLogin，在状态页（未登录）时返回 Permission denied
        //       → 触发回滚 → monitorList 里的坐标被重置为旧值 → 下次渲染显示旧位置
        //
        // 正确做法：
        // - REST 路径（patchCoords）已独立写入数据库，无需再 emit socket
        // - 这里只需更新前端 monitorList 状态并触发重渲染即可
        const idStr = String(monitorId);
        if (this.$root.monitorList && this.$root.monitorList[idStr]) {
            // 直接更新 monitorList 中的坐标（单向数据流：DB→前端状态→渲染）
            this.$root.monitorList[idStr].lat = lat;
            this.$root.monitorList[idStr].lng = lng;
            this.$root.monitorList[idStr].latitude = lat;
            this.$root.monitorList[idStr].longitude = lng;
        }
        // 触发地图重渲染（不重新 fitBounds，仅更新 marker 位置与拓扑连线）
        this.updateMarkers(false);
    },
    _onPathUpdated({ monitorId, cablePath }) {
        const idStr = String(monitorId);
        if (this.$root.monitorList && this.$root.monitorList[idStr]) {
            this.$root.monitorList[idStr].cablePath = cablePath;
        }
        this.updateMarkers(false);
    },

    // ═══════════════════════════════════════════════════════════════════════
    // [Phase 1] 增量渲染方法（双轨运行）
    // 以下所有方法均在 ENABLE_INCREMENTAL_MAP_RENDER = false 时直接 return，
    // 确保旧 watch(monitors) → updateMarkers() 全量路径不受任何干扰。
    // ═══════════════════════════════════════════════════════════════════════

    /**
     * 单设备状态变化时的增量渲染处理器。
     * [Phase 3] 直接调用 CanvasRenderer.updateSingleMarkerStatus():
     *   - 仅修改这一个 marker 的颜色元数据
     *   - 触发 RAF 重绘，不清图层，不重建索引
     *   - 如果设备不在 Canvas 中(返回 false)，降级全量
     */
    _onIncrementalStatusChanged({ deviceId, status }) {
        if (!FeatureFlags.ENABLE_INCREMENTAL_MAP_RENDER) return;
        if (!this.markerRenderer || !deviceId) return;
        try {
            const t0  = performance.now();
            const ok  = this.markerRenderer.updateSingleMarkerStatus(String(deviceId), status);
            if (ok) {
                MarkerRegistry.register(deviceId, { lastStatus: status });
                DebugMetrics.recordIncrementalUpdate();
                DebugMetrics.recordRenderTime(performance.now() - t0);
            } else {
                // 设备不在 Canvas 中（可能尚未加载完成），降级全量
                this._fallbackFullRefresh("status:device-not-in-canvas");
            }
        } catch (e) {
            console.warn("[GeoMap] 增量状态更新异常，降级全量刷新:", e);
            this._fallbackFullRefresh("status:exception");
        }
    },

    /**
     * 单设备坐标变化时的增量渲染处理器。
     * [Phase 3] 直接调用 CanvasRenderer.updateSingleMarkerPosition():
     *   - 就地修改 marker 的 lat/lng
     *   - 刷新空间索引（保持点击搜索精准）
     *   - 触发 RAF 重绘
     *   - 同步更新相关线缆（如果有 lineSystem）
     */
    _onIncrementalPositionChanged({ deviceId, lat, lng }) {
        if (!FeatureFlags.ENABLE_INCREMENTAL_MAP_RENDER) return;
        if (!this.markerRenderer || !deviceId) return;
        try {
            const t0 = performance.now();
            const ok = this.markerRenderer.updateSingleMarkerPosition(String(deviceId), lat, lng);
            if (ok) {
                MarkerRegistry.register(deviceId, { lastLat: lat, lastLng: lng });
                DebugMetrics.recordIncrementalUpdate();

                // 同步更新该设备相关线缆（设备移动后线缆端点也要跟着移动）
                if (this.lineSystem) {
                    const deviceData = this.$root.monitorList?.[String(deviceId)];
                    if (deviceData) {
                        // 传入 idMap 以支持上游/下游线缆同步更新
                        const idMap = this._buildIdMap();
                        // 先将最新坐标临时写入 deviceData（仅用于线缆计算）
                        const merged = { ...deviceData, lat, lng };
                        this.lineSystem.updateSingleDeviceLines(String(deviceId), merged, idMap, this.editMode);
                    }
                }

                DebugMetrics.recordRenderTime(performance.now() - t0);
            } else {
                this._fallbackFullRefresh("position:device-not-in-canvas");
            }
        } catch (e) {
            console.warn("[GeoMap] 增量坐标更新异常，降级全量刷新:", e);
            this._fallbackFullRefresh("position:exception");
        }
    },

    /**
     * 单设备线缆路径变化时的增量渲染处理器。
     * [Phase 3] 直接调用 TopologyLineSystem.updateSingleDeviceLines():
     *   - 建立 idMap 供精准端点查找
     *   - 仅重绘该设备相关线缆，不影响其他线缆
     *   - updateLine() 内部已有脚检查，无变化时不重绘
     */
    _onIncrementalCableUpdated({ deviceId, cablePath }) {
        if (!FeatureFlags.ENABLE_INCREMENTAL_MAP_RENDER) return;
        if (!this.lineSystem || !deviceId) return;
        try {
            const t0 = performance.now();
            const deviceData = this.$root.monitorList?.[String(deviceId)];
            if (!deviceData) {
                this._fallbackFullRefresh("cable:no-device");
                return;
            }
            // 建立全量 idMap，供 updateSingleDeviceLines 查找上下游节点
            const idMap  = this._buildIdMap();
            const merged = { ...deviceData, cablePath }; // 将最新路径合并进节点数据
            const count  = this.lineSystem.updateSingleDeviceLines(String(deviceId), merged, idMap, this.editMode);
            MarkerRegistry.register(deviceId, { cablePath });
            DebugMetrics.recordIncrementalUpdate();
            DebugMetrics.recordRenderTime(performance.now() - t0);
            if (FeatureFlags.ENABLE_DEBUG_METRICS) {
                console.debug(`[GeoMap][Incr] cable updated: device=${deviceId}, lines=${count}`);
            }
        } catch (e) {
            console.warn("[GeoMap] 增量线缆更新异常，降级全量刷新:", e);
            this._fallbackFullRefresh("cable:exception");
        }
    },

    /**
     * 建立 id → monitorData 的 Map（供线缆系统查找两端节点）。
     * 使用 monitorList（Vue 状态）作为数据源，不加载任何额外模块。
     * @returns {Map<string|number, object>}
     */
    _buildIdMap() {
        const map = new Map();
        const ml  = this.$root.monitorList || {};
        for (const [id, m] of Object.entries(ml)) {
            map.set(String(id), m);
            map.set(Number(id), m); // 兼容数字 key 查找
        }
        return map;
    },

    /**
     * Fallback：降级到旧版全量刷新。
     * 任何增量更新失败时自动调用，保证地图状态始终正确。
     * @param {string} reason - 降级原因（用于 Debug）
     */
    _fallbackFullRefresh(reason) {
        const t0 = performance.now();
        if (FeatureFlags.ENABLE_DEBUG_METRICS) {
            console.info(`[GeoMap] Fallback 全量刷新 (原因: ${reason})`);
        }
        DebugMetrics.recordFullRefresh();
        MarkerRegistry.reset(); // 清空注册表，下次全量重建
        this.updateMarkers(false); // ← 旧逻辑，100% 不变
        // 记录本次 Fallback 的原因与恢复耗时（供 fallbackReport() 查询）
        DebugMetrics.recordFallback(reason, performance.now() - t0);
    },
    _updateMapZoomClass() {
        if (!this.map) return;
        const zoom = this.map.getZoom();
        const container = this.map.getContainer();
        // Remove old zoom classes
        for (let i = 0; i <= 20; i++) {
            container.classList.remove(`xnet-zoom-${i}`);
        }
        container.classList.add(`xnet-zoom-${zoom}`);
        
        container.classList.toggle('xnet-zoom-low', zoom < 14);
        container.classList.toggle('xnet-zoom-mid', zoom >= 14 && zoom < 16);
        container.classList.toggle('xnet-zoom-high', zoom >= 16);
    },
  },
};</script>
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

/* 正常链路：流动动效 + 投影增强 */
.xnet-data-flow {
  stroke-dasharray: 8 10;
  animation: xnet-flow-animation 1s linear infinite;
  filter: drop-shadow(0 1px 2px rgba(0,0,0,0.8));
}
@keyframes xnet-flow-animation {
  from { stroke-dashoffset: 18; }
  to   { stroke-dashoffset: 0; }
}

/* ─── 1. TX Ripples (DivIcon Centered) ─── */
.xnet-tx-ripple-container {
  background: transparent !important;
  border: none !important;
  margin: 0 !important;
  padding: 0 !important;
  z-index: 150 !important;
}

.xnet-tx-ripples {
  position: absolute;
  width: 0;
  height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.xnet-tx-ripple {
  position: absolute;
  border: 1.5px solid rgba(59, 130, 246, 0.7); /* Premium cyan-blue */
  border-radius: 50%;
  width: 180px; /* Diameter */
  height: 180px;
  opacity: 0;
  transform: scale(0);
  pointer-events: none;
  box-shadow: inset 0 0 10px rgba(59, 130, 246, 0.2), 0 0 10px rgba(59, 130, 246, 0.2);
}

.xnet-tx-ripple-0 {
  animation: xnet-ripple-expand-new 3.2s cubic-bezier(0.1, 0.45, 0.35, 1) infinite;
  animation-delay: 0s;
}
.xnet-tx-ripple-1 {
  animation: xnet-ripple-expand-new 3.2s cubic-bezier(0.1, 0.45, 0.35, 1) infinite;
  animation-delay: 0.9s;
}
.xnet-tx-ripple-2 {
  animation: xnet-ripple-expand-new 3.2s cubic-bezier(0.1, 0.45, 0.35, 1) infinite;
  animation-delay: 1.8s;
}

@keyframes xnet-ripple-expand-new {
  0% {
    transform: scale(0.04);
    opacity: 0.95;
    border-width: 2px;
  }
  50% {
    opacity: 0.4;
    border-width: 1.2px;
  }
  100% {
    transform: scale(1);
    opacity: 0;
    border-width: 0.6px;
  }
}

/* Offline ripples */
.xnet-tx-ripples-broken .xnet-tx-ripple {
  border-color: rgba(239, 68, 68, 0.5) !important;
  box-shadow: inset 0 0 6px rgba(239, 68, 68, 0.15), 0 0 6px rgba(239, 68, 68, 0.15) !important;
  animation: none !important;
  transform: scale(0.2) !important;
  opacity: 0.4 !important;
}

/* ─── 2. Sector Beams (Cyan overlay) ─── */
.xnet-sector-beam-container {
  background: transparent !important;
  border: none !important;
  margin: 0 !important;
  padding: 0 !important;
  z-index: 120 !important;
}

.xnet-sector-beam-wrapper {
  pointer-events: none;
  transition: opacity 0.3s ease;
}

/* ─── 3. Wireless Flow Line (Dash flow) ─── */
.xnet-wireless-flow {
  stroke-dasharray: 6 8;
  animation: xnet-wireless-flow-anim 1.5s linear infinite;
  filter: drop-shadow(0 1px 2px rgba(0,0,0,0.6));
}

@keyframes xnet-wireless-flow-anim {
  from { stroke-dashoffset: 28; }
  to   { stroke-dashoffset: 0; }
}

/* ─── 4. Zoom-dependent overrides ─── */
.xnet-zoom-low .xnet-tx-ripples {
  display: none !important;
}
.xnet-zoom-low .xnet-sector-beam-wrapper {
  display: none !important;
}
.xnet-zoom-mid .xnet-tx-ripple {
  width: 110px;
  height: 110px;
  opacity: 0.5 !important;
}
.xnet-zoom-mid .xnet-sector-beam-wrapper {
  opacity: 0.5 !important;
}
/* 断路链路：静止红色虚线，无动画 */
.xnet-link-broken {
  stroke-dasharray: 6 8;
  animation: none !important;
  opacity: 0.85;
}

/* Popup 结构修正（Leaflet 全局样式，必须在非 scoped 块中声明）*/
.xnet-custom-popup .leaflet-popup-content-wrapper { padding: 0; overflow: hidden; border-radius: 6px; }
.xnet-custom-popup .leaflet-popup-content { margin: 0; width: 100% !important; }
@media (max-width: 768px) {
  .xnet-custom-popup { width: min(340px, calc(100vw - 28px)) !important; max-width: calc(100vw - 28px) !important; margin-left: 0 !important; }
  .xnet-custom-popup .leaflet-popup-content { min-width: 0 !important; max-width: 100% !important; }
  .leaflet-touch .leaflet-control-zoom a,
  .leaflet-control-zoom a {
    width: 44px !important;
    height: 44px !important;
    line-height: 44px !important;
    font-size: 20px !important;
  }
}

/* 告警 Marker 脉冲动效 */
@keyframes xnet-pulse-red {
    0%   { box-shadow: 0 0 0 0 rgba(220, 53, 69, 0.8); }
    70%  { box-shadow: 0 0 0 15px rgba(220, 53, 69, 0); }
    100% { box-shadow: 0 0 0 0 rgba(220, 53, 69, 0); }
}
@keyframes xnet-pulse-yellow {
    0%   { box-shadow: 0 0 0 0 rgba(255, 193, 7, 0.8); }
    70%  { box-shadow: 0 0 0 15px rgba(255, 193, 7, 0); }
    100% { box-shadow: 0 0 0 0 rgba(255, 193, 7, 0); }
}
.xnet-anim-down    { animation: xnet-pulse-red    1.2s infinite !important; }
.xnet-anim-warning { animation: xnet-pulse-yellow 1.2s infinite !important; }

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

#leaflet-map.xnet-map-edit-mode {
  outline: 2px solid #009ef7;
  outline-offset: -2px;
  touch-action: none;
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

  #geomap-alert-filter-btn {
    min-height: 44px !important;
    padding: 0 12px !important;
    font-size: 12px !important;
  }

  #geomap-drag-edit-btn {
    width: 44px !important;
    height: 44px !important;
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
