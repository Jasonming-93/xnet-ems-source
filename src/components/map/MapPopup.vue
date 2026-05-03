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
            <!-- 导航图标按钮 -->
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
        cableMap() {
            return {
                '2芯光缆': this.$t('optics_2_core'),
                '4芯光缆': this.$t('optics_4_core'),
                '8芯纯网线': this.$t('eth_8_core'),
                '4电4网': this.$t('hybrid_4p_4e'),
                '光电复合缆': this.$t('hybrid_optic_power'),
                '2芯电源线': this.$t('power_2_core'),
                '4芯电源线': this.$t('power_4_core')
            };
        },
        dataCableDisplay() {
            const links = this.monitor.links || {};
            return this.cableMap[links.data] || links.data || this.$t('none');
        },
        powerCableDisplay() {
            const links = this.monitor.links || {};
            return this.cableMap[links.power] || links.power || this.$t('none');
        }
    }
};
</script>

<style scoped>
.xnet-map-popup {
    font-family: system-ui, -apple-system, sans-serif;
    min-width: 210px;
    margin: 0;
    background: #fff;
    border-radius: 6px;
    overflow: hidden;
}

.popup-header {
    background: #1e1e2d;
    color: #fff;
    padding: 10px 14px;
    position: relative;
}

.monitor-name {
    font-size: 14px;
    font-weight: bold;
    line-height: 1.2;
    word-break: break-all;
    padding-right: 28px;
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

.separator {
    color: #4a4a6a;
}

.role-name {
    white-space: nowrap;
}

.nav-btn {
    position: absolute;
    top: 10px;
    right: 10px;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.12);
    display: flex;
    align-items: center;
    justify-content: center;
    text-decoration: none;
    font-size: 14px;
    line-height: 1;
    transition: background 0.2s;
}

.nav-btn:hover {
    background: rgba(255, 255, 255, 0.25);
}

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
    padding: 5px 0;
    color: #7e8299;
    width: 80px;
    white-space: nowrap;
    border-bottom: 1px dashed #eff2f5;
    vertical-align: top;
}

.td-value {
    padding: 5px 0;
    font-weight: 500;
    border-bottom: 1px dashed #eff2f5;
}

.dashboard-link {
    color: #009ef7;
    text-decoration: none;
    font-weight: bold;
    font-family: monospace;
}

.mac-value {
    font-family: monospace;
    color: #5e6278;
}

/* 覆盖 leaflet 的默认样式以确保我们的设计生效 */
:global(.xnet-custom-popup .leaflet-popup-content) {
    margin: 0 !important;
    padding: 0 !important;
}
:global(.xnet-custom-popup .leaflet-popup-content-wrapper) {
    padding: 0;
    overflow: hidden;
    border-radius: 6px;
}
</style>
