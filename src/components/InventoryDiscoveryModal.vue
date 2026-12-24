<template>
    <div
        class="modal-backdrop-disc"
        role="dialog"
        aria-modal="true"
        aria-labelledby="inv-disc-modal-title"
        @click.self="handleClose"
    >
        <div class="modal-box-disc shadow-lg">
            <!-- Header -->
            <div class="modal-box-header d-flex justify-content-between align-items-center">
                <span id="inv-disc-modal-title" class="fw-bold d-flex align-items-center gap-2">
                    <font-awesome-icon icon="search" class="text-primary" />
                    {{ $t("inv_disc_title") }}
                    <span v-if="summary.pending > 0" class="badge bg-primary">
                        {{ summary.pending }}
                    </span>
                    <span v-if="summary.macChanged > 0" class="badge bg-warning text-dark">
                        ⚠️ {{ $t("inv_disc_swap_count", { count: summary.macChanged }) }}
                    </span>
                </span>
                <div class="d-flex align-items-center gap-2">
                    <button
                        type="button"
                        class="btn btn-outline-secondary btn-sm"
                        @click="showConfig = !showConfig"
                    >
                        <font-awesome-icon icon="cog" class="me-1" />
                        {{ $t("inv_disc_webhook_btn") }}
                    </button>
                    <button
                        type="button"
                        class="btn-close"
                        :aria-label="$t('Close')"
                        @click="handleClose"
                    ></button>
                </div>
            </div>

            <!-- Body -->
            <div class="modal-box-body">
                <!-- Webhook / MikroTik Config Panel -->
                <div v-if="showConfig" class="webhook-config-box mb-3">
                    <div class="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-2">
                        <div class="small">
                            <div class="fw-bold mb-1">{{ $t("inv_disc_endpoint_label") }}</div>
                            <code class="endpoint-code">POST {{ endpointUrl }}</code>
                        </div>
                        <button
                            type="button"
                            class="btn btn-outline-primary btn-sm"
                            @click="copyText(endpointUrl)"
                        >
                            <font-awesome-icon icon="copy" class="me-1" />
                            {{ $t("inv_disc_copy") }}
                        </button>
                    </div>

                    <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 small">
                        <div>
                            <span class="fw-semibold me-2">{{ $t("inv_disc_secret_label") }}:</span>
                            <template v-if="secretInfo.source === 'env'">
                                <span class="badge bg-info text-dark me-1">ENV: XNET_DISCOVERY_SECRET</span>
                                <code>{{ secretInfo.maskedSecret }}</code>
                            </template>
                            <template v-else-if="secretInfo.source === 'db'">
                                <code class="me-2">{{ showSecretPlain ? secretInfo.secret : "••••••••••••••••••••••••" }}</code>
                                <button
                                    type="button"
                                    class="btn btn-link btn-sm p-0 me-2"
                                    @click="showSecretPlain = !showSecretPlain"
                                >
                                    <font-awesome-icon :icon="showSecretPlain ? 'eye-slash' : 'eye'" />
                                </button>
                                <button
                                    type="button"
                                    class="btn btn-link btn-sm p-0"
                                    @click="copyText(secretInfo.secret)"
                                >
                                    <font-awesome-icon icon="copy" />
                                </button>
                            </template>
                            <template v-else>
                                <span class="text-danger fw-semibold">{{ $t("inv_disc_secret_not_set") }}</span>
                            </template>
                        </div>

                        <button
                            v-if="secretInfo.source !== 'env'"
                            type="button"
                            class="btn btn-outline-warning btn-sm"
                            :disabled="rotatingSecret"
                            @click="rotateSecret"
                        >
                            {{ secretInfo.configured ? $t("inv_disc_rotate_secret") : $t("inv_disc_generate_secret") }}
                        </button>
                    </div>

                    <div class="text-muted mt-2" style="font-size: 12px;">
                        {{ $t("inv_disc_mikrotik_hint") }}
                    </div>
                </div>

                <!-- Error Banner -->
                <div v-if="errorMsg" class="alert alert-danger py-2 small mb-3 d-flex align-items-center gap-2">
                    <font-awesome-icon icon="times-circle" />
                    <span>{{ errorMsg }}</span>
                </div>

                <!-- Tabs + Region Filter -->
                <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
                    <div class="btn-group btn-group-sm" role="group">
                        <button
                            type="button"
                            class="btn"
                            :class="activeTab === 'pending' ? 'btn-primary' : 'btn-outline-secondary'"
                            @click="activeTab = 'pending'"
                        >
                            {{ $t("inv_disc_tab_pending") }} ({{ summary.pending }})
                        </button>
                        <button
                            type="button"
                            class="btn"
                            :class="activeTab === 'mac_changed' ? 'btn-warning' : 'btn-outline-secondary'"
                            @click="activeTab = 'mac_changed'"
                        >
                            ⚠️ {{ $t("inv_disc_tab_swap") }} ({{ summary.macChanged }})
                        </button>
                        <button
                            type="button"
                            class="btn"
                            :class="activeTab === 'ignored' ? 'btn-secondary' : 'btn-outline-secondary'"
                            @click="activeTab = 'ignored'"
                        >
                            {{ $t("inv_disc_tab_ignored") }} ({{ summary.ignored }})
                        </button>
                        <button
                            type="button"
                            class="btn"
                            :class="activeTab === 'confirmed' ? 'btn-success' : 'btn-outline-secondary'"
                            @click="activeTab = 'confirmed'"
                        >
                            {{ $t("inv_disc_tab_confirmed") }} ({{ summary.confirmed }})
                        </button>
                    </div>

                    <select
                        v-if="availableRegions.length > 0"
                        v-model="selectedRegion"
                        class="form-select form-select-sm region-select"
                    >
                        <option value="">{{ $t("inv_all_regions") }}</option>
                        <option v-for="r in availableRegions" :key="r" :value="r">{{ r }}</option>
                    </select>
                </div>

                <!-- Loading -->
                <div v-if="loading && filteredItems.length === 0" class="text-center py-4 text-muted small">
                    <div class="spinner-border spinner-border-sm me-2" role="status"></div>
                    {{ $t("Loading inventory...") }}
                </div>

                <!-- Mobile Card List -->
                <div v-else class="disc-list-container">
                <div class="d-md-none disc-mobile-cards">
                    <div
                        v-for="item in filteredItems"
                        :key="'disc-card-' + item.id"
                        class="disc-mobile-card"
                        :class="{ 'swap-alert-row': item.change_type === 'mac_changed' && item.status === 'pending' }"
                    >
                        <div class="d-flex justify-content-between align-items-start gap-2 mb-2">
                            <div>
                                <div class="fw-bold font-monospace">{{ item.ip_address }}</div>
                                <div class="text-muted small">{{ item.region || "—" }}</div>
                            </div>
                            <span
                                v-if="item.change_type === 'mac_changed'"
                                class="badge bg-warning text-dark"
                            >
                                ⚠️ {{ $t("inv_disc_badge_swap") }}
                            </span>
                            <span v-else class="badge bg-info text-dark">
                                {{ $t("inv_disc_badge_new") }}
                            </span>
                        </div>

                        <div class="small mb-2">
                            <div><span class="text-muted">MAC: </span><span class="font-monospace fw-semibold">{{ item.mac_address }}</span></div>
                            <div v-if="item.change_type === 'mac_changed' && item.previous_mac" class="text-danger font-monospace">
                                {{ $t("inv_disc_old_mac") }}: {{ item.previous_mac }}
                            </div>
                            <div class="text-muted mt-1">
                                {{ formatTime(item.last_seen_at) }} · {{ $t("inv_disc_seen_times", { count: item.seen_count || 1 }) }}
                            </div>
                        </div>

                        <div class="d-flex flex-wrap gap-2">
                            <template v-if="item.status === 'pending'">
                                <template v-if="item.change_type === 'mac_changed' && item.previous_asset_id">
                                    <button
                                        type="button"
                                        class="btn btn-warning btn-sm fw-bold flex-fill"
                                        :disabled="busyId === item.id"
                                        @click="confirmItem(item, 'replace_mac')"
                                    >
                                        <font-awesome-icon icon="check" class="me-1" />
                                        {{ $t("inv_disc_action_replace_mac") }}
                                    </button>
                                    <button
                                        type="button"
                                        class="btn btn-outline-success btn-sm flex-fill"
                                        :disabled="busyId === item.id"
                                        @click="confirmItem(item, 'create_new')"
                                    >
                                        {{ $t("inv_disc_action_create_new") }}
                                    </button>
                                </template>
                                <template v-else>
                                    <button
                                        type="button"
                                        class="btn btn-success btn-sm fw-bold flex-fill"
                                        :disabled="busyId === item.id"
                                        @click="confirmItem(item, 'create_new')"
                                    >
                                        <font-awesome-icon icon="check" class="me-1" />
                                        {{ $t("inv_disc_action_confirm") }}
                                    </button>
                                </template>
                                <button
                                    type="button"
                                    class="btn btn-outline-secondary btn-sm"
                                    :disabled="busyId === item.id"
                                    @click="ignoreItem(item)"
                                >
                                    {{ $t("inv_disc_action_ignore") }}
                                </button>
                            </template>
                            <template v-else-if="item.status === 'ignored'">
                                <button
                                    type="button"
                                    class="btn btn-outline-primary btn-sm flex-fill"
                                    :disabled="busyId === item.id"
                                    @click="restoreItem(item)"
                                >
                                    <font-awesome-icon icon="undo" class="me-1" />
                                    {{ $t("inv_disc_action_restore") }}
                                </button>
                            </template>
                            <template v-else>
                                <span class="badge bg-success">{{ $t("inv_disc_status_confirmed") }}</span>
                            </template>
                        </div>
                    </div>

                    <div v-if="filteredItems.length === 0" class="text-center text-muted py-4 small">
                        {{ $t("inv_disc_empty") }}
                    </div>
                </div>

                <!-- Desktop Table -->
                <div class="d-none d-md-block disc-table-wrap">
                    <table class="table table-sm table-hover align-middle mb-0 disc-table">
                        <thead>
                            <tr>
                                <th>{{ $t("inv_disc_col_type") }}</th>
                                <th>IP / {{ $t("Region") }}</th>
                                <th>MAC</th>
                                <th>{{ $t("inv_disc_col_seen") }}</th>
                                <th class="text-end">{{ $t("Action") }}</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr
                                v-for="item in filteredItems"
                                :key="item.id"
                                :class="{ 'swap-alert-row': item.change_type === 'mac_changed' && item.status === 'pending' }"
                            >
                                <!-- Type / Swap Alert -->
                                <td>
                                    <span
                                        v-if="item.change_type === 'mac_changed'"
                                        class="badge bg-warning text-dark"
                                    >
                                        ⚠️ {{ $t("inv_disc_badge_swap") }}
                                    </span>
                                    <span v-else class="badge bg-info text-dark">
                                        {{ $t("inv_disc_badge_new") }}
                                    </span>
                                </td>

                                <!-- IP + Region -->
                                <td>
                                    <div class="fw-bold font-monospace">{{ item.ip_address }}</div>
                                    <div class="text-muted" style="font-size: 11px;">
                                        {{ item.region || "—" }}
                                        <span v-if="item.previous_asset_code" class="ms-1 text-warning-emphasis">
                                            ({{ $t("inv_disc_prev_asset") }}: {{ item.previous_asset_code }})
                                        </span>
                                    </div>
                                </td>

                                <!-- MAC (show old -> new on MAC swap) -->
                                <td>
                                    <div class="font-monospace fw-semibold">{{ item.mac_address }}</div>
                                    <div
                                        v-if="item.change_type === 'mac_changed' && item.previous_mac"
                                        class="font-monospace text-danger"
                                        style="font-size: 11px;"
                                    >
                                        {{ $t("inv_disc_old_mac") }}: {{ item.previous_mac }}
                                    </div>
                                </td>

                                <!-- Last Seen & Count -->
                                <td class="text-muted" style="font-size: 12px;">
                                    <div>{{ formatTime(item.last_seen_at) }}</div>
                                    <div style="font-size: 11px;">
                                        {{ $t("inv_disc_seen_times", { count: item.seen_count || 1 }) }}
                                    </div>
                                </td>

                                <!-- Actions -->
                                <td class="text-end">
                                    <div class="d-flex justify-content-end align-items-center gap-1 flex-wrap">
                                        <template v-if="item.status === 'pending'">
                                            <template v-if="item.change_type === 'mac_changed' && item.previous_asset_id">
                                                <button
                                                    type="button"
                                                    class="btn btn-warning btn-sm fw-bold"
                                                    :disabled="busyId === item.id"
                                                    @click="confirmItem(item, 'replace_mac')"
                                                >
                                                    <font-awesome-icon icon="check" class="me-1" />
                                                    {{ $t("inv_disc_action_replace_mac") }}
                                                </button>
                                                <button
                                                    type="button"
                                                    class="btn btn-outline-success btn-sm"
                                                    :disabled="busyId === item.id"
                                                    @click="confirmItem(item, 'create_new')"
                                                >
                                                    {{ $t("inv_disc_action_create_new") }}
                                                </button>
                                            </template>
                                            <template v-else>
                                                <button
                                                    type="button"
                                                    class="btn btn-success btn-sm fw-bold"
                                                    :disabled="busyId === item.id"
                                                    @click="confirmItem(item, 'create_new')"
                                                >
                                                    <font-awesome-icon icon="check" class="me-1" />
                                                    {{ $t("inv_disc_action_confirm") }}
                                                </button>
                                            </template>
                                            <button
                                                type="button"
                                                class="btn btn-outline-secondary btn-sm"
                                                :disabled="busyId === item.id"
                                                @click="ignoreItem(item)"
                                            >
                                                {{ $t("inv_disc_action_ignore") }}
                                            </button>
                                        </template>

                                        <template v-else-if="item.status === 'ignored'">
                                            <button
                                                type="button"
                                                class="btn btn-outline-primary btn-sm"
                                                :disabled="busyId === item.id"
                                                @click="restoreItem(item)"
                                            >
                                                <font-awesome-icon icon="undo" class="me-1" />
                                                {{ $t("inv_disc_action_restore") }}
                                            </button>
                                        </template>

                                        <template v-else>
                                            <span class="badge bg-success">{{ $t("inv_disc_status_confirmed") }}</span>
                                        </template>
                                    </div>
                                </td>
                            </tr>

                            <tr v-if="filteredItems.length === 0">
                                <td colspan="5" class="text-center text-muted py-4 small">
                                    {{ $t("inv_disc_empty") }}
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>
                </div>
            </div>

            <!-- Footer -->
            <div class="modal-box-footer d-flex justify-content-between align-items-center">
                <button
                    type="button"
                    class="btn btn-outline-secondary btn-sm"
                    :disabled="loading"
                    :title="$t('Refresh')"
                    :aria-label="$t('Refresh')"
                    @click="loadDiscoveries"
                >
                    <font-awesome-icon :icon="loading ? 'spinner' : 'sync'" :spin="loading" />
                </button>
                <button
                    type="button"
                    class="btn btn-secondary btn-sm"
                    @click="handleClose"
                >
                    {{ $t("Close") }}
                </button>
            </div>
        </div>
    </div>
</template>

<script>
export default {
    name: "InventoryDiscoveryModal",
    emits: ["close", "updated"],

    data() {
        return {
            loading: false,
            errorMsg: null,
            items: [],
            summary: {
                total: 0,
                pending: 0,
                macChanged: 0,
                ignored: 0,
                confirmed: 0,
            },
            activeTab: "pending", // "pending" | "mac_changed" | "ignored" | "confirmed"
            selectedRegion: "",
            busyId: null,
            showConfig: false,
            showSecretPlain: false,
            rotatingSecret: false,
            secretInfo: {
                configured: false,
                source: "none",
                secret: null,
                maskedSecret: null,
            },
        };
    },

    computed: {
        endpointUrl() {
            const origin = typeof window !== "undefined" ? window.location.origin : "";
            return `${origin}/api/xnet/discovery/report`;
        },
        availableRegions() {
            const set = new Set();
            for (const item of this.items) {
                if (item.region) {
                    set.add(item.region);
                }
            }
            return Array.from(set).sort();
        },
        filteredItems() {
            let list = this.items;
            if (this.activeTab === "pending") {
                list = list.filter((i) => i.status === "pending");
            } else if (this.activeTab === "mac_changed") {
                list = list.filter((i) => i.status === "pending" && i.change_type === "mac_changed");
            } else if (this.activeTab === "ignored") {
                list = list.filter((i) => i.status === "ignored");
            } else if (this.activeTab === "confirmed") {
                list = list.filter((i) => i.status === "confirmed");
            }
            if (this.selectedRegion) {
                list = list.filter((i) => i.region === this.selectedRegion);
            }
            return list;
        },
    },

    mounted() {
        this.loadDiscoveries();
        this.loadSecretInfo();

        this._onKeyDown = (e) => {
            if (e.key === "Escape") {
                this.handleClose();
            }
        };
        window.addEventListener("keydown", this._onKeyDown);

        this._onDiscoveryPush = () => {
            this.loadDiscoveries();
        };
        this.$root.getSocket().on("inventoryDiscoveryUpdated", this._onDiscoveryPush);
    },

    beforeUnmount() {
        if (this._onKeyDown) {
            window.removeEventListener("keydown", this._onKeyDown);
        }
        if (this._onDiscoveryPush) {
            this.$root.getSocket().off("inventoryDiscoveryUpdated", this._onDiscoveryPush);
        }
    },

    methods: {
        handleClose() {
            this.$emit("close");
        },

        formatTime(ts) {
            if (!ts) {
                return "—";
            }
            return String(ts).replace("T", " ").replace(/\.\d+Z$/, "");
        },

        loadDiscoveries() {
            this.loading = true;
            this.errorMsg = null;
            this.$root.getSocket().emit("listDiscoveredAssets", {}, (res) => {
                this.loading = false;
                if (res && res.ok) {
                    this.items = res.data || [];
                    this.summary = res.summary || this.summary;
                } else {
                    this.errorMsg = res?.msg || this.$t("inv_disc_load_failed");
                }
            });
        },

        loadSecretInfo() {
            if (!this.$root.isAdmin) {
                return;
            }
            this.$root.getSocket().emit("getDiscoverySecretInfo", (res) => {
                if (res && res.ok && res.data) {
                    this.secretInfo = res.data;
                }
            });
        },

        rotateSecret() {
            if (this.secretInfo.configured && !confirm(this.$t("inv_disc_rotate_confirm"))) {
                return;
            }
            this.rotatingSecret = true;
            this.errorMsg = null;
            this.$root.getSocket().emit("rotateDiscoverySecret", (res) => {
                this.rotatingSecret = false;
                if (res && res.ok && res.data) {
                    this.secretInfo = res.data;
                    this.showSecretPlain = true;
                    this.$root.toastSuccess && this.$root.toastSuccess(this.$t("inv_disc_secret_updated"));
                } else {
                    this.errorMsg = res?.msg || "Failed to update secret";
                }
            });
        },

        confirmItem(item, mode) {
            this.busyId = item.id;
            this.errorMsg = null;
            this.$root.getSocket().emit(
                "confirmDiscoveredAsset",
                { id: item.id, mode },
                (res) => {
                    this.busyId = null;
                    if (res && res.ok) {
                        const msgKey = mode === "replace_mac" ? "inv_disc_swap_confirmed" : "inv_disc_confirmed_msg";
                        this.$root.toastSuccess && this.$root.toastSuccess(this.$t(msgKey, { ip: item.ip_address }));
                        this.loadDiscoveries();
                        this.$emit("updated", { reloadInventory: true });
                    } else {
                        this.errorMsg = res?.msg || this.$t("inv_disc_confirm_failed");
                    }
                }
            );
        },

        ignoreItem(item) {
            this.busyId = item.id;
            this.errorMsg = null;
            this.$root.getSocket().emit("ignoreDiscoveredAsset", item.id, (res) => {
                this.busyId = null;
                if (res && res.ok) {
                    this.loadDiscoveries();
                    this.$emit("updated", { reloadInventory: false });
                } else {
                    this.errorMsg = res?.msg || "Failed to ignore discovery";
                }
            });
        },

        restoreItem(item) {
            this.busyId = item.id;
            this.errorMsg = null;
            this.$root.getSocket().emit("restoreDiscoveredAsset", item.id, (res) => {
                this.busyId = null;
                if (res && res.ok) {
                    this.loadDiscoveries();
                    this.$emit("updated", { reloadInventory: false });
                } else {
                    this.errorMsg = res?.msg || "Failed to restore discovery";
                }
            });
        },

        async copyText(text) {
            if (!text) {
                return;
            }
            try {
                await navigator.clipboard.writeText(text);
                this.$root.toastSuccess && this.$root.toastSuccess(this.$t("inv_disc_copied"));
            } catch {
                // ignore clipboard failure
            }
        },
    },
};
</script>

<style lang="scss" scoped>
@import "../theme/tokens.scss";

.modal-backdrop-disc {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.55);
    z-index: 1060;
    display: flex;
    align-items: center;
    justify-content: center;
    backdrop-filter: blur(4px);
    padding: 16px;
}

.modal-box-disc {
    background: var(--bs-body-bg, #fff);
    border: 1px solid rgba(var(--bs-border-color-rgb, 0, 0, 0), 0.15);
    border-radius: 10px;
    width: 880px;
    max-width: 96vw;
    max-height: 90vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;

    .dark & {
        background-color: $dark-bg !important;
        border-color: $dark-border-color !important;
        color: $dark-font-color !important;
    }
}

.modal-box-header {
    padding: 12px 16px;
    border-bottom: 1px solid rgba(var(--bs-border-color-rgb, 0, 0, 0), 0.12);
    font-size: 14px;

    .dark & {
        border-bottom-color: $dark-border-color !important;
    }
}

.modal-box-body {
    padding: 16px;
    overflow-y: auto;
    flex: 1 1 auto;
}

.modal-box-footer {
    padding: 10px 16px;
    border-top: 1px solid rgba(var(--bs-border-color-rgb, 0, 0, 0), 0.12);

    .dark & {
        border-top-color: $dark-border-color !important;
    }
}

.webhook-config-box {
    padding: 12px;
    border-radius: 8px;
    background: rgba(var(--bs-primary-rgb), 0.06);
    border: 1px solid rgba(var(--bs-primary-rgb), 0.22);
}

.endpoint-code {
    font-size: 12px;
    word-break: break-all;
}

.region-select {
    width: auto;
    min-width: 140px;
}

.disc-table-wrap {
    max-height: 380px;
    overflow-y: auto;
    border: 1px solid rgba(var(--bs-border-color-rgb, 0, 0, 0), 0.15);
    border-radius: 6px;

    .dark & {
        border-color: $dark-border-color;
    }
}

.disc-table {
    font-size: 13px;

    th {
        position: sticky;
        top: 0;
        background: var(--bs-body-bg, #fff);
        font-size: 11px;
        text-transform: uppercase;
        white-space: nowrap;
        z-index: 1;

        .dark & {
            background-color: $dark-bg;
        }
    }
}

.swap-alert-row {
    background: rgba(255, 193, 7, 0.1);
}

.disc-mobile-cards {
    display: flex;
    flex-direction: column;
    gap: 10px;
}

.disc-mobile-card {
    border: 1px solid rgba(var(--bs-border-color-rgb, 0, 0, 0), 0.15);
    border-radius: 8px;
    padding: 12px;

    .dark & {
        border-color: $dark-border-color;
    }
}

@media (max-width: 767.98px) {
    .modal-backdrop-disc {
        padding: 0;
        align-items: flex-end;
    }

    .modal-box-disc {
        width: 100vw;
        max-width: 100vw;
        height: 100dvh;
        max-height: 100dvh;
        border-radius: 0;
        border: none;
    }

    .modal-box-footer {
        padding: 12px 16px calc(12px + env(safe-area-inset-bottom));
    }

    .region-select {
        width: 100%;
    }
}
</style>
