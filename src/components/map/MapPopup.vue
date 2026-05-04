<template>
    <div class="xnet-map-popup">
        <!-- Header -->
        <div class="popup-header">
            <div class="monitor-name">{{ monitor.name }}</div>
            <div class="monitor-meta">
                <span class="status-badge" :style="{ background: theme.badgeColor }"></span>
                <span>{{ $t(theme.i18nKey) }}</span>
                <span class="separator">·</span>
                <span class="role-name">{{ roleName }}</span>
            </div>
            <!-- 导航图标按钮（桌面端） -->
            <a 
                :href="mapsUrl" 
                target="_blank"
                :title="$t('navigate_here')"
                class="nav-btn"
            >🧭</a>
        </div>

        <!-- Body -->
        <div class="popup-body">
            <table class="info-table">
                <tbody>
                    <!-- PPPoE Username -->
                    <tr v-if="monitor.role === 'pppoe_onu' && monitor.pppoeUser">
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
                    
                    <!-- MAC Address -->
                    <tr v-if="monitor.role !== 'power_node'">
                        <td class="td-label">{{ $t('mac_address') }}</td>
                        <td class="td-value mac-value">{{ macDisplay }}</td>
                    </tr>
                </tbody>
            </table>
        </div>

        <!-- 移动端底部操作栏：手指方便触控的大按钮 -->
        <div class="popup-footer-mobile">
            <a :href="mapsUrl" target="_blank" class="footer-nav-btn">
                🧭 {{ $t('navigate_here') || '导航' }}
            </a>
            <a 
                v-if="monitor.role !== 'power_node' && unescapedHost"
                :href="safeUrl" 
                target="_blank" 
                class="footer-admin-btn"
            >
                🖥 {{ $t('admin_dashboard') || '管理后台' }}
            </a>
        </div>
    </div>
</template>

<script>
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
    },
    computed: {
        mapsUrl() {
            return `https://www.google.com/maps/search/?api=1&query=${this.monitor.lat},${this.monitor.lng}`;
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
        }
    }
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
    color: #fff;
    padding: 12px 50px 12px 14px;
    position: relative;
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

/* 桌面端导航按钮：30×30 */
.nav-btn {
    position: absolute;
    top: 50%;
    right: 10px;
    transform: translateY(-50%);
    width: 30px;
    height: 30px;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.12);
    display: flex;
    align-items: center;
    justify-content: center;
    text-decoration: none;
    font-size: 16px;
    line-height: 1;
    transition: background 0.2s;
}
.nav-btn:hover { background: rgba(255, 255, 255, 0.28); }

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
