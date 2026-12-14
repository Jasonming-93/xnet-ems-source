<template>
    <div class="d-flex justify-content-center align-items-center">
        <div class="logo d-flex flex-column justify-content-center align-items-center">
            <div class="xnet-about-brand my-4 d-flex flex-column align-items-center">
                <img width="112" height="112" src="/icon.svg" alt="X NET EMS" class="xnet-about-dome" />
                <div class="xnet-about-title mt-2">X NET EMS</div>
            </div>
            <div>{{ $t("versionIs", { version: $root.info.version }) }}</div>
            <div class="frontend-version">{{ $t("frontendVersionIs", { version: $root.frontendVersion }) }}</div>

            <div v-if="!$root.isFrontendBackendVersionMatched" class="alert alert-warning mt-4" role="alert">
                ⚠️ {{ $t("Frontend Version do not match backend version!") }}
            </div>



            <div class="mt-3 text-center">
                <div class="fw-semibold mb-1">
                    X-NET EMS v{{ $root.info.version }}
                </div>
                <a
                    href="https://github.com/Jasonming-93/xnet-ems-source"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="btn btn-outline-primary btn-sm"
                >
                    {{ $t("xnet_ems_repo_label") }}
                </a>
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

.xnet-about-brand {
    background: transparent;
}

.xnet-about-dome {
    display: block;
    object-fit: contain;
}

.xnet-about-title {
    font-size: 1.5rem;
    font-weight: 800;
    letter-spacing: 0.14em;
    color: #0d3b66;

    .dark & {
        color: #e6edf7;
    }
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
