<template>
    <div class="dev-tools-settings my-4">
        <p v-if="!$root.isAdmin" class="form-text text-muted small my-2">
            <font-awesome-icon icon="lock" class="me-1" />
            {{ $t("employeeAdminOnly") }}
        </p>

        <template v-else>
            <h5 class="mb-2">{{ $t("Dev & Testing") }}</h5>
            <p class="text-muted small mb-4">
                {{ $t("dev_tools_desc") }}
            </p>

            <div class="d-flex flex-wrap gap-2">
                <button
                    id="btn-generate-test-data"
                    type="button"
                    class="btn btn-outline-primary"
                    :disabled="generating || clearing"
                    @click="generateTestData"
                >
                    <font-awesome-icon
                        :icon="generating ? 'spinner' : 'plus-circle'"
                        :spin="generating"
                        class="me-1"
                    />
                    {{ $t("inv_test_data_generate_btn") }}
                </button>

                <button
                    id="btn-clear-test-data"
                    type="button"
                    class="btn btn-outline-danger"
                    :disabled="generating || clearing"
                    @click="clearTestData"
                >
                    <font-awesome-icon
                        :icon="clearing ? 'spinner' : 'trash'"
                        :spin="clearing"
                        class="me-1"
                    />
                    {{ $t("inv_test_data_clear_btn") }}
                </button>
            </div>
        </template>
    </div>
</template>

<script>
export default {
    name: "DevTools",
    data() {
        return {
            generating: false,
            clearing: false,
        };
    },
    methods: {
        generateTestData() {
            if (this.generating || this.clearing) return;
            this.generating = true;
            this.$root.getSocket().emit("generateTestData", (res) => {
                this.generating = false;
                if (res && res.ok) {
                    const d = res.data || {};
                    this.$root.toastSuccess(
                        this.$t("inv_test_data_generate_ok", {
                            created: d.createdAssets ?? 0,
                            deployed: d.deployedMonitors ?? 0,
                            skipped: d.skippedCount ?? 0,
                        })
                    );
                } else {
                    this.$root.toastError(res?.msg || "Failed to generate test data");
                }
            });
        },

        clearTestData() {
            if (this.generating || this.clearing) return;
            if (!window.confirm(this.$t("inv_test_data_clear_confirm"))) {
                return;
            }
            this.clearing = true;
            this.$root.getSocket().emit("clearTestData", (res) => {
                this.clearing = false;
                if (res && res.ok) {
                    const d = res.data || {};
                    this.$root.toastSuccess(
                        this.$t("inv_test_data_clear_ok", {
                            assets: d.deletedAssets ?? 0,
                            monitors: d.deletedMonitors ?? 0,
                        })
                    );
                } else {
                    this.$root.toastError(res?.msg || "Failed to clear test data");
                }
            });
        },
    },
};
</script>
