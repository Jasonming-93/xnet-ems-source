<template>
    <div>
        <p v-if="!$root.isAdmin && !$root.canManageOfflineDefaults" class="form-text text-muted small my-2">
            <font-awesome-icon icon="lock" class="me-1" />
            {{ $t("employeeAdminOnly") }}
        </p>
        <form v-else class="my-4" autocomplete="off" @submit.prevent="saveGeneral">
            <template v-if="$root.isAdmin">
            <!-- Client side Timezone -->
            <div class="mb-4">
                <label for="timezone" class="form-label">
                    {{ $t("Display Timezone") }}
                </label>
                <select id="timezone" v-model="$root.userTimezone" class="form-select">
                    <option value="auto">{{ $t("Auto") }}: {{ guessTimezone }}</option>
                    <option v-for="(timezone, index) in timezoneList" :key="index" :value="timezone.value">
                        {{ timezone.name }}
                    </option>
                </select>
            </div>

            <!-- Server Timezone -->
            <div class="mb-4">
                <label for="serverTimezone" class="form-label">
                    {{ $t("Server Timezone") }}
                </label>
                <select id="serverTimezone" v-model="settings.serverTimezone" class="form-select">
                    <option value="UTC">UTC</option>
                    <option v-for="(timezone, index) in timezoneList" :key="index" :value="timezone.value">
                        {{ timezone.name }}
                    </option>
                </select>
            </div>

            <!-- Search Engine -->
            <div class="mb-4">
                <label class="form-label">
                    {{ $t("Search Engine Visibility") }}
                </label>

                <div class="form-check">
                    <input
                        id="searchEngineIndexYes"
                        v-model="settings.searchEngineIndex"
                        class="form-check-input"
                        type="radio"
                        name="searchEngineIndex"
                        :value="true"
                        required
                    />
                    <label class="form-check-label" for="searchEngineIndexYes">
                        {{ $t("Allow indexing") }}
                    </label>
                </div>
                <div class="form-check">
                    <input
                        id="searchEngineIndexNo"
                        v-model="settings.searchEngineIndex"
                        class="form-check-input"
                        type="radio"
                        name="searchEngineIndex"
                        :value="false"
                        required
                    />
                    <label class="form-check-label" for="searchEngineIndexNo">
                        {{ $t("Discourage search engines from indexing site") }}
                    </label>
                </div>
            </div>

            <!-- Entry Page -->
            <div class="mb-4">
                <label class="form-label">{{ $t("Entry Page") }}</label>

                <div class="form-check">
                    <input
                        id="entryPageDashboard"
                        v-model="settings.entryPage"
                        class="form-check-input"
                        type="radio"
                        name="entryPage"
                        value="dashboard"
                        required
                    />
                    <label class="form-check-label" for="entryPageDashboard">
                        {{ $t("Dashboard") }}
                    </label>
                </div>

                <div v-for="statusPage in $root.statusPageList" :key="statusPage.id" class="form-check">
                    <input
                        :id="'status-page-' + statusPage.id"
                        v-model="settings.entryPage"
                        class="form-check-input"
                        type="radio"
                        name="entryPage"
                        :value="'statusPage-' + statusPage.slug"
                        required
                    />
                    <label class="form-check-label" :for="'status-page-' + statusPage.id">
                        {{ $t("Status Page") }} - {{ statusPage.title }}
                    </label>
                </div>
            </div>

            <!-- Primary Base URL -->
            <div class="mb-4">
                <label class="form-label" for="primaryBaseURL">
                    {{ $t("Primary Base URL") }}
                </label>

                <div class="input-group mb-3">
                    <input
                        id="primaryBaseURL"
                        v-model="settings.primaryBaseURL"
                        class="form-control"
                        name="primaryBaseURL"
                        placeholder="https://"
                        pattern="https?://.+"
                        autocomplete="new-password"
                    />
                    <button class="btn btn-outline-primary" type="button" @click="autoGetPrimaryBaseURL">
                        {{ $t("Auto Get") }}
                    </button>
                </div>

                <div class="form-text"></div>
            </div>
            <hr class="my-4" />
            </template>

            <!-- X-NET ONU Offline Threshold Settings -->
            <div class="mb-4">
                <h5 class="mb-2">{{ $t("xnet_stale_settings_title") }}</h5>
                <div class="form-text mb-3">
                    {{ $t("xnet_stale_settings_desc") }}
                </div>

                <div class="mb-3">
                    <label class="form-label" for="xnetStaleDefaultSeconds">
                        {{ $t("xnet_stale_default_seconds_label") }}
                    </label>
                    <input
                        id="xnetStaleDefaultSeconds"
                        v-model.number="settings.xnetStaleDefaultSeconds"
                        type="number"
                        class="form-control"
                        min="30"
                        max="86400"
                        step="1"
                        :disabled="!$root.canWrite"
                        required
                    />
                    <div class="form-text">
                        {{ $t("xnet_stale_default_seconds_help") }}
                    </div>
                </div>

                <div class="mb-2">
                    <label class="form-label">
                        {{ $t("xnet_stale_region_overrides_label") }}
                    </label>
                    <div
                        v-for="(row, idx) in regionOverrideRows"
                        :key="idx"
                        class="d-flex flex-wrap flex-sm-nowrap gap-2 align-items-center mb-2"
                    >
                        <input
                            v-model="row.region"
                            type="text"
                            class="form-control"
                            :placeholder="$t('xnet_stale_region_placeholder')"
                            :disabled="!$root.canWrite"
                            @input="syncRegionOverridesToSettings"
                        />
                        <div class="input-group" style="max-width: 180px;">
                            <input
                                v-model.number="row.seconds"
                                type="number"
                                class="form-control"
                                min="30"
                                max="86400"
                                step="1"
                                :disabled="!$root.canWrite"
                                @input="syncRegionOverridesToSettings"
                            />
                            <span class="input-group-text">{{ $t("xnet_stale_unit_sec") }}</span>
                        </div>
                        <button
                            v-if="$root.canWrite"
                            type="button"
                            class="btn btn-outline-danger"
                            style="min-width: 44px; min-height: 44px;"
                            :title="$t('Delete')"
                            @click="removeRegionOverrideRow(idx)"
                        >
                            &times;
                        </button>
                    </div>

                    <button
                        v-if="$root.canWrite"
                        type="button"
                        class="btn btn-outline-primary btn-sm mt-1"
                        style="min-height: 40px;"
                        @click="addRegionOverrideRow"
                    >
                        + {{ $t("xnet_stale_add_region_btn") }}
                    </button>
                </div>
            </div>

            <!-- Save Button -->
            <div v-if="$root.canWrite">
                <button class="btn btn-primary" type="submit">
                    {{ $t("Save") }}
                </button>
            </div>
        </form>
    </div>
</template>

<script>
import HiddenInput from "../../components/HiddenInput.vue";
import dayjs from "dayjs";
import { timezoneList } from "../../util-frontend";

export default {
    components: {
        HiddenInput,
    },

    data() {
        return {
            timezoneList: timezoneList(),
            regionOverrideRows: [],
        };
    },

    watch: {
        settingsLoaded: {
            immediate: true,
            handler(loaded) {
                if (loaded) {
                    this.initRegionOverrideRows();
                }
            },
        },
    },

    computed: {
        settings() {
            return this.$parent.$parent.$parent.settings;
        },
        saveSettings() {
            return this.$parent.$parent.$parent.saveSettings;
        },
        settingsLoaded() {
            return this.$parent.$parent.$parent.settingsLoaded;
        },
        guessTimezone() {
            return dayjs.tz.guess();
        },
    },

    methods: {
        initRegionOverrideRows() {
            if (this.settings.xnetStaleDefaultSeconds == null) {
                this.settings.xnetStaleDefaultSeconds = 660;
            }
            const raw = this.settings.xnetStaleRegionOverrides;
            const obj = (raw && typeof raw === "object" && !Array.isArray(raw))
                ? raw
                : { Brookside: 90, KAWANGWARE: 90 };
            this.regionOverrideRows = Object.entries(obj).map(([region, seconds]) => ({
                region,
                seconds: Number(seconds) || 90,
            }));
            this.syncRegionOverridesToSettings();
        },
        addRegionOverrideRow() {
            this.regionOverrideRows.push({ region: "", seconds: 90 });
        },
        removeRegionOverrideRow(idx) {
            this.regionOverrideRows.splice(idx, 1);
            this.syncRegionOverridesToSettings();
        },
        syncRegionOverridesToSettings() {
            const next = {};
            for (const row of this.regionOverrideRows) {
                const name = String(row.region || "").trim();
                const sec = Math.round(Number(row.seconds));
                if (name && Number.isFinite(sec) && sec >= 30 && sec <= 86400) {
                    next[name] = sec;
                }
            }
            this.settings.xnetStaleRegionOverrides = next;
        },
        /**
         * Save the settings
         * @returns {void}
         */
        saveGeneral() {
            this.syncRegionOverridesToSettings();
            if (this.$root.isAdmin) {
                localStorage.timezone = this.$root.userTimezone;
                this.saveSettings();
                return;
            }
            this.$root.getSocket().emit("setXnetOfflineDefaults", {
                xnetStaleDefaultSeconds: this.settings.xnetStaleDefaultSeconds,
                xnetStaleRegionOverrides: this.settings.xnetStaleRegionOverrides,
            }, (res) => {
                this.$root.toastRes(res);
                if (res && res.ok && this.$parent?.$parent?.$parent?.loadSettings) {
                    this.$parent.$parent.$parent.loadSettings();
                }
            });
        },
        /**
         * Get the base URL of the application
         * @returns {void}
         */
        autoGetPrimaryBaseURL() {
            this.settings.primaryBaseURL = location.protocol + "//" + location.host;
        },
        /**
         * Test the chrome executable
         * @returns {void}
         */
        testChrome() {
            this.$root.getSocket().emit("testChrome", this.settings.chromeExecutable, (res) => {
                this.$root.toastRes(res);
            });
        },
    },
};
</script>
