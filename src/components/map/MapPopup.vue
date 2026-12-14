<template>
    <div class="xnet-map-popup">
        <!-- Header -->
        <div class="popup-header">
            <div class="popup-header-content">
                <div class="monitor-name">{{ monitor.name }}</div>
                <div class="monitor-meta">
                    <span class="status-pill" :class="statusInfo.cls">
                        <span class="status-badge" :style="{ background: theme.badgeColor }"></span>
                        <span>{{ statusText }}</span>
                    </span>
                    <span class="role-name">{{ roleName }}</span>
                </div>
            </div>
        </div>

        <!-- Missing Upstream Warning -->
        <div v-if="isMissingUpstream" class="popup-missing-upstream">
            <span>⚠️ {{ $t("xnet_no_upstream_hint") }}</span>
            <a
                v-if="$root?.canWrite !== false && monitor.id"
                :href="editUrl"
                class="popup-missing-upstream-link"
                @click.prevent="goEdit"
            >
                {{ $t("Edit") }} →
            </a>
        </div>

        <!-- Body -->
        <div class="popup-body">
            <table class="info-table">
                <tbody>
                    <!-- Last Report (when available) -->
                    <tr v-if="lastSeenDisplay">
                        <td class="td-label">{{ $t('xnet_last_report') }}</td>
                        <td class="td-value">
                            <span
                                class="popup-last-seen-pill"
                                :class="lastSeenDisplay.isAlert ? 'is-alert' : 'is-fresh'"
                            >
                                {{ lastSeenDisplay.relative }}
                            </span>
                            <div class="popup-last-seen-raw">{{ lastSeenDisplay.raw }}</div>
                        </td>
                    </tr>

                    <!-- Data Link (hidden when None / empty) -->
                    <tr v-if="hasDataLink">
                        <td class="td-label">{{ $t('data_link') }}</td>
                        <td class="td-value">{{ dataCableDisplay }}</td>
                    </tr>

                    <!-- Power Link (hidden when None / empty) -->
                    <tr v-if="hasPowerLink">
                        <td class="td-label">{{ $t('power_link') }}</td>
                        <td class="td-value">{{ powerCableDisplay }}</td>
                    </tr>

                    <!-- 坐标行（只读显示，无弹窗内输入框） -->
                    <tr>
                        <td class="td-label">{{ $t('geoCoordinates') }}</td>
                        <td class="td-value">
                            <!-- 定位成功 → 只读坐标 + 保存/取消 + 完整粗定位提示 -->
                            <template v-if="locatingState === 'ready_to_save' || locatingState === 'saving'">
                                <div class="coords-confirm-box">
                                    <div class="coords-readonly font-monospace">
                                        {{ pendingCoordsDisplay }}
                                    </div>
                                    <div class="coords-confirm-actions">
                                        <button
                                            type="button"
                                            class="coords-action-btn coords-save-btn"
                                            :disabled="locatingState === 'saving'"
                                            :title="$t('Save')"
                                            @click.stop="saveCoords"
                                        >
                                            <span
                                                v-if="locatingState === 'saving'"
                                                class="spinner-border spinner-border-sm"
                                                style="width: 12px; height: 12px; border-width: 2px;"
                                            ></span>
                                            <font-awesome-icon v-else icon="save" />
                                            <span>{{ $t('Save') }}</span>
                                        </button>
                                        <button
                                            type="button"
                                            class="coords-action-btn coords-cancel-btn"
                                            :disabled="locatingState === 'saving'"
                                            :title="$t('Cancel')"
                                            @click.stop="cancelLocate"
                                        >
                                            <font-awesome-icon icon="times" />
                                            <span>{{ $t('Cancel') }}</span>
                                        </button>
                                    </div>
                                    <div class="rough-location-hint">{{ $t('map_ip_rough_location') }}</div>
                                </div>
                            </template>

                            <!-- 空闲态 / 定位中 → 只读坐标 + 定位图标 -->
                            <template v-else>
                                <div class="coords-idle-row">
                                    <span class="coords-readonly font-monospace">{{ readonlyCoordsDisplay }}</span>
                                    <button
                                        v-if="$root?.canWrite !== false"
                                        type="button"
                                        class="icon-btn coords-locate-btn"
                                        :disabled="locatingState === 'locating'"
                                        :title="$t('map_auto_locate_hint')"
                                        @click.stop="doLocate"
                                    >
                                        <span
                                            v-if="locatingState === 'locating'"
                                            class="spinner-border spinner-border-sm"
                                            style="width: 13px; height: 13px; border-width: 2px;"
                                        ></span>
                                        <font-awesome-icon v-else icon="map-marked-alt" />
                                    </button>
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

                    <!-- Admin-Only MikroTik WinBox (NEVER shown on public status page) -->
                    <tr v-if="showMikrotikRemote && monitor.mikrotikWinbox">
                        <td class="td-label">WinBox</td>
                        <td class="td-value">
                            <div class="mk-winbox-box">
                                <span class="font-monospace mk-winbox-addr">{{ monitor.mikrotikWinbox }}</span>
                                <button
                                    type="button"
                                    class="mk-copy-winbox-btn"
                                    @click.stop="copyWinbox"
                                >
                                    <font-awesome-icon :icon="winboxCopied ? 'check' : 'copy'" />
                                    <span>{{ winboxCopied ? $t('inv_disc_copied') : $t('mikrotik_copy_winbox') }}</span>
                                </button>
                            </div>
                        </td>
                    </tr>
                </tbody>
            </table>
        </div>

        <!-- 底部操作栏（唯一 Admin Dashboard / WebFig 入口 + 导航） -->
        <div class="popup-footer">
            <a :href="mapsUrl" target="_blank" rel="noopener noreferrer" class="footer-nav-btn">
                🧭 {{ $t('navigate_here') }}
            </a>
            <a
                v-if="showMikrotikRemote && safeWebfigUrl"
                :href="safeWebfigUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="footer-webfig-btn"
                :title="safeWebfigUrl"
            >
                🌐 {{ $t('mikrotik_open_webfig') }}
            </a>
            <a
                v-else-if="monitor.role !== 'power_node' && unescapedHost"
                :href="safeUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="footer-admin-btn"
                :title="hostDisplay"
            >
                🖥 {{ $t('admin_dashboard') }}
            </a>
        </div>
    </div>
</template>

<script>
import { patchCoords } from "../../engine/coordService.js";
import MapPopupLocationService from "./MapPopupLocationService.js";
import {
    hasConfiguredLink,
    getPopupStatusInfo,
    formatPopupCoords,
    formatPopupLastSeen,
} from "../../utils/mapPopupHelpers.js";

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
        isAdmin: {
            type: Boolean,
            default: false,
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
            locatingState: "idle", // idle | locating | ready_to_save | saving
            editLat: "",
            editLng: "",
            // 保存成功后的本地坐标（防止 props 未刷新时显示旧值）
            savedLat: null,
            savedLng: null,
            winboxCopied: false,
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
        statusInfo() {
            return getPopupStatusInfo(this.monitor?.status);
        },
        statusText() {
            const key = this.statusInfo.i18nKey;
            if (typeof this.$te === "function" && this.$te(key)) {
                return this.$t(key);
            }
            return this.statusInfo.fallback;
        },
        lastSeenDisplay() {
            const lang = String(this.$root?.language || this.$i18n?.locale || "zh-CN").toLowerCase();
            const fullMon = this.monitor?.id ? this.$root?.monitorList?.[this.monitor.id] : null;
            const thresholdMs = (fullMon && fullMon.type === "push" && Number(fullMon.interval) > 0)
                ? Number(fullMon.interval) * 1000
                : null;
            return formatPopupLastSeen(this.monitor?.lastSeen, {
                status: this.monitor?.status,
                region: this.monitor?.district || this.monitor?.mikrotikRegion || null,
                thresholdMs,
                staleConfig: this.$root?.xnetMonitoringOverview?.staleConfig || null,
                isZh: lang.startsWith("zh"),
            });
        },
        // BUG-3 FIX: 提升为 computed，确保用户保存新坐标后地图链接实时更新
        mapsUrl() {
            const lat = this.savedLat !== null ? this.savedLat : this.monitor.lat;
            const lng = this.savedLng !== null ? this.savedLng : this.monitor.lng;
            return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
        },
        readonlyCoordsDisplay() {
            if (this.savedLat !== null && this.savedLng !== null) {
                return formatPopupCoords(this.savedLat, this.savedLng, 6);
            }
            return formatPopupCoords(this.monitor?.lat, this.monitor?.lng, 5);
        },
        pendingCoordsDisplay() {
            return formatPopupCoords(this.editLat, this.editLng, 6);
        },
        unescapedHost() {
            return String(this.monitor.hostname || "").trim();
        },
        safeUrl() {
            return this.unescapedHost
                ? (this.unescapedHost.startsWith("http") ? this.unescapedHost : "http://" + this.unescapedHost)
                : "javascript:void(0);";
        },
        hostDisplay() {
            return this.unescapedHost.replace(/https?:\/\//, "") || this.$t("not_configured");
        },
        macDisplay() {
            return this.monitor.mac || this.$t("not_entered");
        },
        hasDataLink() {
            return hasConfiguredLink(this.monitor?.links?.data);
        },
        hasPowerLink() {
            return hasConfiguredLink(this.monitor?.links?.power);
        },
        isMissingUpstream() {
            if (!this.monitor) return false;
            if (this.monitor.isMikrotikRoot || this.monitor.role === "mikrotik_root" || this.monitor.device_role === "mikrotik_root") {
                return false;
            }
            const hasData = Boolean(this.monitor.upstream?.dataId || this.monitor.upstream_data_id);
            const hasPower = Boolean(this.monitor.upstream?.powerId || this.monitor.upstream_power_id);
            return !hasData && !hasPower;
        },
        editUrl() {
            return `/edit/${this.monitor?.id}`;
        },
        dataCableDisplay() {
            const key = (this.monitor.links || {}).data;
            if (!key) return this.$t("none");
            return this.$te(key) ? this.$t(key) : key;
        },
        powerCableDisplay() {
            const key = (this.monitor.links || {}).power;
            if (!key) return this.$t("none");
            return this.$te(key) ? this.$t(key) : key;
        },
        showMikrotikRemote() {
            return Boolean(
                (this.$root?.canViewWinbox ?? this.isAdmin) &&
                (this.monitor?.mikrotikWinbox || this.monitor?.mikrotikWebfig)
            );
        },
        safeWebfigUrl() {
            const raw = String(this.monitor?.mikrotikWebfig || "").trim();
            if (!raw) {
                return "";
            }
            return /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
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
                    this.locatingState = "idle";
                    if (this.onSaved) this.onSaved(id, lat, lng);
                },
            };
        },

        goEdit() {
            if (this.$router && this.monitor?.id) {
                this.$router.push(`/edit/${this.monitor.id}`);
            } else if (this.monitor?.id) {
                window.location.href = `/edit/${this.monitor.id}`;
            }
        },

        /** 点击定位图标：① 蓝点 → ② GPS → ③ IP 三级兜底 */
        async doLocate() {
            await MapPopupLocationService.doLocate(this._buildLocationCtx());
        },

        cancelLocate() {
            this.locatingState = "idle";
            this.editLat = "";
            this.editLng = "";
        },

        async saveCoords() {
            await MapPopupLocationService.saveCoords(this._buildLocationCtx(), this.editLat, this.editLng);
        },

        async copyWinbox() {
            const text = String(this.monitor?.mikrotikWinbox || "").trim();
            if (!text) {
                return;
            }
            try {
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    await navigator.clipboard.writeText(text);
                } else {
                    const ta = document.createElement("textarea");
                    ta.value = text;
                    ta.setAttribute("readonly", "");
                    ta.style.position = "fixed";
                    ta.style.opacity = "0";
                    document.body.appendChild(ta);
                    ta.select();
                    document.execCommand("copy");
                    document.body.removeChild(ta);
                }
                this.winboxCopied = true;
                setTimeout(() => {
                    if (this._alive) {
                        this.winboxCopied = false;
                    }
                }, 1800);
                this.$root?.toastSuccess?.(this.$t("inv_disc_copied"));
            } catch {
                this.safeToastError("Copy failed");
            }
        },

        safeToastError(message) {
            try {
                const msgStr = String(message || "");
                if (this.$root && typeof this.$root.toastError === "function") {
                    this.$root.toastError(msgStr);
                } else {
                    console.error(msgStr);
                }
            } catch (err) {
                try {
                    console.error("safeToastError caught error:", err);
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
    width: 100%;
    min-width: 240px;
    max-width: 100%;
    margin: 0;
    background: #fff;
    border-radius: 8px;
    overflow: hidden;
    box-sizing: border-box;
    animation: popup-slide-up 0.25s cubic-bezier(0.16, 1, 0.3, 1) forwards;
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
    padding: 10px 40px 10px 14px;
    position: relative;
    box-sizing: border-box;
}

.popup-header-content {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 5px;
    width: 100%;
    min-width: 0;
}

.monitor-name {
    font-size: 14px;
    font-weight: 700;
    color: #fff;
    line-height: 1.3;
    width: 100%;
    white-space: normal;
    word-break: break-word;
    overflow-wrap: anywhere;
    overflow: visible;
    text-overflow: clip;
}

.monitor-meta {
    font-size: 11.5px;
    color: #a1a5b7;
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    line-height: 1.2;
}

.status-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 7px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    background: rgba(255, 255, 255, 0.1);
    color: #e4e6ef;
}

.status-pill.status-up {
    background: rgba(80, 205, 137, 0.18);
    color: #7ee2ab;
}

.status-pill.status-down {
    background: rgba(241, 65, 108, 0.22);
    color: #ff8aa5;
}

.status-pill.status-pending {
    background: rgba(255, 199, 0, 0.2);
    color: #ffd859;
}

.status-pill.status-maintenance {
    background: rgba(0, 158, 247, 0.2);
    color: #79ccff;
}

.status-badge {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex-shrink: 0;
    display: inline-block;
}

.role-name {
    white-space: normal;
    word-break: break-word;
}

/* ─── Body ─── */
.popup-missing-upstream {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 12px;
    font-size: 12px;
    font-weight: 600;
    background: rgba(245, 158, 11, 0.16);
    color: #b45309;
    border-bottom: 1px solid rgba(245, 158, 11, 0.35);

    .dark & {
        background: rgba(245, 158, 11, 0.18);
        color: #fbbf24;
    }
}

.popup-missing-upstream-link {
    color: inherit;
    text-decoration: underline;
    white-space: nowrap;
}

.popup-body {
    padding: 8px 14px 10px;
    box-sizing: border-box;
}

.info-table {
    width: 100%;
    table-layout: fixed;
    font-size: 12px;
    color: #3f4254;
    border-collapse: collapse;
}

.td-label {
    padding: 7px 8px 7px 0;
    color: #7e8299;
    width: 88px;
    white-space: normal;
    word-break: break-word;
    border-bottom: 1px dashed #eff2f5;
    vertical-align: top;
}

.td-value {
    padding: 7px 0;
    font-weight: 500;
    border-bottom: 1px dashed #eff2f5;
    min-width: 0;
    overflow-wrap: anywhere;
    word-break: break-word;
}

.info-table tr:last-child .td-label,
.info-table tr:last-child .td-value {
    border-bottom: none;
}

.mac-value {
    font-family: monospace;
    color: #5e6278;
    letter-spacing: 0.03em;
}

/* ─── Last Report ─── */
.popup-last-seen-pill {
    display: inline-flex;
    align-items: center;
    padding: 1px 7px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    line-height: 1.3;
}

.popup-last-seen-pill.is-fresh {
    background: rgba(80, 205, 137, 0.16);
    color: #15803d;
}

.popup-last-seen-pill.is-alert {
    background: rgba(241, 65, 108, 0.15);
    color: #dc2626;
}

.popup-last-seen-raw {
    font-size: 11px;
    color: #7e8299;
    margin-top: 2px;
    font-family: monospace;
}

/* ─── Read-only Coordinates Row ─── */
.coords-idle-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
}

.coords-readonly {
    font-size: 11.5px;
    color: #5e6278;
    line-height: 1.35;
    word-break: break-all;
    overflow-wrap: anywhere;
    min-width: 0;
}

.coords-confirm-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
}

.coords-confirm-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
}

.coords-action-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    padding: 5px 10px;
    min-height: 32px;
    border-radius: 6px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    border: 1px solid transparent;
    line-height: 1.2;
}

.coords-save-btn {
    background: #009ef7;
    color: #fff;
}

.coords-cancel-btn {
    background: #f1f3f5;
    color: #5e6278;
    border-color: #dee2e6;
}

.coords-action-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
}

.rough-location-hint {
    font-size: 11px;
    color: #c2410c;
    line-height: 1.4;
    white-space: normal;
    word-break: break-word;
    overflow-wrap: anywhere;
    background: rgba(234, 88, 12, 0.08);
    border-radius: 4px;
    padding: 4px 6px;
}

/* ─── 坐标行操作图标 ─── */
.icon-btn {
    background: none;
    border: none;
    cursor: pointer;
    font-size: 15px;
    padding: 4px;
    line-height: 1;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: opacity 0.15s;
}

.coords-locate-btn {
    color: #50cd89;
    min-width: 32px;
    min-height: 32px;
}

.icon-btn:disabled { opacity: 0.4; cursor: not-allowed; }
.icon-btn:not(:disabled):hover { opacity: 0.7; }

/* ─── 底部操作栏（唯一 Admin Dashboard + 导航入口） ─── */
.popup-footer {
    display: flex;
    align-items: stretch;
    flex-wrap: wrap;
    gap: 8px;
    padding: 10px 12px 12px;
    background: #f8f9fa;
    border-top: 1px solid #eff2f5;
    box-sizing: border-box;
}

.footer-nav-btn,
.footer-admin-btn,
.footer-webfig-btn {
    flex: 1 1 120px;
    min-width: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    padding: 8px 10px;
    min-height: 38px;
    border-radius: 8px;
    text-decoration: none;
    font-size: 12.5px;
    font-weight: 600;
    line-height: 1.25;
    text-align: center;
    white-space: normal;
    word-break: break-word;
    overflow: visible;
    text-overflow: clip;
    box-sizing: border-box;
    transition: opacity 0.15s, background 0.15s;
}

.footer-nav-btn {
    background: #1e1e2d;
    color: #fff;
}
.footer-nav-btn:active { opacity: 0.75; }

.footer-admin-btn,
.footer-webfig-btn {
    background: rgba(0, 158, 247, 0.08);
    color: #009ef7;
    border: 1px solid rgba(0, 158, 247, 0.35);
}
.footer-admin-btn:active,
.footer-webfig-btn:active { background: rgba(0, 158, 247, 0.18); }

.mk-winbox-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
}

.mk-winbox-addr {
    font-size: 11.5px;
    color: #1e1e2d;
    word-break: break-all;
    overflow-wrap: anywhere;
}

.mk-copy-winbox-btn {
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 5px 10px;
    min-height: 32px;
    border-radius: 6px;
    border: 1px solid rgba(80, 205, 137, 0.5);
    background: rgba(80, 205, 137, 0.12);
    color: #15803d;
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
}

/* ════════════════════════════════════════════
   移动端专属样式（适配 390px 等手机屏幕，零溢出）
   ════════════════════════════════════════════ */
@media (max-width: 768px) {
    .xnet-map-popup {
        width: 100%;
        min-width: 0;
        max-width: 100%;
    }

    .popup-header {
        padding: 12px 44px 12px 14px;
    }

    .monitor-name {
        font-size: 15px;
    }

    .monitor-meta {
        font-size: 12px;
    }

    .popup-missing-upstream {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 12px;
    font-size: 12px;
    font-weight: 600;
    background: rgba(245, 158, 11, 0.16);
    color: #b45309;
    border-bottom: 1px solid rgba(245, 158, 11, 0.35);

    .dark & {
        background: rgba(245, 158, 11, 0.18);
        color: #fbbf24;
    }
}

.popup-missing-upstream-link {
    color: inherit;
    text-decoration: underline;
    white-space: nowrap;
}

.popup-body {
        padding: 8px 14px;
    }

    .info-table {
        font-size: 13px;
    }

    .td-label,
    .td-value {
        padding: 8px 0;
    }

    .td-label {
        width: 86px;
        padding-right: 8px;
    }

    .coords-locate-btn {
        min-width: 40px;
        min-height: 40px;
    }

    .coords-action-btn {
        min-height: 40px;
        flex: 1 1 80px;
    }

    .footer-nav-btn,
    .footer-admin-btn,
    .footer-webfig-btn {
        min-height: 44px;
        font-size: 13px;
    }

    .mk-copy-winbox-btn {
        min-height: 40px;
        width: 100%;
        justify-content: center;
    }
}
</style>

<!-- Leaflet popup 全局样式覆盖 -->
<style>
.xnet-custom-popup .leaflet-popup-content {
    margin: 0 !important;
    padding: 0 !important;
    width: 100% !important;
    box-sizing: border-box;
}
.xnet-custom-popup .leaflet-popup-content-wrapper {
    padding: 0;
    overflow: hidden;
    border-radius: 8px;
    box-shadow: 0 6px 24px rgba(0, 0, 0, 0.18);
    width: 100%;
    box-sizing: border-box;
}
@media (max-width: 768px) {
    .xnet-custom-popup {
        width: min(340px, calc(100vw - 28px)) !important;
        max-width: calc(100vw - 28px) !important;
        margin-left: 0 !important;
    }
    .xnet-custom-popup .leaflet-popup-content {
        min-width: 0 !important;
        max-width: 100% !important;
    }
    .xnet-custom-popup .leaflet-popup-close-button {
        width: 40px !important;
        height: 40px !important;
        font-size: 22px !important;
        line-height: 40px !important;
        top: 2px !important;
        right: 2px !important;
        color: rgba(255, 255, 255, 0.8) !important;
    }
}
</style>
