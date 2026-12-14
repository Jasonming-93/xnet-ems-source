<template>
    <div class="internal-status-page container-fluid px-2 px-md-3 pb-4">
        <!-- Header & Summary -->
        <div class="status-header d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
            <div>
                <h1 class="h4 mb-1 fw-bold">{{ pageTitle }}</h1>
                <div class="d-flex flex-wrap align-items-center gap-2 small">
                    <span class="badge bg-success-subtle text-success-emphasis border">
                        {{ $t("Up") }}: {{ summary.up }}
                    </span>
                    <span
                        class="badge border"
                        :class="summary.down > 0 ? 'bg-danger text-white' : 'bg-secondary-subtle text-secondary-emphasis'"
                    >
                        {{ $t("Down") }}: {{ summary.down }}
                    </span>
                    <span class="badge bg-light text-dark border">
                        {{ $t("Total") }}: {{ summary.total }}
                    </span>
                </div>
            </div>

            <button
                type="button"
                class="btn btn-outline-secondary btn-sm status-refresh-btn"
                :disabled="loading"
                @click="loadStatusData"
            >
                <font-awesome-icon :icon="loading ? 'spinner' : 'sync'" :spin="loading" class="me-1" />
                {{ $t("Refresh") }}
            </button>
        </div>

        <!-- Region Filter Pills (Horizontal scroll on mobile, never squished) -->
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

        <!-- Map Card (Mobile-first generous height, never crowded with region list) -->
        <div class="shadow-box status-map-card mb-4 p-2 p-md-3">
            <GeoMap :monitors="filteredMapMonitors" />
        </div>

        <!-- Region Groups & Devices (Click any device -> Device Details) -->
        <div v-if="loading && regionGroups.length === 0" class="text-center py-5 text-muted">
            <font-awesome-icon icon="spinner" spin size="2x" />
        </div>

        <div v-else-if="visibleRegionGroups.length === 0" class="shadow-box p-4 text-center text-muted">
            {{ $t("No Monitors") }}
        </div>

        <div v-else class="region-groups-stack">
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
                        <span class="badge bg-success-subtle text-success-emphasis border">
                            {{ group.upCount }} / {{ group.monitors.length }}
                        </span>
                    </div>
                </button>

                <div v-show="!isGroupCollapsed(group.name)" class="region-device-list">
                    <router-link
                        v-for="mon in group.monitors"
                        :key="mon.id"
                        :to="'/dashboard/' + mon.id"
                        class="device-row"
                    >
                        <div class="d-flex align-items-center gap-2 min-w-0">
                            <span class="status-dot" :class="statusDotClass(mon.status)"></span>
                            <div class="min-w-0">
                                <div class="device-name text-truncate">{{ mon.name }}</div>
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
                            <font-awesome-icon icon="angle-right" class="text-muted ms-1" />
                        </div>
                    </router-link>
                </div>
            </div>
        </div>
    </div>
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

    data() {
        return {
            slug: "xnet",
            loading: false,
            pageTitle: "X NET",
            publicGroupList: [],
            publicHeartbeatList: {},
            publicUptimeList: {},
            selectedRegion: "ALL",
            collapsedGroups: {},
            pollTimer: null,
        };
    },

    computed: {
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

        regionGroups() {
            const groups = [];
            const rootMonitors = this.$root.monitorList || {};
            const rootLastHb = this.$root.lastHeartbeatList || {};
            const rootUptime = this.$root.uptimeList || {};

            for (const g of (this.publicGroupList || [])) {
                const monitors = (g.monitorList || []).filter((item) => {
                    const liveMon = rootMonitors[item.id] || item;
                    return liveMon.device_role !== "pppoe_customer" && liveMon.role !== "pppoe_customer";
                }).map((item) => {
                    const id = item.id;
                    const liveMon = rootMonitors[id] || item;
                    const liveBeat = rootLastHb[id] || this.publicLastHeartbeatList[id] || null;
                    const status = liveBeat ? Number(liveBeat.status) : null;
                    const rawUptime = rootUptime[`${id}_24`] ?? this.publicUptimeList[`${id}_24`];
                    const uptime24 = rawUptime != null ? (Number(rawUptime) * 100).toFixed(1) : null;
                    return {
                        id,
                        name: liveMon.name || item.name || `#${id}`,
                        subLabel: liveMon.hostname && liveMon.hostname !== liveMon.name ? liveMon.hostname : "",
                        status,
                        uptime24,
                    };
                });

                // Offline / Down devices first so operators spot faults immediately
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
                    this.pageTitle = res.data.config?.title || "X NET";
                    this.publicGroupList = Array.isArray(res.data.publicGroupList) ? res.data.publicGroupList : [];
                }
                await this.loadHeartbeats();
            } catch (e) {
                if (e?.response?.status !== 401) {
                    console.warn("[StatusPage] Failed to load status data:", e.message);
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
            this.collapsedGroups[name] = !this.collapsedGroups[name];
        },

        isGroupCollapsed(name) {
            return Boolean(this.collapsedGroups[name]);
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
            if (status === 0) return "bg-danger-subtle text-danger-emphasis";
            return "bg-light text-dark border";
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
.internal-status-page {
    max-width: 1400px;
    margin: 0 auto;
}

.status-refresh-btn {
    min-height: 40px;
}

.region-pills {
    display: flex;
    gap: 8px;
    overflow-x: auto;
    padding-bottom: 4px;
    -webkit-overflow-scrolling: touch;
}

.region-pill {
    flex: 0 0 auto;
    min-height: 40px;
    padding: 6px 14px;
    border-radius: 999px;
    border: 1px solid rgba(128, 128, 128, 0.3);
    background: var(--bs-body-bg);
    color: var(--bs-body-color);
    font-size: 0.9rem;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;

    &.active {
        background: #0d6efd;
        border-color: #0d6efd;
        color: #fff;
    }

    .pill-count {
        font-size: 0.8rem;
        opacity: 0.85;
    }

    .pill-down {
        font-weight: 700;
    }
}

.status-map-card {
    border-radius: 12px;
    overflow: hidden;
}

.region-card {
    border-radius: 12px;
    overflow: hidden;
    padding: 0;
}

.region-card-header {
    background: transparent;
    border: none;
    padding: 14px 16px;
    min-height: 52px;
    color: inherit;
    cursor: pointer;
    border-bottom: 1px solid rgba(128, 128, 128, 0.15);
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
    padding: 12px 16px;
    min-height: 52px;
    text-decoration: none;
    color: inherit;
    border-bottom: 1px solid rgba(128, 128, 128, 0.1);
    transition: background-color 0.12s ease;

    &:last-child {
        border-bottom: none;
    }

    &:hover,
    &:active {
        background: rgba(13, 110, 253, 0.06);
    }
}

.status-dot {
    width: 11px;
    height: 11px;
    border-radius: 50%;
    flex-shrink: 0;

    &.dot-up {
        background: #198754;
    }

    &.dot-down {
        background: #dc3545;
    }

    &.dot-pending {
        background: #ffc107;
    }

    &.dot-unknown {
        background: #6c757d;
    }
}

.device-name {
    font-weight: 600;
    font-size: 0.95rem;
}

.uptime-badge {
    font-size: 0.78rem;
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
