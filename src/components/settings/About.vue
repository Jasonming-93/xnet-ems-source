<template>
    <div class="d-flex justify-content-center align-items-center">
        <div class="logo d-flex flex-column justify-content-center align-items-center">
            <div class="my-4 px-3 py-2 rounded-3 bg-white">
                <img width="200" src="/logo-xnet-ems.svg" alt="X NET EMS" style="height: auto; display: block;" />
            </div>
            <div>{{ $t("versionIs", { version: $root.info.version }) }}</div>
            <div class="frontend-version">{{ $t("frontendVersionIs", { version: $root.frontendVersion }) }}</div>

            <div v-if="!$root.isFrontendBackendVersionMatched" class="alert alert-warning mt-4" role="alert">
                ⚠️ {{ $t("Frontend Version do not match backend version!") }}
            </div>



            <div class="mt-1">
                <div class="form-check">
                    <label>
                        <input v-model="settings.checkUpdate" type="checkbox" @change="saveSettings()" />
                        {{ $t("Show update if available") }}
                    </label>
                </div>

                <div class="form-check">
                    <label>
                        <input
                            v-model="settings.checkBeta"
                            type="checkbox"
                            :disabled="!settings.checkUpdate"
                            @change="saveSettings()"
                        />
                        {{ $t("Also check beta release") }}
                    </label>
                </div>
            </div>
            <div class="mt-5">
                <p>
                    {{ $t("Font Twemoji by Twitter licensed under") }}
                    <a href="https://creativecommons.org/licenses/by/4.0/">CC-BY 4.0</a>
                </p>
            </div>
        </div>
    </div>
</template>

<script>
export default {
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
    },

    watch: {},
};
</script>

<style lang="scss" scoped>
.logo {
    margin: 4em 1em;
}

.update-link {
    font-size: 0.8em;
}

.frontend-version {
    font-size: 0.9em;
    color: #cccccc;

    .dark & {
        color: #333333;
    }
}
</style>
