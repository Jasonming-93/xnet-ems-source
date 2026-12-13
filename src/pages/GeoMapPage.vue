<template>
    <div class="xnet-topology-page" :class="{ 'is-embedded': embedded }">
        <!-- 顶部标题栏 (嵌入模式下隐藏) -->
        <div v-if="!embedded" class="topo-header">
            <div class="topo-header-left">
                <span class="topo-logo">Xㆍ</span>
                <span class="topo-title">{{ $t('networkTopology') || 'Network Topology' }}</span>
            </div>
            <div class="topo-header-right">
                <span class="topo-device-count">
                    {{ $t('Monitors', allDevices.length) }}
                </span>
                <router-link to="/dashboard" class="topo-back-btn">
                    ← {{ $t('Back to Dashboard') || 'Dashboard' }}
                </router-link>
            </div>
        </div>

        <!-- 地图容器 -->
        <div class="topo-map-container" :style="containerStyle">
            <GeoMap v-if="allDevices.length > 0 || mapReady" :monitors="allDevices" />
            <div v-else class="topo-loading">
                <div class="spinner-border text-light" role="status"></div>
                <div class="mt-3 text-light">{{ $t('Loading') }}...</div>
            </div>
        </div>
        <!-- 子路由渲染（如设备详情、编辑面板等） -->
        <router-view />
    </div>
</template>

<script>
import GeoMap from "../components/GeoMap.vue";
import { toStandardDevice } from "../adapters/deviceMapper.js";
import { resolveCoords, resolveLinePath } from "../engine/coordService.js";

export default {
    name: "GeoMapPage",

    components: {
        GeoMap,
    },

    props: {
        embedded: {
            type: Boolean,
            default: false,
        },
        calculatedHeight: {
            type: Number,
            default: 0,
        },
    },

    data() {
        return {
            mapReady: false,
            allDevices: [],
            _throttleTimer: null,
        };
    },

    computed: {
        containerStyle() {
            if (this.embedded && this.calculatedHeight) {
                return { height: `${this.calculatedHeight}px` };
            }
            return {};
        },
        // 使用 monitorList（已登录管理员视图）
        rawMonitors() {
            return this.$root.monitorList || {};
        },
    },

    watch: {
        // 监听数据变化，节流重建设备列表
        rawMonitors: {
            deep: false, // 只监听引用变化，避免深度监听所有子属性
            handler() {
                this._scheduleRebuild();
            },
        },
        "$root.lastHeartbeatList": {
            deep: false,
            handler() {
                this._scheduleRebuild();
            },
        },
    },

    mounted() {
        this._scheduleRebuild();
        // 给地图一点时间初始化，然后标记为 ready 即使设备列表为空
        setTimeout(() => {
            this.mapReady = true;
        }, 800);
    },

    beforeUnmount() {
        if (this._throttleTimer) {
            clearTimeout(this._throttleTimer);
        }
    },

    methods: {
        /**
         * 节流重建标准化设备列表（300ms 防抖）
         */
        _scheduleRebuild() {
            if (this._throttleTimer) {
                clearTimeout(this._throttleTimer);
            }
            this._throttleTimer = setTimeout(() => {
                this._rebuildDeviceList();
            }, 300);
        },

        _rebuildDeviceList() {
            try {
                const monitorList = this.$root.monitorList || {};
                const lastHeartbeatList = this.$root.lastHeartbeatList || {};
                const uptimeList = this.$root.uptimeList || {};

                const devices = [];

                for (const id in monitorList) {
                    const m = monitorList[id];

                    // 跳过 group 类型（逻辑分组，非物理设备）
                    // 坐标无效由 resolveCoords 返回 null，toStandardDevice 过滤
                    if (m.type === "group") continue;

                    let currentStatus = m.status ?? 0;
                    let lastSeen = null;

                    const hb = lastHeartbeatList[id];
                    if (hb) {
                        currentStatus = hb.status;
                        lastSeen = hb.time || null;
                    }

                    const uptimeKey = `${id}_24`;
                    const uptime = uptimeList[uptimeKey] != null ? Number(uptimeList[uptimeKey]) : null;

                    // 坐标决策唯一入口：View 层不作任何 fallback 判断
                    const resolved = resolveCoords(id, m.latitude, m.longitude);
                    const resolvedPath = resolveLinePath(id, m.cablePath);

                    const device = toStandardDevice(m, currentStatus, lastSeen, uptime, resolved, resolvedPath);
                    if (device) {
                        devices.push(device);
                    }
                }

                this.allDevices = devices;
            } catch (e) {
                console.error("[GeoMapPage] Failed to build device list:", e);
            }
        },

    },
};
</script>

<style scoped>
.xnet-topology-page {
    position: fixed;
    inset: 0;
    display: flex;
    flex-direction: column;
    background: #1e1e2d;
    z-index: 9999;
}

.xnet-topology-page.is-embedded {
    position: relative;
    inset: auto;
    width: 100%;
    height: 100%;
    z-index: 1;
    border-radius: 12px;
    overflow: hidden;
    box-shadow: 0 10px 30px rgba(0,0,0,0.2);
}

/* ─── 顶部标题栏 ─── */
.topo-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 20px;
    height: 52px;
    background: #15151e;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    flex-shrink: 0;
    z-index: 10001;
}

.topo-header-left {
    display: flex;
    align-items: center;
    gap: 8px;
}

.topo-logo {
    font-size: 20px;
    font-weight: 900;
    color: #009ef7;
    letter-spacing: -1px;
}

.topo-title {
    font-size: 15px;
    font-weight: 600;
    color: rgba(255, 255, 255, 0.85);
    letter-spacing: 0.5px;
}

.topo-header-right {
    display: flex;
    align-items: center;
    gap: 16px;
}

.topo-device-count {
    font-size: 12px;
    color: rgba(255, 255, 255, 0.4);
    font-variant-numeric: tabular-nums;
}

.topo-back-btn {
    font-size: 13px;
    color: #009ef7;
    text-decoration: none;
    padding: 5px 12px;
    border: 1px solid rgba(0, 158, 247, 0.3);
    border-radius: 6px;
    transition: all 0.2s;
}

.topo-back-btn:hover {
    background: rgba(0, 158, 247, 0.1);
    border-color: rgba(0, 158, 247, 0.6);
    color: #009ef7;
}

/* ─── 地图容器：占满剩余空间 ─── */
.topo-map-container {
    flex: 1;
    position: relative;
    overflow: hidden;
}

/* 覆盖 GeoMap 内部的 height 计算，让它填满 flex 容器 */
.topo-map-container :deep(#leaflet-map) {
    height: 100% !important;
    min-height: unset !important;
}

.topo-map-container :deep(.position-relative) {
    height: 100%;
}

/* ─── Loading 状态 ─── */
.topo-loading {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    background: #1e1e2d;
}

/* ─── 移动端适配 ─── */
@media (max-width: 768px) {
    .topo-header {
        padding: 0 12px;
        min-height: 54px;
        height: auto;
    }

    .topo-title {
        font-size: 14px;
    }

    .topo-device-count {
        display: none;
    }

    .topo-back-btn {
        font-size: 13px;
        min-height: 44px;
        padding: 0 12px;
        display: inline-flex;
        align-items: center;
    }
}
</style>
