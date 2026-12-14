<template>
    <transition name="slide-fade" appear>
        <div v-if="$route.name === 'DashboardHome'" class="dashboard-map-home pb-4">
            <!-- Row 1 (Top): Compact Summary Stats + Refresh -->
            <div class="map-stats-line d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
                <div class="d-flex flex-wrap align-items-center gap-2">
                    <span class="stat-chip stat-chip-up">
                        <span class="stat-dot dot-up"></span>
                        {{ $t("Up") }}: {{ summary.up }}
                    </span>
                    <span class="stat-chip" :class="summary.down > 0 ? 'stat-chip-down-alert' : 'stat-chip-muted'">
                        <span class="stat-dot" :class="summary.down > 0 ? 'dot-down' : 'dot-unknown'"></span>
                        {{ $t("Down") }}: {{ summary.down }}
                    </span>
                    <span class="stat-chip stat-chip-muted">
                        {{ $t("Total") }}: {{ summary.total }}
                    </span>
                    <router-link
                        v-if="undeployedCount > 0"
                        :to="{ path: '/inventory', query: { filter: 'stock' } }"
                        class="stat-chip stat-chip-warn text-decoration-none"
                    >
                        <font-awesome-icon icon="box" class="me-1" />
                        {{ $t("xnet_undeployed_banner", { count: undeployedCount }) }} →
                    </router-link>
                </div>

                <button
                    type="button"
                    class="btn btn-sm status-refresh-btn flex-shrink-0"
                    :disabled="loading"
                    @click="loadStatusData"
                >
                    <font-awesome-icon :icon="loading ? 'spinner' : 'sync'" :spin="loading" class="me-1" />
                    {{ $t("Refresh") }}
                </button>
            </div>

            <!-- Row 2 (Below stats, above map): Single Region Filter Bar -->
            <div v-if="regionGroups.length > 1" class="region-pills mb-3">
                <button
                    type="button"
                    class="region-pill"
                    :class="{ active: selectedRegion === 'ALL' }"
                    @click="selectedRegion = 'ALL'"
                >
                    {{ $t("All Regions") }} ({{ summary.total }})
                </button>
                <button
                    v-for="group in regionGroups"
                    :key="group.id || group.name"
                    type="button"
                    class="region-pill"
                    :class="{ active: selectedRegion === group.name }"
                    @click="selectedRegion = group.name"
                >
                    <span>{{ group.name }}</span>
                    <span class="pill-count ms-1" :class="{ 'pill-down': group.downCount > 0 }">
                        {{ group.upCount }}/{{ group.monitors.length }}
                    </span>
                </button>
            </div>

            <!-- Map Card -->
            <div ref="mapCard" class="shadow-box status-map-card mb-4 p-2 p-md-3">
                <GeoMap ref="geoMap" :monitors="filteredMapMonitors" />
            </div>

            <!-- Region Groups & Devices (Click any device -> Fly to Map) -->
            <div v-if="loading && regionGroups.length === 0 && mikrotikRootMonitors.length === 0" class="text-center py-5 text-muted">
                <font-awesome-icon icon="spinner" spin size="2x" />
            </div>

            <div v-else-if="visibleRegionGroups.length === 0 && mikrotikRootMonitors.length === 0" class="shadow-box p-4 text-center text-muted">
                {{ $t("No Monitors") }}
            </div>

            <div v-else class="region-groups-stack">
                <!-- Dedicated Collapsible Regional MikroTik Roots Section (Top, separate from ONUs) -->
                <div v-if="mikrotikRootMonitors.length > 0" class="shadow-box region-card mikrotik-roots-card mb-3">
                    <button
                        type="button"
                        class="region-card-header w-100 d-flex align-items-center justify-content-between"
                        @click="mikrotikExpanded = !mikrotikExpanded"
                    >
                        <div class="d-flex align-items-center gap-2 text-start">
                            <font-awesome-icon
                                :icon="mikrotikExpanded ? 'angle-down' : 'angle-right'"
                                class="text-muted"
                            />
                            <font-awesome-icon icon="server" class="text-primary" />
                            <span class="fw-bold fs-6">{{ $t("topo_group_mikrotik_roots") }}</span>
                        </div>
                        <div class="d-flex align-items-center gap-2">
                            <span class="badge group-count-badge">
                                {{ mikrotikRootMonitors.length }}
                            </span>
                        </div>
                    </button>

                    <div v-show="mikrotikExpanded" class="region-device-list">
                        <div
                            v-for="mk in mikrotikRootMonitors"
                            :key="mk.id"
                            class="device-row"
                            role="button"
                            tabindex="0"
                            @click="focusDeviceOnMap(mk)"
                            @keydown.enter.prevent="focusDeviceOnMap(mk)"
                        >
                            <div class="d-flex align-items-center gap-2 min-w-0">
                                <span class="status-dot" :class="statusDotClass(mk.status)"></span>
                                <div class="min-w-0">
                                    <div class="d-flex align-items-center flex-wrap gap-1">
                                        <span class="device-name text-truncate">{{ mk.name }}</span>
                                        <span v-if="mk.region" class="badge mk-region-badge">{{ mk.region }}</span>
                                    </div>
                                </div>
                            </div>

                            <div class="d-flex align-items-center gap-2 flex-shrink-0">
                                <span class="badge" :class="statusBadgeClass(mk.status)">
                                    {{ statusLabel(mk.status) }}
                                </span>
                                <router-link
                                    :to="'/dashboard/' + mk.id"
                                    class="device-detail-link text-muted ms-1"
                                    :title="$t('Details')"
                                    @click.stop
                                >
                                    <font-awesome-icon icon="angle-right" />
                                </router-link>
                            </div>
                        </div>
                    </div>
                </div>

                <div
                    v-for="group in visibleRegionGroups"
                    :key="group.id || group.name"
                    class="shadow-box region-card mb-3"
                >
                    <button
                        type="button"
                        class="region-card-header w-100 d-flex align-items-center justify-content-between"
                        @click="toggleGroup(group.name)"
                    >
                        <div class="d-flex align-items-center gap-2 text-start">
                            <font-awesome-icon
                                :icon="isGroupCollapsed(group.name) ? 'angle-right' : 'angle-down'"
                                class="text-muted"
                            />
                            <span class="fw-bold fs-6">{{ group.name }}</span>
                        </div>
                        <div class="d-flex align-items-center gap-2">
                            <span v-if="group.downCount > 0" class="badge bg-danger">
                                {{ group.downCount }} {{ $t("Down") }}
                            </span>
                            <span class="badge group-count-badge">
                                {{ group.upCount }} / {{ group.monitors.length }}
                            </span>
                        </div>
                    </button>

                    <div v-show="!isGroupCollapsed(group.name)" class="region-device-list">
                        <div
                            v-for="mon in group.monitors"
                            :key="mon.id"
                            class="device-row"
                            role="button"
                            tabindex="0"
                            @click="focusDeviceOnMap(mon)"
                            @keydown.enter.prevent="focusDeviceOnMap(mon)"
                        >
                            <div class="d-flex align-items-center gap-2 min-w-0">
                                <span class="status-dot" :class="statusDotClass(mon.status)"></span>
                                <div class="min-w-0">
                                    <div class="d-flex align-items-center flex-wrap gap-1">
                                        <span class="device-name text-truncate">{{ mon.name }}</span>
                                        <router-link
                                            v-if="mon.missingUpstream"
                                            :to="$root.canWrite ? '/edit/' + mon.id : '/dashboard/' + mon.id"
                                            class="badge no-upstream-badge text-decoration-none"
                                            @click.stop
                                        >
                                            {{ $t("xnet_no_upstream_hint") }}
                                        </router-link>
                                    </div>
                                    <div v-if="mon.subLabel" class="device-sub small text-muted text-truncate">
                                        {{ mon.subLabel }}
                                    </div>
                                </div>
                            </div>

                            <div class="d-flex align-items-center gap-2 flex-shrink-0">
                                <span v-if="mon.uptime24 != null" class="badge uptime-badge" :class="uptimeBadgeClass(mon.status)">
                                    {{ mon.uptime24 }}%
                                </span>
                                <span class="badge" :class="statusBadgeClass(mon.status)">
                                    {{ statusLabel(mon.status) }}
                                </span>
                                <router-link
                                    :to="'/dashboard/' + mon.id"
                                    class="device-detail-link text-muted ms-1"
                                    :title="$t('Details')"
                                    @click.stop
                                >
                                    <font-awesome-icon icon="angle-right" />
                                </router-link>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    </transition>
    <router-view ref="child" />
</template>

<script>
import axios from "axios";
import GeoMap from "../components/GeoMap.vue";
import { buildStandardDeviceList } from "../adapters/deviceMapper.js";
import { resolveCoords, resolveLinePath } from "../engine/coordService.js";
import { getResBaseURL } from "../util-frontend";

export default {
    components: {
        GeoMap,
    },

    props: {
        calculatedHeight: {
            type: Number,
            default: 0,
        },
    },

    data() {
        return {
            slug: "xnet",
            loading: false,
            publicGroupList: [],
            publicHeartbeatList: {},
            publicUptimeList: {},
            selectedRegion: "ALL",
            expandedGroups: {},
            mikrotikExpanded: false,
            pollTimer: null,
        };
    },

    computed: {
        staleRegions() {
            return this.$root.xnetMonitoringOverview?.staleRegions || [];
        },

        staleThresholdMinutes() {
            return Number(this.$root.xnetMonitoringOverview?.thresholdMinutes || 11);
        },

        undeployedCount() {
            return Number(this.$root.xnetMonitoringOverview?.undeployedCount || 0);
        },

        publicLastHeartbeatList() {
            const out = {};
            for (const [id, list] of Object.entries(this.publicHeartbeatList || {})) {
                if (Array.isArray(list) && list.length > 0) {
                    out[id] = list[list.length - 1];
                }
            }
            return out;
        },

        allMapMonitors() {
            return buildStandardDeviceList({
                publicGroupList: this.publicGroupList,
                monitorList: this.$root.monitorList || {},
                publicLastHeartbeatList: this.publicLastHeartbeatList,
                lastHeartbeatList: this.$root.lastHeartbeatList || {},
                uptimeList: { ...(this.publicUptimeList || {}), ...(this.$root.uptimeList || {}) },
                includeMikrotikRoots: Boolean(this.$root.loggedIn),
                coordsResolver: (id, rawLat, rawLng) => resolveCoords(id, rawLat, rawLng),
                pathResolver: (id, rawPath) => resolveLinePath(id, rawPath),
            }).filter((m) => m.role !== "pppoe_customer");
        },

        filteredMapMonitors() {
            if (this.selectedRegion === "ALL") {
                return this.allMapMonitors;
            }
            const target = this.selectedRegion.trim().toLowerCase();
            return this.allMapMonitors.filter((m) => {
                const reg = String(m.district || m.mikrotikRegion || "").trim().toLowerCase();
                return reg === target;
            });
        },

        mikrotikRootMonitors() {
            const rootMonitors = this.$root.monitorList || {};
            const rootLastHb = this.$root.lastHeartbeatList || {};
            const targetRegion = this.selectedRegion === "ALL" ? "" : this.selectedRegion.trim().toLowerCase();
            const list = [];

            for (const mon of Object.values(rootMonitors)) {
                if (!mon) continue;
                const isRoot = Boolean(mon.isMikrotikRoot || mon.device_role === "mikrotik_root" || mon.role === "mikrotik_root");
                if (!isRoot) continue;
                const region = String(mon.mikrotikRegion || mon.district || "").trim();
                if (targetRegion && region.toLowerCase() !== targetRegion) continue;
                const liveBeat = rootLastHb[mon.id] || this.publicLastHeartbeatList[mon.id] || null;
                list.push({
                    id: mon.id,
                    name: mon.name || `#${mon.id}`,
                    region,
                    status: liveBeat ? Number(liveBeat.status) : null,
                });
            }

            list.sort((a, b) => String(a.region || a.name).localeCompare(String(b.region || b.name)));
            return list;
        },

        regionGroups() {
            const groups = [];
            const rootMonitors = this.$root.monitorList || {};
            const rootLastHb = this.$root.lastHeartbeatList || {};
            const rootUptime = this.$root.uptimeList || {};

            for (const g of (this.publicGroupList || [])) {
                const monitors = (g.monitorList || []).filter((item) => {
                    const liveMon = rootMonitors[item.id] || item;
                    if (liveMon.device_role === "pppoe_customer" || liveMon.role === "pppoe_customer") {
                        return false;
                    }
                    if (liveMon.isMikrotikRoot || liveMon.device_role === "mikrotik_root" || liveMon.role === "mikrotik_root") {
                        return false;
                    }
                    return true;
                }).map((item) => {
                    const id = item.id;
                    const liveMon = rootMonitors[id] || item;
                    const liveBeat = rootLastHb[id] || this.publicLastHeartbeatList[id] || null;
                    const status = liveBeat ? Number(liveBeat.status) : null;
                    const rawUptime = rootUptime[`${id}_24`] ?? this.publicUptimeList[`${id}_24`];
                    const uptime24 = rawUptime != null ? (Number(rawUptime) * 100).toFixed(1) : null;
                    const isRoot = Boolean(liveMon.isMikrotikRoot || liveMon.device_role === "mikrotik_root" || liveMon.role === "mikrotik_root");
                    const hasUpstream = Boolean(
                        liveMon.upstream_data_id ||
                        liveMon.upstream_power_id ||
                        liveMon.upstream?.dataId ||
                        liveMon.upstream?.powerId
                    );
                    return {
                        id,
                        name: liveMon.name || item.name || `#${id}`,
                        subLabel: liveMon.hostname && liveMon.hostname !== liveMon.name ? liveMon.hostname : "",
                        status,
                        uptime24,
                        missingUpstream: !isRoot && !hasUpstream,
                    };
                });

                monitors.sort((a, b) => {
                    const rank = (s) => (s === 0 ? 0 : s === 2 ? 1 : s == null ? 2 : 3);
                    const diff = rank(a.status) - rank(b.status);
                    if (diff !== 0) return diff;
                    return String(a.name).localeCompare(String(b.name));
                });

                const upCount = monitors.filter((m) => m.status === 1).length;
                const downCount = monitors.filter((m) => m.status === 0).length;

                groups.push({
                    id: g.id,
                    name: g.name,
                    monitors,
                    upCount,
                    downCount,
                });
            }

            return groups;
        },

        visibleRegionGroups() {
            if (this.selectedRegion === "ALL") {
                return this.regionGroups;
            }
            return this.regionGroups.filter((g) => g.name === this.selectedRegion);
        },

        summary() {
            let total = 0;
            let up = 0;
            let down = 0;
            for (const g of this.regionGroups) {
                total += g.monitors.length;
                up += g.upCount;
                down += g.downCount;
            }
            return { total, up, down };
        },
    },

    watch: {
        "$root.loggedIn"(val) {
            if (val) {
                this.loadStatusData();
            }
        },
    },

    mounted() {
        if (this.$root.loggedIn) {
            this.loadStatusData();
        }
        this.pollTimer = setInterval(() => {
            if (this.$root.loggedIn) {
                this.loadHeartbeats();
            }
        }, 30000);
    },

    beforeUnmount() {
        if (this.pollTimer) {
            clearInterval(this.pollTimer);
            this.pollTimer = null;
        }
    },

    methods: {
        authHeaders() {
            const token = this.$root.storage ? this.$root.storage().token : null;
            if (token && token !== "autoLogin") {
                return { Authorization: `Bearer ${token}` };
            }
            return {};
        },

        async loadStatusData() {
            this.loading = true;
            try {
                const headers = this.authHeaders();
                const res = await axios.get(`${getResBaseURL()}/api/status-page/${this.slug}`, { headers });
                if (res.data) {
                    this.publicGroupList = Array.isArray(res.data.publicGroupList) ? res.data.publicGroupList : [];
                }
                await this.loadHeartbeats();
            } catch (e) {
                if (e?.response?.status !== 401) {
                    console.warn("[DashboardMap] Failed to load map status data:", e.message);
                }
            } finally {
                this.loading = false;
            }
        },

        async loadHeartbeats() {
            try {
                const headers = this.authHeaders();
                const res = await axios.get(`${getResBaseURL()}/api/status-page/heartbeat/${this.slug}`, { headers });
                if (res.data) {
                    this.publicHeartbeatList = res.data.heartbeatList || {};
                    this.publicUptimeList = res.data.uptimeList || {};
                }
            } catch {
                // non-blocking
            }
        },

        toggleGroup(name) {
            this.expandedGroups[name] = !this.expandedGroups[name];
        },

        isGroupCollapsed(name) {
            return !this.expandedGroups[name];
        },

        focusDeviceOnMap(mon) {
            const target = this.allMapMonitors.find((m) => String(m.id) === String(mon.id));
            const lat = target?.lat ?? this.$root.monitorList?.[mon.id]?.lat;
            const lng = target?.lng ?? this.$root.monitorList?.[mon.id]?.lng;
            const numLat = parseFloat(lat);
            const numLng = parseFloat(lng);

            if (!Number.isFinite(numLat) || !Number.isFinite(numLng) || (numLat === 0 && numLng === 0)) {
                this.$router.push(`/dashboard/${mon.id}`);
                return;
            }

            if (this.$refs.mapCard && typeof this.$refs.mapCard.scrollIntoView === "function") {
                this.$refs.mapCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
            }

            this.$nextTick(() => {
                if (this.$refs.geoMap && typeof this.$refs.geoMap.flyToDevice === "function") {
                    this.$refs.geoMap.flyToDevice(numLat, numLng, mon.id);
                }
            });
        },

        statusDotClass(status) {
            if (status === 1) return "dot-up";
            if (status === 0) return "dot-down";
            if (status === 2) return "dot-pending";
            return "dot-unknown";
        },

        statusBadgeClass(status) {
            if (status === 1) return "bg-success";
            if (status === 0) return "bg-danger";
            if (status === 2) return "bg-warning text-dark";
            return "bg-secondary";
        },

        uptimeBadgeClass(status) {
            if (status === 0) return "uptime-badge-down";
            return "uptime-badge-normal";
        },

        statusLabel(status) {
            if (status === 1) return this.$t("Up");
            if (status === 0) return this.$t("Down");
            if (status === 2) return this.$t("Pending");
            return this.$t("Unknown");
        },
    },
};
</script>

<style lang="scss" scoped>
@import "../assets/vars.scss";

.dashboard-map-home {
    width: 100%;
}

.xnet-stale-banner {
    border-radius: 10px;
}

.xnet-stale-pill {
    padding: 6px 10px;
    font-size: 12px;
    font-weight: 600;
    border-radius: 999px;
}

.status-refresh-btn {
    min-height: 36px;
    border-radius: 8px;
    border: 1px solid #d0d7de;
    background: #fff;
    color: #24292f;

    &:hover {
        background: #f3f4f6;
    }

    .dark & {
        background: $dark-bg;
        border-color: $dark-border-color;
        color: $dark-font-color;

        &:hover {
            background: $dark-header-bg;
            border-color: rgba(92, 221, 139, 0.45);
            color: #fff;
        }
    }
}

.region-pills {
    display: flex;
    gap: 8px;
    overflow-x: auto;
    padding-bottom: 2px;
    -webkit-overflow-scrolling: touch;
}

.region-pill {
    flex: 0 0 auto;
    min-height: 36px;
    padding: 5px 13px;
    border-radius: 8px;
    border: 1px solid #d0d7de;
    background: #fff;
    color: #24292f;
    font-size: 0.85rem;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;

    &:hover {
        border-color: $primary;
    }

    .dark & {
        background: $dark-bg;
        border-color: $dark-border-color;
        color: $dark-font-color;

        &:hover {
            background: $dark-header-bg;
            border-color: rgba(92, 221, 139, 0.5);
            color: #fff;
        }
    }

    &.active {
        background: $primary;
        border-color: $primary;
        color: $dark-font-color2;
        font-weight: 600;

        .dark & {
            background: $primary;
            border-color: $primary;
            color: $dark-font-color2;
        }
    }

    .pill-count {
        font-size: 0.78rem;
        opacity: 0.85;
    }

    .pill-down {
        font-weight: 700;
    }
}

.map-stats-line {
    font-size: 0.78rem;
    line-height: 1.4;
}

.stat-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 9px;
    border-radius: 6px;
    font-weight: 500;
    border: 1px solid transparent;
}

.stat-chip-up {
    background: rgba(92, 221, 139, 0.14);
    color: #146c43;
    border-color: rgba(92, 221, 139, 0.35);

    .dark & {
        background: rgba(92, 221, 139, 0.12);
        color: $highlight;
        border-color: rgba(92, 221, 139, 0.3);
    }
}

.stat-chip-down-alert {
    background: rgba(220, 53, 69, 0.18);
    color: #dc3545;
    border-color: rgba(220, 53, 69, 0.45);
    font-weight: 600;

    .dark & {
        background: rgba(220, 53, 69, 0.25);
        color: #ff808b;
        border-color: rgba(220, 53, 69, 0.5);
    }
}

.stat-chip-muted {
    background: rgba(108, 117, 125, 0.12);
    color: #495057;
    border-color: rgba(108, 117, 125, 0.25);

    .dark & {
        background: $dark-bg;
        color: $dark-font-color;
        border-color: $dark-border-color;
    }
}

.stat-chip-warn {
    background: rgba(248, 163, 6, 0.14);
    color: #996404;
    border-color: rgba(248, 163, 6, 0.35);

    .dark & {
        background: rgba(248, 163, 6, 0.14);
        color: #fbbf24;
        border-color: rgba(248, 163, 6, 0.35);
    }
}

.stat-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex-shrink: 0;
}

.status-map-card {
    border-radius: 10px;
    overflow: hidden;
}

.region-card {
    border-radius: 10px;
    overflow: hidden;
    padding: 0;
}

.region-card-header {
    background: transparent;
    border: none;
    padding: 13px 16px;
    min-height: 48px;
    color: inherit;
    cursor: pointer;
    border-bottom: 1px solid rgba(128, 128, 128, 0.15);

    .dark & {
        border-bottom-color: $dark-border-color;
    }
}

.group-count-badge {
    background: rgba(92, 221, 139, 0.16);
    color: #146c43;
    border: 1px solid rgba(92, 221, 139, 0.35);

    .dark & {
        background: rgba(92, 221, 139, 0.14);
        color: $highlight;
        border-color: rgba(92, 221, 139, 0.32);
    }
}

.region-device-list {
    display: flex;
    flex-direction: column;
}

.device-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 11px 16px;
    min-height: 48px;
    text-decoration: none;
    color: inherit;
    cursor: pointer;
    border-bottom: 1px solid rgba(128, 128, 128, 0.1);
    transition: background-color 0.12s ease;

    .dark & {
        border-bottom-color: $dark-border-color;
    }

    &:last-child {
        border-bottom: none;
    }

    &:hover,
    &:active {
        background: rgba(92, 221, 139, 0.08);
    }
}

.device-detail-link {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 28px;
    min-height: 28px;
    border-radius: 6px;
    text-decoration: none;

    &:hover {
        background: rgba(128, 128, 128, 0.18);
    }
}

.status-dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    flex-shrink: 0;
}

.dot-up {
    background: #198754;
}

.dot-down {
    background: #dc3545;
}

.dot-pending {
    background: #ffc107;
}

.dot-unknown {
    background: #6c757d;
}

.device-name {
    font-weight: 600;
    font-size: 0.93rem;
}

.no-upstream-badge {
    font-size: 0.72rem;
    font-weight: 600;
    background: rgba(245, 158, 11, 0.16);
    color: #996404;
    border: 1px solid rgba(245, 158, 11, 0.42);

    .dark & {
        background: rgba(245, 158, 11, 0.18);
        color: #fbbf24;
        border-color: rgba(245, 158, 11, 0.45);
    }
}

.mk-region-badge {
    font-size: 0.72rem;
    font-weight: 600;
    background: rgba(92, 221, 139, 0.14);
    color: #146c43;
    border: 1px solid rgba(92, 221, 139, 0.35);

    .dark & {
        background: rgba(92, 221, 139, 0.12);
        color: $highlight;
        border-color: rgba(92, 221, 139, 0.32);
    }
}

.uptime-badge {
    font-size: 0.78rem;
}

.uptime-badge-normal {
    background: rgba(108, 117, 125, 0.14);
    color: #343a40;
    border: 1px solid rgba(108, 117, 125, 0.25);

    .dark & {
        background: $dark-bg;
        color: $dark-font-color;
        border-color: $dark-border-color;
    }
}

.uptime-badge-down {
    background: rgba(220, 53, 69, 0.16);
    color: #dc3545;
    border: 1px solid rgba(220, 53, 69, 0.35);

    .dark & {
        background: rgba(220, 53, 69, 0.22);
        color: #ff808b;
        border-color: rgba(220, 53, 69, 0.45);
    }
}

@media (max-width: 768px) {
    .status-map-card :deep(#leaflet-map) {
        height: 55vh !important;
        min-height: 340px !important;
        max-height: 520px !important;
    }

    .status-refresh-btn,
    .region-pill {
        min-height: 44px;
    }
}
</style>
