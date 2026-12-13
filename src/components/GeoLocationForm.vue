<template>
    <!-- Geo Coordinates (地理坐标) -->
    <div class="row g-3 xnet-geo-location-form mt-1">
        <div class="col-12">
            <div class="d-flex align-items-center mb-2 justify-content-start geo-header-row" :class="{ 'geo-header-indented': !compact }">
                <label class="form-label mb-0 me-2">{{ $t("geoCoordinates") }}</label>
                <button
                    :id="idPrefix + 'btn-geolocate'"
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
            <!-- Address Search → Coordinates -->
            <div class="mb-2">
                <div class="input-group input-group-sm">
                    <input
                        :id="idPrefix + 'geo-address-search'"
                        v-model="addressQuery"
                        type="text"
                        class="form-control"
                        :placeholder="$t('geoAddressSearchPlaceholder')"
                        @keydown.enter.prevent="searchAddress"
                    />
                    <button
                        :id="idPrefix + 'btn-geo-search'"
                        type="button"
                        class="btn btn-outline-secondary"
                        :disabled="searchingAddress || !addressQuery.trim()"
                        @click="searchAddress"
                    >
                        <span v-if="searchingAddress" class="spinner-border spinner-border-sm" role="status"></span>
                        <template v-else>
                            <font-awesome-icon icon="search" class="me-1" />{{ $t("geoSearchBtn") }}
                        </template>
                    </button>
                </div>
                <div v-if="searchResults.length > 0" class="list-group mt-1 shadow-sm geo-search-results">
                    <button
                        v-for="(item, idx) in searchResults"
                        :key="idx"
                        type="button"
                        class="list-group-item list-group-item-action py-1 px-2 small text-start"
                        @click="selectSearchResult(item)"
                    >
                        <div class="fw-semibold text-truncate">{{ item.display_name }}</div>
                        <div class="text-muted" style="font-size: 11px;">{{ item.lat }}, {{ item.lon }}</div>
                    </button>
                </div>
            </div>
            <div class="row g-2 align-items-center">
                <div class="col-12 col-sm-6">
                    <div class="input-group">
                        <span class="input-group-text">{{ $t("latitude") }}</span>
                        <input
                            :id="idPrefix + 'latitude'"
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
                <div class="col-12 col-sm-6">
                    <div class="input-group">
                        <span class="input-group-text">{{ $t("longitude") }}</span>
                        <input
                            :id="idPrefix + 'longitude'"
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
        idPrefix: {
            type: String,
            default: "",
        },
        compact: {
            type: Boolean,
            default: false,
        },
    },
    emits: ["update:modelValue"],
    data() {
        return {
            geolocating: false,
            geoError: null,
            geoWarn: false,
            addressQuery: "",
            searchingAddress: false,
            searchResults: [],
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
        async searchAddress() {
            const q = (this.addressQuery || "").trim();
            if (!q) {
                return;
            }
            this.geoError = null;
            this.geoWarn = false;
            this.searchResults = [];

            // Direct "lat, lng" pair shortcut (works offline without network)
            const coordMatch = q.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
            if (coordMatch) {
                const lat = Number(coordMatch[1]);
                const lng = Number(coordMatch[2]);
                if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
                    this.localMonitor.latitude = parseFloat(lat.toFixed(6));
                    this.localMonitor.longitude = parseFloat(lng.toFixed(6));
                    return;
                }
            }

            this.searchingAddress = true;
            try {
                const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`;
                const resp = await fetch(url, {
                    headers: { "Accept": "application/json" },
                    signal: AbortSignal.timeout(8000),
                });
                if (!resp.ok) {
                    throw new Error(`HTTP ${resp.status}`);
                }
                const list = await resp.json();
                if (!Array.isArray(list) || list.length === 0) {
                    this.geoWarn = true;
                    this.geoError = this.$t("geoNoResults");
                    return;
                }
                if (list.length === 1) {
                    this.selectSearchResult(list[0]);
                } else {
                    this.searchResults = list;
                }
            } catch (_) {
                this.geoWarn = false;
                this.geoError = this.$t("geoSearchFailed");
            } finally {
                this.searchingAddress = false;
            }
        },
        selectSearchResult(item) {
            const lat = Number(item.lat);
            const lng = Number(item.lon);
            if (Number.isFinite(lat) && Number.isFinite(lng)) {
                this.localMonitor.latitude = parseFloat(lat.toFixed(6));
                this.localMonitor.longitude = parseFloat(lng.toFixed(6));
            }
            this.searchResults = [];
            this.geoError = null;
            this.geoWarn = false;
        },
    },
};
</script>

<style scoped>
.geo-header-indented {
    padding-left: 15%;
}

@media (max-width: 767.98px) {
    .geo-header-indented {
        padding-left: 0;
    }
}

.geo-search-results {
    max-height: 180px;
    overflow-y: auto;
}
</style>
