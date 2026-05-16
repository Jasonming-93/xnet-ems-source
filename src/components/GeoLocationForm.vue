<template>
    <!-- Geo Coordinates (地理坐标) -->
    <div class="row g-3 xnet-geo-location-form mt-1">
        <div class="col-12">
            <div class="d-flex align-items-center mb-2 justify-content-start" style="padding-left: 15%;">
                <label class="form-label mb-0 me-2">{{ $t("geoCoordinates") }}</label>
                <button
                    id="btn-geolocate"
                    type="button"
                    class="btn btn-outline-primary btn-sm px-2"
                    :disabled="geolocating"
                    :title="geolocating ? $t('Loading') : $t('autoLocate')"
                    @click="autoLocate"
                >
                    <span v-if="geolocating" class="spinner-border spinner-border-sm" role="status"></span>
                    <font-awesome-icon v-else icon="map-marked-alt" />
                </button>
            </div>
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
            </div>
            <div v-if="geoError" :class="['form-text', 'mt-1', 'text-center', geoWarn ? 'text-warning' : 'text-danger']" style="white-space:pre-line;">{{ geoError }}</div>
            <div class="form-text mt-1 text-center">{{ $t("autoLocateDesc") }}</div>
        </div>
    </div>
</template>

<script>
export default {
    name: "GeoLocationForm",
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
            geoWarn: false,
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
    },
    methods: {
        async autoLocate() {
            this.geolocating = true;
            this.geoError    = null;
            this.geoWarn     = false;

            if (!navigator || !navigator.geolocation) {
                await this._fallbackIpLocate(0);
                return;
            }

            navigator.geolocation.getCurrentPosition(
                (position) => {
                    if (!this.geolocating) return;
                    this.localMonitor.latitude  = parseFloat(position.coords.latitude.toFixed(8));
                    this.localMonitor.longitude = parseFloat(position.coords.longitude.toFixed(8));
                    this.geoError    = null;
                    this.geoWarn     = false;
                    this.geolocating = false;
                },
                (err) => {
                    if (!this.geolocating) return;
                    this._fallbackIpLocate(err.code);
                },
                { timeout: 8000, enableHighAccuracy: false, maximumAge: 0 }
            );
        },
        async _fallbackIpLocate(gpsErrCode) {
            try {
                const resp = await fetch("https://ipapi.co/json/", { signal: AbortSignal.timeout(7000) });
                if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                const data = await resp.json();
                if (!data.latitude || !data.longitude) throw new Error("no coords");

                this.localMonitor.latitude  = parseFloat(parseFloat(data.latitude).toFixed(5));
                this.localMonitor.longitude = parseFloat(parseFloat(data.longitude).toFixed(5));
                this.geoWarn  = true;
                this.geoError = `⚠️ GPS 不可用，已用 IP 粗定位（${data.city || '未知城市'}，精度约10km）——请手动微调坐标。`;
            } catch (_) {
                const msgMap = {
                    1: this.$t("geo_error_permission_denied"),
                    2: this.$t("geo_error_position_unavailable"),
                    3: this.$t("geo_error_timeout"),
                };
                this.geoError = (msgMap[gpsErrCode] || this.$t("geo_error_unknown"))
                    + "\nmacOS：系统设置 → 隐私与安全性 → 定位服务 → 开启 Chrome";
                this.geoWarn  = false;
            } finally {
                this.geolocating = false;
            }
        },
    },
};
</script>
