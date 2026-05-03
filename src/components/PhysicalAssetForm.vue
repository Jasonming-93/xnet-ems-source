<template>
    <div class="my-3 xnet-physical-asset-form">
        <div class="row g-3">
            <!-- Geo Coordinates -->
            <div class="col-12">
                <label class="form-label">{{ $t("geoCoordinates") }}</label>
                <div class="row g-2 align-items-center">
                    <div class="col">
                        <div class="input-group">
                            <span class="input-group-text">{{ $t("latitude") }}</span>
                            <input
                                id="latitude"
                                v-model.number="localMonitor.latitude"
                                type="number"
                                class="form-control"
                                :placeholder="$t('latitude')"
                                step="any"
                                min="-90"
                                max="90"
                            />
                        </div>
                    </div>
                    <div class="col">
                        <div class="input-group">
                            <span class="input-group-text">{{ $t("longitude") }}</span>
                            <input
                                id="longitude"
                                v-model.number="localMonitor.longitude"
                                type="number"
                                class="form-control"
                                :placeholder="$t('longitude')"
                                step="any"
                                min="-180"
                                max="180"
                            />
                        </div>
                    </div>
                    <div class="col-auto">
                        <button
                            id="btn-geolocate"
                            type="button"
                            class="btn btn-outline-primary px-3"
                            :disabled="geolocating"
                            :title="geolocating ? $t('Loading') : $t('autoLocate')"
                            @click="autoLocate"
                        >
                            <span v-if="geolocating" class="spinner-border spinner-border-sm" role="status"></span>
                            <font-awesome-icon v-else icon="map-marked-alt" />
                        </button>
                    </div>
                </div>
                <div v-if="geoError" class="form-text text-danger mt-1">{{ geoError }}</div>
                <div class="form-text mt-1">{{ $t("autoLocateDesc") }}</div>
            </div>

            <!-- MAC Address -->
            <div class="col-md-6">
                <label for="mac-address" class="form-label">{{ $t("macAddress") }}</label>
                <input
                    id="mac-address"
                    v-model="localMonitor.macAddress"
                    type="text"
                    class="form-control"
                    :placeholder="$t('macAddress')"
                />
            </div>

            <!-- Physical Status -->
            <div class="col-md-6">
                <label for="physical-status" class="form-label">{{ $t("physicalStatus") }}</label>
                <select
                    id="physical-status"
                    v-model="localMonitor.physicalStatus"
                    class="form-select"
                >
                    <option :value="null">— {{ $t("None") }} —</option>
                    <option value="pending-deploy">{{ $t("statusPendingDeploy") }}</option>
                    <option value="normal">{{ $t("statusNormal") }}</option>
                    <option value="fault">{{ $t("statusFault") }}</option>
                </select>
            </div>

            <!-- 设备物理角色 -->
            <div class="col-md-6 mt-3">
                <label class="form-label">{{ $t('device_role') }}</label>
                <select v-model="localMonitor.device_role" class="form-select">
                    <option value="standard">{{ $t('role_standard') }}</option>
                    <option value="pppoe_onu">{{ $t('role_pppoe_onu') }}</option>
                    <option value="power_node">{{ $t('role_power_node') }}</option>
                    <option value="ats_power_node">{{ $t('role_ats_power_node') }}</option>
                    <option value="standard_switch">{{ $t('role_standard_switch') }}</option>
                    <option value="router">{{ $t('role_router') }}</option>
                    <option value="starlink">{{ $t('role_starlink') }}</option>
                </select>
            </div>
            <!-- PPPoE 用户名：仅当角色为 pppoe_onu 时显示 -->
            <div class="col-md-6 mt-3">
                <template v-if="localMonitor.device_role === 'pppoe_onu'">
                    <label for="pppoe-username" class="form-label">{{ $t('pppoe_username') }}</label>
                    <input
                        id="pppoe-username"
                        v-model="localMonitor.pppoe_username"
                        type="text"
                        class="form-control"
                        :placeholder="$t('pppoe_username')"
                    />
                </template>
            </div>

            <!-- 上游数据节点 -->
            <div class="col-md-6 mt-3">
                <label class="form-label">{{ $t('upstream_data_node') }}</label>
                <select v-model="localMonitor.upstream_data_id" class="form-select">
                    <option :value="null">{{ $t('no_upstream_node') }}</option>
                    <option v-for="m in $root.monitorList" :key="m.id" :value="m.id">{{ m.name }}</option>
                </select>
            </div>

            <!-- 数据线缆规格 -->
            <div class="col-md-6 mt-3">
                <label class="form-label">{{ $t('data_cable_spec') }}</label>
                <input
                    v-model="localMonitor.data_cable_type"
                    type="text"
                    class="form-control"
                    list="dataCableTypes"
                    :placeholder="$t('select_or_input_spec')"
                />
                <datalist id="dataCableTypes">
                    <option :value="$t('optics_2_core')"></option>
                    <option :value="$t('optics_4_core')"></option>
                    <option :value="$t('eth_8_core')"></option>
                    <option :value="$t('hybrid_4p_4e')"></option>
                    <option :value="$t('hybrid_optic_power')"></option>
                </datalist>
            </div>

            <!-- 外接供电节点 -->
            <div class="col-md-6 mt-3">
                <label class="form-label">{{ $t('upstream_power_node') }}</label>
                <select v-model="localMonitor.upstream_power_id" class="form-select">
                    <option :value="null">{{ $t('no_upstream_power') }}</option>
                    <option v-for="m in $root.monitorList" :key="m.id" :value="m.id">{{ m.name }}</option>
                </select>
            </div>

            <!-- 电源线缆规格 -->
            <div class="col-md-6 mt-3">
                <label class="form-label">{{ $t('power_cable_spec') }}</label>
                <input
                    v-model="localMonitor.power_cable_type"
                    type="text"
                    class="form-control"
                    list="powerCableTypes"
                    :placeholder="$t('select_or_input_spec')"
                />
                <datalist id="powerCableTypes">
                    <option :value="$t('power_2_core')"></option>
                    <option :value="$t('power_4_core')"></option>
                </datalist>
            </div>
        </div>
    </div>
</template>

<script>
export default {
    name: "PhysicalAssetForm",
    props: {
        modelValue: {
            type: Object,
            required: true,
        },
    },
    emits: ["update:modelValue"],
    data() {
        return {
            geolocating: false,
            geoError: null,
        };
    },
    computed: {
        // 使用 computed 结合 get/set 拦截 v-model
        localMonitor: {
            get() {
                return this.modelValue;
            },
            set(value) {
                this.$emit("update:modelValue", value);
            },
        },
    },
    methods: {
        /**
         * 一键定位：调用浏览器 Geolocation API 自动填充经纬度，失败时自动降级到 IP 定位
         * @returns {void}
         */
        async autoLocate() {
            this.geolocating = true;
            this.geoError = null;

            try {
                if (!navigator || !navigator.geolocation) {
                    this.geoError = this.$t("geo_error_no_api");
                    this.geolocating = false;
                    return;
                }

                navigator.geolocation.getCurrentPosition(
                    (position) => {
                        this.localMonitor.latitude = parseFloat(position.coords.latitude.toFixed(8));
                        this.localMonitor.longitude = parseFloat(position.coords.longitude.toFixed(8));
                        this.geoError = null;
                        this.geolocating = false;
                    },
                    (err) => {
                        this.geolocating = false;
                        if (err.code === 1) {
                            this.geoError = this.$t("geo_error_permission_denied");
                        } else if (err.code === 2) {
                            this.geoError = this.$t("geo_error_position_unavailable");
                        } else if (err.code === 3) {
                            this.geoError = this.$t("geo_error_timeout");
                        } else {
                            this.geoError = this.$t("geo_error_unknown") + ` (${err.message})`;
                        }
                    },
                    { timeout: 10000, enableHighAccuracy: true, maximumAge: 0 }
                );
            } catch (err) {
                this.geolocating = false;
                this.geoError = this.$t("geo_error_unknown") + ` (${err.message})`;
            }
        },
    },
};
</script>

<style scoped>
.xnet-physical-asset-form {
    padding: 1rem;
    background: rgba(var(--bs-primary-rgb), 0.03);
    border-radius: 8px;
    border: 1px dashed rgba(var(--bs-primary-rgb), 0.3);
}
</style>
