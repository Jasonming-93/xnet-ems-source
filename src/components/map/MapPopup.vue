<template>
    <div class="xnet-map-popup">
        <!-- Header -->
        <div class="popup-header">
            <div style="display: flex; align-items: center; gap: 8px; padding-right: 18px; width: 100%; box-sizing: border-box;">
                <span class="monitor-name" style="font-size: 13px; font-weight: bold; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 55%; line-height: 1;">
                    {{ monitor.name }}
                </span>
                <span class="monitor-meta" style="font-size: 12px; color: #a1a5b7; display: flex; align-items: center; gap: 4px; white-space: nowrap; flex-shrink: 0; line-height: 1;">
                    <span class="status-badge" :style="{ background: theme.badgeColor }"></span>
                    <span>{{ roleName }}</span>
                </span>
            </div>
        </div>

        <!-- Body -->
        <div class="popup-body">
            <table class="info-table">
                <tbody>
                    <!-- PPPoE Username -->
                    <tr v-if="(monitor.role === 'pppoe_onu' || monitor.role === 'pppoe_customer') && monitor.pppoeUser">
                        <td class="td-label">{{ $t('pppoe_username') }}</td>
                        <td class="td-value font-monospace fw-bold">{{ monitor.pppoeUser }}</td>
                    </tr>
                    
                    <!-- Admin Dashboard -->
                    <tr v-if="monitor.role !== 'power_node'">
                        <td class="td-label">{{ $t('admin_dashboard') }}</td>
                        <td class="td-value">
                            <a :href="safeUrl" target="_blank" class="dashboard-link">
                                {{ hostDisplay }} ↗
                            </a>
                        </td>
                    </tr>
                    
                    <!-- Data Link -->
                    <tr>
                        <td class="td-label">{{ $t('data_link') }}</td>
                        <td class="td-value">{{ dataCableDisplay }}</td>
                    </tr>
                    
                    <!-- Power Link -->
                    <tr>
                        <td class="td-label">{{ $t('power_link') }}</td>
                        <td class="td-value">{{ powerCableDisplay }}</td>
                    </tr>
                    
                    <!-- 坐标行 -->
                    <tr>
                        <td class="td-label">{{ $t('geoCoordinates') }}</td>
                        <td class="td-value" style="padding: 4px 0;">
                            <!-- 定位成功 → 可编辑输入框 + 保存/取消 -->
                            <template v-if="locatingState === 'ready_to_save'">
                                <div style="display:flex;flex-direction:column;gap:4px;">
                                    <div style="display:flex;gap:4px;align-items:center;">
                                        <input
                                            v-model="editLat"
                                            type="number" step="0.000001"
                                            :placeholder="$t('Latitude')"
                                            style="width:100px;padding:3px 6px;font-size:11px;font-family:monospace;border:1px solid #50cd89;border-radius:4px;outline:none;"
                                        />
                                        <input
                                            v-model="editLng"
                                            type="number" step="0.000001"
                                            :placeholder="$t('Longitude')"
                                            style="width:100px;padding:3px 6px;font-size:11px;font-family:monospace;border:1px solid #50cd89;border-radius:4px;outline:none;"
                                        />
                                        <button @click.stop="saveCoords" :disabled="locatingState==='saving'" class="icon-btn" style="color:#009ef7;" :title="$t('Save')">
                                            <span v-if="locatingState==='saving'" class="spinner-border spinner-border-sm" style="width:12px;height:12px;border-width:2px;"></span>
                                            <font-awesome-icon v-else icon="save" />
                                        </button>
                                        <button @click.stop="cancelLocate" class="icon-btn" style="color:#a1a5b7;" :title="$t('Cancel')">
                                            <font-awesome-icon icon="times" />
                                        </button>
                                    </div>
                                    <span style="font-size:10px;color:#e65100;">{{ $t('map_ip_rough_location') }}</span>
                                </div>
                            </template>

                            <!-- 空闲态 → 显示坐标 + 定位图标 -->
                            <template v-else>
                                <div style="display:flex;align-items:center;gap:4px;">
                                    <span class="font-monospace" style="font-size:11px;color:#7e8299;">
                                        <template v-if="savedLat !== null">{{ savedLat }}, {{ savedLng }}</template>
                                        <template v-else>{{ monitor.lat ? Number(monitor.lat).toFixed(5) : '—' }}, {{ monitor.lng ? Number(monitor.lng).toFixed(5) : '—' }}</template>
                                    </span>
                                    <span style="margin-left:auto;display:flex;align-items:center;gap:8px;">
                                        <a
                                            :href="mapsUrl"
                                            target="_blank"
                                            class="icon-btn"
                                            style="color:#009ef7;text-decoration:none;display:inline-flex;align-items:center;"
                                            :title="$t('navigate_here')"
                                        >
                                            <font-awesome-icon icon="location-arrow" />
                                        </a>
                                        <button
                                            @click.stop="doLocate"
                                            :disabled="locatingState==='locating'"
                                            class="icon-btn"
                                            style="color:#50cd89;"
                                            :title="$t('map_auto_locate_hint')"
                                        >
                                            <span v-if="locatingState==='locating'" class="spinner-border spinner-border-sm" style="width:13px;height:13px;border-width:2px;"></span>
                                            <font-awesome-icon v-else icon="map-marked-alt" />
                                        </button>
                                    </span>
                                </div>
                            </template>
                        </td>
                    </tr>
                    
                    <!-- MAC Address -->
                    <tr v-if="monitor.role !== 'power_node'">
                        <td class="td-label">{{ $t('mac_address') }}</td>
                        <td class="td-value mac-value">{{ macDisplay }}</td>
                    </tr>

                    <!-- Serial Number (SN) -->
                    <tr v-if="monitor.role === 'pppoe_customer' || monitor.serialNumber">
                        <td class="td-label">SN</td>
                        <td class="td-value font-monospace">{{ monitor.serialNumber || '—' }}</td>
                    </tr>
                </tbody>
            </table>
        </div>

        <!-- 移动端底部操作栏：手指方便触控的大按钮 -->
        <div class="popup-footer-mobile">
            <a :href="mapsUrl" target="_blank" class="footer-nav-btn">
                🧭 {{ $t('navigate_here') }}
            </a>
            <a 
                v-if="monitor.role !== 'power_node' && unescapedHost"
                :href="safeUrl" 
                target="_blank" 
                class="footer-admin-btn"
            >
                🖥 {{ $t('admin_dashboard') }}
            </a>
        </div>
    </div>
</template>

<script>
import { patchCoords } from "../../engine/coordService.js";
import MapPopupLocationService from "./MapPopupLocationService.js";

export default {
    name: "MapPopup",
    props: {
        monitor: {
            type: Object,
            required: true,
        },
        theme: {
            type: Object,
            required: true,
        },
        roleName: {
            type: String,
            required: true,
        },
        getLocation: {
            type: Function,
            default: null,
        },
        onSaved: {
            type: Function,
            default: null,
        },
    },
    data() {
        return {
            locatingState: 'idle', // idle | locating | ready_to_save | saving
            editLat: '',
            editLng: '',
            // 保存成功后的本地坐标（防止 props 未刷新时显示旧值）
            savedLat: null,
            savedLng: null,
        };
    },
    // [B0-3] 生命周期隔离：标记组件是否存活，防止异步回调在组件销毁后继续执行
    created() {
        this._alive = true;
    },
    beforeUnmount() {
        this._alive = false;
    },
    computed: {
        // BUG-3 FIX: 提升为 computed，确保用户保存新坐标后地图链接实时更新
        mapsUrl() {
            const lat = this.savedLat !== null ? this.savedLat : this.monitor.lat;
            const lng = this.savedLng !== null ? this.savedLng : this.monitor.lng;
            return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
        },
        unescapedHost() {
            return String(this.monitor.hostname || '');
        },
        safeUrl() {
            return this.unescapedHost ?
                (this.unescapedHost.startsWith('http') ? this.unescapedHost : 'http://' + this.unescapedHost)
                : 'javascript:void(0);';
        },
        hostDisplay() {
            return this.unescapedHost.replace(/https?:\/\//, '') || this.$t('not_configured');
        },
        macDisplay() {
            return this.monitor.mac || this.$t('not_entered');
        },
        dataCableDisplay() {
            const key = (this.monitor.links || {}).data;
            if (!key) return this.$t('none');
            return this.$te(key) ? this.$t(key) : key;
        },
        powerCableDisplay() {
            const key = (this.monitor.links || {}).power;
            if (!key) return this.$t('none');
            return this.$te(key) ? this.$t(key) : key;
        },
    },
    methods: {
        /** 构建注入 Service 所需的 Context 对象 */
        _buildLocationCtx() {
            return {
                isAlive:        () => this._alive,
                getState:       () => this.locatingState,
                setState:       (s) => { this.locatingState = s; },
                setCoords:      (lat, lng) => { this.editLat = lat; this.editLng = lng; },
                toastWarn:      (msg) => this.$root?.toastWarn?.(msg),
                toastError:     (msg) => this.safeToastError(msg),
                toastSuccess:   (msg) => this.$root?.toastSuccess?.(msg),
                getMapLocation: () => this.getLocation ? this.getLocation() : this.$el?.parentElement?._xnetGetLocation?.(),
                monitorId:      this.monitor.id,
                patchCoords,
                onSaved:        (id, lat, lng) => {
                    this.savedLat = lat.toFixed(6);
                    this.savedLng = lng.toFixed(6);
                    this.locatingState = 'idle';
                    if (this.onSaved) this.onSaved(id, lat, lng);
                },
            };
        },

        /** 点击定位图标：① 蓝点 → ② GPS → ③ IP 三级兜底 */
        async doLocate() {
            await MapPopupLocationService.doLocate(this._buildLocationCtx());
        },

        cancelLocate() {
            this.locatingState = 'idle';
            this.editLat = '';
            this.editLng = '';
        },

        async saveCoords() {
            await MapPopupLocationService.saveCoords(this._buildLocationCtx(), this.editLat, this.editLng);
        },

        safeToastError(message) {
            try {
                const msgStr = String(message || '');
                if (this.$root && typeof this.$root.toastError === 'function') {
                    this.$root.toastError(msgStr);
                } else {
                    console.error(msgStr);
                }
            } catch (err) {
                try {
                    console.error('safeToastError caught error:', err);
                } catch (_) {}
            }
        },
    },
};
</script>

<style scoped>
/* ─── 卡片容器 ─── */
.xnet-map-popup {
    font-family: system-ui, -apple-system, sans-serif;
    min-width: 220px;
    margin: 0;
    background: #fff;
    border-radius: 6px;
    overflow: hidden;
    animation: popup-slide-up 0.3s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

@keyframes popup-slide-up {
    from {
        opacity: 0;
        transform: translateY(8px);
    }
    to {
        opacity: 1;
        transform: translateY(0);
    }
}

/* ─── Header ─── */
.popup-header {
    background: #1e1e2d;
    padding: 6px 12px;
    position: relative;
    display: flex;
    align-items: center;
    min-height: 30px;
    box-sizing: border-box;
}

.monitor-name {
    font-size: 14px;
    font-weight: bold;
    line-height: 1.3;
    word-break: break-all;
}

.monitor-meta {
    font-size: 11px;
    color: #a1a5b7;
    margin-top: 5px;
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
}

.status-badge {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex-shrink: 0;
    display: inline-block;
}

.separator { color: #4a4a6a; }
.role-name  { white-space: nowrap; }

/* ─── Body ─── */
.popup-body {
    padding: 8px 14px 10px;
}

.info-table {
    width: 100%;
    font-size: 12px;
    color: #3f4254;
    border-collapse: collapse;
}

.td-label {
    padding: 6px 0;
    color: #7e8299;
    width: 84px;
    white-space: nowrap;
    border-bottom: 1px dashed #eff2f5;
    vertical-align: top;
}

.td-value {
    padding: 6px 0;
    font-weight: 500;
    border-bottom: 1px dashed #eff2f5;
}

.dashboard-link {
    color: #009ef7;
    text-decoration: none;
    font-weight: bold;
    font-family: monospace;
    word-break: break-all;
}

.mac-value {
    font-family: monospace;
    color: #5e6278;
    letter-spacing: 0.04em;
}

/* ─── 坐标行操作图标 ─── */
.icon-btn {
    background: none;
    border: none;
    cursor: pointer;
    font-size: 15px;
    padding: 2px;
    line-height: 1;
    transition: opacity 0.15s;
}
.icon-btn:disabled { opacity: 0.4; cursor: not-allowed; }
.icon-btn:not(:disabled):hover { opacity: 0.7; }

/* ─── 底部操作栏（默认隐藏，移动端激活） ─── */
.popup-footer-mobile {
    display: none;
}

/* ════════════════════════════════════════════
   移动端专属样式（手机操作便捷性优先）
   ════════════════════════════════════════════ */
@media (max-width: 768px) {
    /* 弹窗更宽，充分利用手机屏幕 */
    .xnet-map-popup {
        min-width: 285px;
        max-width: 90vw;
    }

    /* Header 更宽松 */
    .popup-header {
        padding: 14px 54px 14px 16px;
    }

    .monitor-name {
        font-size: 15px;
    }

    .monitor-meta {
        font-size: 12px;
        margin-top: 7px;
    }

    /* 导航按钮放大到 44px（iOS HIG 最小触控热区） */
    .nav-btn {
        width: 40px;
        height: 40px;
        right: 8px;
        font-size: 20px;
    }

    /* 表格行变高，便于阅读和扫视 */
    .popup-body {
        padding: 10px 16px 8px;
    }

    .info-table {
        font-size: 13px;
    }

    .td-label,
    .td-value {
        padding: 9px 0;
    }

    .td-label {
        width: 90px;
    }

    /* 链接加大点击热区 */
    .dashboard-link {
        display: inline-block;
        padding: 3px 0;
        font-size: 13px;
    }

    /* ─── 底部操作栏在移动端显示 ─── */
    .popup-footer-mobile {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 10px 14px 14px;
        background: #f8f9fa;
        border-top: 1px solid #eff2f5;
    }

    /* 导航按钮：深色实心 */
    .footer-nav-btn {
        flex: 1;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        padding: 0 10px;
        min-height: 44px;
        border-radius: 8px;
        background: #1e1e2d;
        color: #fff;
        text-decoration: none;
        font-size: 13px;
        font-weight: 600;
        transition: opacity 0.15s;
        white-space: nowrap;
    }
    .footer-nav-btn:active { opacity: 0.75; }

    /* 管理后台按钮：蓝色描边 */
    .footer-admin-btn {
        flex: 1;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        padding: 0 10px;
        min-height: 44px;
        border-radius: 8px;
        background: rgba(0, 158, 247, 0.08);
        color: #009ef7;
        text-decoration: none;
        font-size: 13px;
        font-weight: 600;
        border: 1px solid rgba(0, 158, 247, 0.35);
        transition: background 0.15s;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .footer-admin-btn:active { background: rgba(0, 158, 247, 0.18); }
}
</style>

<!-- Leaflet popup 全局样式覆盖 -->
<style>
.xnet-custom-popup .leaflet-popup-content {
    margin: 0 !important;
    padding: 0 !important;
}
.xnet-custom-popup .leaflet-popup-content-wrapper {
    padding: 0;
    overflow: hidden;
    border-radius: 8px;
    box-shadow: 0 6px 24px rgba(0, 0, 0, 0.18);
}
/* 移动端：Leaflet 关闭按钮放大到 44px */
@media (max-width: 768px) {
    .xnet-custom-popup .leaflet-popup-close-button {
        width: 34px !important;
        height: 34px !important;
        font-size: 22px !important;
        line-height: 34px !important;
        top: 2px !important;
        right: 2px !important;
        color: rgba(255,255,255,0.7) !important;
    }
}
</style>
