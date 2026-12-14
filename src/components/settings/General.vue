<template>
    <div>
        <form class="my-4" autocomplete="off" @submit.prevent="saveGeneral">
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

            <!-- Steam API Key -->
            <div class="mb-4">
                <label class="form-label" for="steamAPIKey">
                    {{ $t("Steam API Key") }}
                </label>
                <HiddenInput id="steamAPIKey" v-model="settings.steamAPIKey" autocomplete="new-password" />
                <i18n-t tag="div" keypath="steamApiKeyDescriptionAt" class="form-text">
                    <template #url>
                        <a href="https://steamcommunity.com/dev" target="_blank">https://steamcommunity.com/dev</a>
                    </template>
                </i18n-t>
            </div>

            <!-- Globalping API Token -->
            <div class="mb-4">
                <label class="form-label" for="globalpingApiToken">
                    {{ $t("Globalping API Token") }}
                </label>
                <HiddenInput
                    id="globalpingApiToken"
                    v-model="settings.globalpingApiToken"
                    autocomplete="new-password"
                />
                <i18n-t keypath="globalpingApiTokenDescription" tag="div" class="form-text">
                    <a href="https://dash.globalping.io" target="_blank">https://dash.globalping.io</a>
                </i18n-t>
            </div>

            <!-- DNS Cache (nscd) -->
            <div v-if="$root.info.isContainer" class="mb-4">
                <label class="form-label">
                    {{ $t("enableNSCD") }}
                </label>

                <div class="form-check">
                    <input
                        id="nscdEnable"
                        v-model="settings.nscd"
                        class="form-check-input"
                        type="radio"
                        name="nscd"
                        :value="true"
                        required
                    />
                    <label class="form-check-label" for="nscdEnable">
                        {{ $t("Enable") }}
                    </label>
                </div>

                <div class="form-check">
                    <input
                        id="nscdDisable"
                        v-model="settings.nscd"
                        class="form-check-input"
                        type="radio"
                        name="nscd"
                        :value="false"
                        required
                    />
                    <label class="form-check-label" for="nscdDisable">
                        {{ $t("Disable") }}
                    </label>
                </div>
            </div>

            <!-- Chrome Executable -->
            <div class="mb-4">
                <label class="form-label" for="chromeExecutable">
                    {{ $t("chromeExecutable") }}
                </label>

                <div class="input-group mb-3">
                    <input
                        id="chromeExecutable"
                        v-model="settings.chromeExecutable"
                        class="form-control"
                        name="chromeExecutable"
                        :placeholder="$t('chromeExecutableAutoDetect')"
                    />
                    <button class="btn btn-outline-primary" type="button" @click="testChrome">
                        {{ $t("Test") }}
                    </button>
                </div>

                <div class="form-text">
                    {{ $t("chromeExecutableDescription") }}
                </div>
            </div>

            <!-- X-NET ONU Offline Threshold Settings -->
            <hr class="my-4" />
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
                                @input="syncRegionOverridesToSettings"
                            />
                            <span class="input-group-text">{{ $t("xnet_stale_unit_sec") }}</span>
                        </div>
                        <button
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
            <div>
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
                : { Brookside: 90 };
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
            localStorage.timezone = this.$root.userTimezone;
            this.saveSettings();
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
