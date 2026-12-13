<template>
    <div class="row g-3 xnet-topology-form">
        <!-- 区域过滤 + IP 尾号快速搜索（仅筛选候选上游，保持人工选择） -->
        <div class="col-12 mt-3">
            <div class="topo-filter-bar row g-2 align-items-end">
                <div class="col-12 col-md-5">
                    <label for="topo-region-filter" class="form-label form-label-sm mb-1 text-muted">
                        {{ $t("topo_upstream_region_filter") }}
                    </label>
                    <select
                        id="topo-region-filter"
                        v-model="selectedRegion"
                        class="form-select form-select-sm"
                        @change="userTouchedRegion = true"
                    >
                        <option value="">{{ $t("inv_all_regions") }}</option>
                        <option v-for="r in availableRegions" :key="r" :value="r">
                            {{ r }}
                        </option>
                    </select>
                </div>
                <div class="col-12 col-md-7">
                    <label for="topo-ip-search" class="form-label form-label-sm mb-1 text-muted">
                        {{ $t("topo_upstream_search_label") }}
                    </label>
                    <div class="input-group input-group-sm">
                        <input
                            id="topo-ip-search"
                            v-model="searchQuery"
                            type="text"
                            class="form-control"
                            :placeholder="$t('topo_upstream_search_placeholder')"
                            autocomplete="off"
                        />
                        <button
                            v-if="searchQuery"
                            type="button"
                            class="btn btn-outline-secondary"
                            :title="$t('Clear')"
                            @click="searchQuery = ''"
                        >
                            <font-awesome-icon icon="times" />
                        </button>
                    </div>
                </div>
            </div>
        </div>

        <!-- 上游数据节点 -->
        <div class="col-12 col-md-6 mt-2">
            <label for="upstream-data-select" class="form-label w-100 text-md-center">
                {{ $t("upstream_data_node") }}
            </label>
            <select
                id="upstream-data-select"
                v-model="localMonitor.upstream_data_id"
                class="form-select"
                @change="onUpstreamDataChanged"
            >
                <option :value="null">-- {{ $t("no_upstream_node") }} --</option>
                <optgroup v-if="dataCandidates.mikrotikRoots.length > 0" :label="$t('topo_group_mikrotik_roots')">
                    <option v-for="m in dataCandidates.mikrotikRoots" :key="'mk-d-' + m.id" :value="m.id">
                        🌐 {{ m.name }}{{ m._region ? ` (${m._region})` : "" }}
                    </option>
                </optgroup>
                <template v-for="(monitors, groupKey) in dataCandidates.devicesByRegion" :key="'dg-' + groupKey">
                    <optgroup :label="groupKey === '__UNGROUPED__' ? $t('Ungrouped') : groupKey">
                        <option v-for="m in monitors" :key="'dev-d-' + m.id" :value="m.id">
                            {{ m.name }}
                        </option>
                    </optgroup>
                </template>
            </select>
        </div>

        <!-- 数据线缆规格（默认 4芯网线） -->
        <div class="col-12 col-md-6 mt-2">
            <label for="data-cable-select" class="form-label w-100 text-md-center">
                {{ $t("data_cable_spec") }}
            </label>
            <select id="data-cable-select" v-model="localMonitor.data_cable_type" class="form-select">
                <option :value="null">-- {{ $t("not_configured") }} --</option>
                <option v-for="key in DATA_CABLE_TYPES" :key="key" :value="key">
                    {{ $t(key) }}
                </option>
            </select>
        </div>

        <!-- 外接供电节点 -->
        <div class="col-12 col-md-6 mt-2">
            <label for="upstream-power-select" class="form-label w-100 text-md-center">
                {{ $t("upstream_power_node") }}
            </label>
            <select
                id="upstream-power-select"
                v-model="localMonitor.upstream_power_id"
                class="form-select"
                @change="onUpstreamPowerChanged"
            >
                <option :value="null">-- {{ $t("no_upstream_power") }} --</option>
                <optgroup v-if="powerCandidates.mikrotikRoots.length > 0" :label="$t('topo_group_mikrotik_roots')">
                    <option v-for="m in powerCandidates.mikrotikRoots" :key="'mk-p-' + m.id" :value="m.id">
                        🌐 {{ m.name }}{{ m._region ? ` (${m._region})` : "" }}
                    </option>
                </optgroup>
                <template v-for="(monitors, groupKey) in powerCandidates.devicesByRegion" :key="'pg-' + groupKey">
                    <optgroup :label="groupKey === '__UNGROUPED__' ? $t('Ungrouped') : groupKey">
                        <option v-for="m in monitors" :key="'dev-p-' + m.id" :value="m.id">
                            {{ m.name }}
                        </option>
                    </optgroup>
                </template>
            </select>
        </div>

        <!-- 电源线缆规格（默认 4芯电源线） -->
        <div class="col-12 col-md-6 mt-2">
            <label for="power-cable-select" class="form-label w-100 text-md-center">
                {{ $t("power_cable_spec") }}
            </label>
            <select id="power-cable-select" v-model="localMonitor.power_cable_type" class="form-select">
                <option :value="null">-- {{ $t("not_configured") }} --</option>
                <option v-for="key in POWER_CABLE_TYPES" :key="key" :value="key">
                    {{ $t(key) }}
                </option>
            </select>
        </div>
    </div>
</template>

<script>
import {
    DATA_CABLE_TYPES,
    POWER_CABLE_TYPES,
    DEFAULT_DATA_CABLE_TYPE,
    DEFAULT_POWER_CABLE_TYPE,
} from "../constants/cableTypes.js";
import {
    resolveMonitorRegion,
    buildUpstreamCandidates,
} from "../utils/topologySelectorHelpers.js";

export default {
    name: "TopologyRelationForm",
    props: {
        modelValue: {
            type: Object,
            required: true,
        },
        monitorList: {
            type: Object,
            required: true,
            default: () => ({}),
        },
    },
    emits: ["update:modelValue"],
    data() {
        return {
            DATA_CABLE_TYPES,
            POWER_CABLE_TYPES,
            selectedRegion: "",
            searchQuery: "",
            userTouchedRegion: false,
        };
    },
    computed: {
        localMonitor: {
            get() {
                return this.modelValue;
            },
            set(value) {
                this.$emit("update:modelValue", value);
            },
        },
        detectedRegion() {
            return resolveMonitorRegion(this.localMonitor, this.monitorList);
        },
        dataCandidates() {
            return buildUpstreamCandidates({
                monitorList: this.monitorList,
                currentMonitor: this.localMonitor,
                selectedRegion: this.selectedRegion,
                searchQuery: this.searchQuery,
                selectedId: this.localMonitor?.upstream_data_id ?? null,
            });
        },
        powerCandidates() {
            return buildUpstreamCandidates({
                monitorList: this.monitorList,
                currentMonitor: this.localMonitor,
                selectedRegion: this.selectedRegion,
                searchQuery: this.searchQuery,
                selectedId: this.localMonitor?.upstream_power_id ?? null,
            });
        },
        availableRegions() {
            return this.dataCandidates.availableRegions;
        },
    },
    watch: {
        detectedRegion: {
            immediate: true,
            handler(newRegion) {
                if (!this.userTouchedRegion && newRegion) {
                    this.selectedRegion = newRegion;
                }
            },
        },
    },
    methods: {
        onUpstreamDataChanged() {
            if (this.localMonitor.upstream_data_id && !this.localMonitor.data_cable_type) {
                this.localMonitor.data_cable_type = DEFAULT_DATA_CABLE_TYPE;
            }
        },
        onUpstreamPowerChanged() {
            if (this.localMonitor.upstream_power_id && !this.localMonitor.power_cable_type) {
                this.localMonitor.power_cable_type = DEFAULT_POWER_CABLE_TYPE;
            }
        },
    },
};
</script>

<style scoped>
.topo-filter-bar {
    padding: 8px 10px;
    border-radius: 8px;
    background: rgba(var(--bs-primary-rgb, 92, 221, 139), 0.05);
    border: 1px dashed rgba(var(--bs-primary-rgb, 92, 221, 139), 0.25);
}
</style>
