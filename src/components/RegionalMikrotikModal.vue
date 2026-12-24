<template>
    <div
        class="modal-backdrop-mk"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mk-modal-title"
        @click.self="$emit('close')"
    >
        <div class="modal-box-mk shadow-lg">
            <!-- Header -->
            <div class="modal-box-header d-flex justify-content-between align-items-center gap-2">
                <span id="mk-modal-title" class="fw-bold d-flex align-items-center gap-2">
                    <font-awesome-icon icon="map-marked-alt" class="text-primary" />
                    {{ $t("mikrotik_modal_title") }}
                    <span v-if="roots.length > 0" class="badge bg-primary">{{ roots.length }}</span>
                </span>
                <div class="d-flex align-items-center gap-2">
                    <button
                        v-if="!showForm && $root.canWrite"
                        id="btn-add-mikrotik-root"
                        type="button"
                        class="btn btn-primary btn-sm"
                        @click="openCreateForm"
                    >
                        <font-awesome-icon icon="plus" class="me-1" />
                        {{ $t("mikrotik_add_btn") }}
                    </button>
                    <button
                        type="button"
                        class="btn-close"
                        :aria-label="$t('Close')"
                        @click="$emit('close')"
                    ></button>
                </div>
            </div>

            <!-- Body -->
            <div class="modal-box-body">
                <p class="form-text text-muted small mb-2">
                    <font-awesome-icon icon="lock" class="me-1" />
                    {{ $t("mikrotik_admin_only_notice") }}
                </p>

                <div v-if="errorMsg" class="alert alert-danger py-2 small mb-3">
                    {{ errorMsg }}
                </div>

                <!-- Add / Edit Form -->
                <div v-if="showForm" class="mk-form-card mb-3">
                    <div class="d-flex justify-content-between align-items-center mb-2">
                        <span class="fw-bold small">
                            {{ form.id ? $t("mikrotik_edit_title") : $t("mikrotik_add_title") }}
                        </span>
                        <button type="button" class="btn btn-outline-secondary btn-sm" @click="cancelForm">
                            {{ $t("Cancel") }}
                        </button>
                    </div>
                    <form class="row g-2" @submit.prevent="saveRoot">
                        <div class="col-12 col-md-6">
                            <label for="mk-region" class="form-label form-label-sm mb-1">
                                {{ $t("Region") }} *
                            </label>
                            <input
                                id="mk-region"
                                v-model="form.region"
                                type="text"
                                class="form-control form-control-sm"
                                list="mk-region-datalist"
                                placeholder="e.g. Brookside"
                                required
                            />
                            <datalist id="mk-region-datalist">
                                <option v-for="r in regionSuggestions" :key="r" :value="r" />
                            </datalist>
                        </div>

                        <div class="col-12 col-md-6">
                            <label for="mk-name" class="form-label form-label-sm mb-1">
                                {{ $t("mikrotik_name_label") }} *
                            </label>
                            <input
                                id="mk-name"
                                v-model="form.name"
                                type="text"
                                class="form-control form-control-sm"
                                placeholder="e.g. XNET-Mikrotik"
                                required
                            />
                        </div>

                        <div class="col-12 col-md-6">
                            <label for="mk-winbox" class="form-label form-label-sm mb-1">
                                WinBox
                            </label>
                            <input
                                id="mk-winbox"
                                v-model="form.winbox_addr"
                                type="text"
                                class="form-control form-control-sm font-monospace"
                                placeholder="e.g. router.example.com:8291"
                            />
                        </div>

                        <div class="col-12 col-md-6">
                            <label for="mk-webfig" class="form-label form-label-sm mb-1">
                                WebFig
                            </label>
                            <input
                                id="mk-webfig"
                                v-model="form.webfig_url"
                                type="text"
                                class="form-control form-control-sm font-monospace"
                                placeholder="e.g. http://router.example.com:8080"
                            />
                        </div>

                        <div class="col-12 mt-2">
                            <GeoLocationForm v-model="form" id-prefix="mk-root-" :compact="true" />
                        </div>

                        <div class="col-12 d-flex justify-content-end gap-2 mt-2">
                            <button type="button" class="btn btn-secondary btn-sm" @click="cancelForm">
                                {{ $t("Cancel") }}
                            </button>
                            <button
                                id="btn-save-mikrotik-root"
                                type="submit"
                                class="btn btn-primary btn-sm fw-bold"
                                :disabled="saving"
                            >
                                {{ saving ? "…" : $t("Save") }}
                            </button>
                        </div>
                    </form>
                </div>

                <!-- Loading -->
                <div v-if="loading && roots.length === 0" class="text-center py-4 text-muted small">
                    <div class="spinner-border spinner-border-sm me-2" role="status"></div>
                    {{ $t("Loading") }}...
                </div>

                <!-- Empty -->
                <div v-else-if="roots.length === 0" class="text-center py-4 text-muted small">
                    {{ $t("mikrotik_empty") }}
                </div>

                <!-- List of Regional MikroTik Roots (Responsive Collapsible Cards, default collapsed) -->
                <div v-else class="mk-root-list">
                    <div
                        v-for="item in roots"
                        :key="item.id"
                        class="mk-root-card"
                    >
                        <div
                            class="mk-root-card-header d-flex justify-content-between align-items-center gap-2 flex-wrap"
                            role="button"
                            tabindex="0"
                            @click="toggleRootCard(item.id)"
                            @keydown.enter.prevent="toggleRootCard(item.id)"
                        >
                            <div class="d-flex align-items-center gap-2 flex-wrap min-w-0">
                                <font-awesome-icon
                                    :icon="isRootExpanded(item.id) ? 'angle-down' : 'angle-right'"
                                    class="text-muted flex-shrink-0"
                                />
                                <span class="badge bg-primary">{{ item.region }}</span>
                                <span class="fw-bold text-truncate">{{ item.name }}</span>
                            </div>
                            <div v-if="$root.canWrite" class="d-flex align-items-center gap-1 flex-shrink-0" @click.stop>
                                <button
                                    type="button"
                                    class="btn btn-outline-primary btn-sm"
                                    @click="openEditForm(item)"
                                >
                                    <font-awesome-icon icon="edit" /> {{ $t("Edit") }}
                                </button>
                                <button
                                    v-if="$root.isAdmin"
                                    type="button"
                                    class="btn btn-outline-danger btn-sm"
                                    :disabled="deletingId === item.id"
                                    @click="deleteRoot(item)"
                                >
                                    <font-awesome-icon icon="trash" />
                                </button>
                            </div>
                        </div>

                        <div v-show="isRootExpanded(item.id)" class="mk-root-card-body mt-2 pt-2 border-top">
                            <div class="text-muted small font-monospace mb-2">
                                <template v-if="item.latitude != null && item.longitude != null">
                                    📍 {{ Number(item.latitude).toFixed(6) }}, {{ Number(item.longitude).toFixed(6) }}
                                </template>
                                <template v-else>
                                    📍 {{ $t("not_configured") }}
                                </template>
                            </div>

                            <div class="mk-remote-grid">
                                <div v-if="item.winbox_addr" class="mk-remote-row">
                                    <div class="min-w-0">
                                        <div class="text-muted" style="font-size: 11px;">WinBox</div>
                                        <code class="mk-code-text">{{ item.winbox_addr }}</code>
                                    </div>
                                    <button
                                        type="button"
                                        class="btn btn-outline-success btn-sm mk-copy-btn"
                                        @click="copyWinbox(item)"
                                    >
                                        <font-awesome-icon :icon="copiedId === item.id ? 'check' : 'copy'" class="me-1" />
                                        {{ copiedId === item.id ? $t("inv_disc_copied") : $t("mikrotik_copy_winbox") }}
                                    </button>
                                </div>

                                <div v-if="item.webfig_url" class="mk-remote-row">
                                    <div class="min-w-0">
                                        <div class="text-muted" style="font-size: 11px;">WebFig</div>
                                        <code class="mk-code-text">{{ item.webfig_url }}</code>
                                    </div>
                                    <a
                                        :href="item.webfig_url"
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        class="btn btn-outline-info btn-sm mk-open-btn"
                                    >
                                        <font-awesome-icon icon="external-link-square-alt" class="me-1" />
                                        {{ $t("mikrotik_open_webfig") }}
                                    </a>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <!-- Footer -->
            <div class="modal-box-footer d-flex justify-content-between align-items-center gap-2">
                <button
                    type="button"
                    class="btn btn-outline-secondary btn-sm"
                    :disabled="loading"
                    :title="$t('Refresh')"
                    :aria-label="$t('Refresh')"
                    @click="loadRoots"
                >
                    <font-awesome-icon :icon="loading ? 'spinner' : 'sync'" :spin="loading" />
                </button>
                <button type="button" class="btn btn-secondary btn-sm" @click="$emit('close')">
                    {{ $t("Close") }}
                </button>
            </div>
        </div>
    </div>
</template>

<script>
import GeoLocationForm from "./GeoLocationForm.vue";

export default {
    name: "RegionalMikrotikModal",
    components: { GeoLocationForm },
    props: {
        regionOptions: {
            type: Array,
            default: () => [],
        },
    },
    emits: ["close", "updated"],
    data() {
        return {
            loading: false,
            saving: false,
            deletingId: null,
            copiedId: null,
            errorMsg: null,
            roots: [],
            expandedRootIds: {},
            showForm: false,
            form: {
                id: null,
                region: "",
                name: "",
                latitude: null,
                longitude: null,
                winbox_addr: "",
                webfig_url: "",
            },
        };
    },
    computed: {
        regionSuggestions() {
            const set = new Set();
            for (const opt of this.regionOptions || []) {
                const name = typeof opt === "string" ? opt : opt?.name;
                if (name && String(name).trim()) {
                    set.add(String(name).trim());
                }
            }
            for (const r of this.roots) {
                if (r.region) {
                    set.add(r.region);
                }
            }
            return Array.from(set).sort();
        },
    },
    mounted() {
        this.loadRoots();
    },
    methods: {
        toggleRootCard(id) {
            this.expandedRootIds[id] = !this.expandedRootIds[id];
        },
        isRootExpanded(id) {
            return Boolean(this.expandedRootIds[id]);
        },
        loadRoots() {
            this.loading = true;
            this.errorMsg = null;
            this.$root.getSocket().emit("listRegionalMikrotiks", (res) => {
                this.loading = false;
                if (res && res.ok) {
                    this.roots = res.data || [];
                } else {
                    this.errorMsg = res?.msg || "Failed to load regional MikroTik roots";
                }
            });
        },
        openCreateForm() {
            this.errorMsg = null;
            this.form = {
                id: null,
                region: "",
                name: "",
                latitude: null,
                longitude: null,
                winbox_addr: "",
                webfig_url: "",
            };
            this.showForm = true;
        },
        openEditForm(item) {
            this.errorMsg = null;
            this.form = {
                id: item.id,
                region: item.region || "",
                name: item.name || "",
                latitude: item.latitude ?? null,
                longitude: item.longitude ?? null,
                winbox_addr: item.winbox_addr || "",
                webfig_url: item.webfig_url || "",
            };
            this.showForm = true;
        },
        cancelForm() {
            this.showForm = false;
            this.errorMsg = null;
        },
        saveRoot() {
            this.saving = true;
            this.errorMsg = null;
            const payload = {
                id: this.form.id,
                region: this.form.region,
                name: this.form.name,
                latitude: this.form.latitude,
                longitude: this.form.longitude,
                winbox_addr: this.form.winbox_addr,
                webfig_url: this.form.webfig_url,
            };
            this.$root.getSocket().emit("saveRegionalMikrotik", payload, (res) => {
                this.saving = false;
                if (res && res.ok) {
                    this.showForm = false;
                    this.loadRoots();
                    this.$emit("updated");
                    this.$root.toastSuccess && this.$root.toastSuccess(this.$t("mikrotik_saved_msg"));
                } else {
                    this.errorMsg = res?.msg || "Failed to save MikroTik root";
                }
            });
        },
        deleteRoot(item) {
            if (!confirm(this.$t("mikrotik_delete_confirm", { name: item.name, region: item.region }))) {
                return;
            }
            this.deletingId = item.id;
            this.errorMsg = null;
            this.$root.getSocket().emit("deleteRegionalMikrotik", item.id, (res) => {
                this.deletingId = null;
                if (res && res.ok) {
                    this.loadRoots();
                    this.$emit("updated");
                } else {
                    this.errorMsg = res?.msg || "Failed to delete MikroTik root";
                }
            });
        },
        async copyWinbox(item) {
            const text = String(item?.winbox_addr || "").trim();
            if (!text) {
                return;
            }
            try {
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    await navigator.clipboard.writeText(text);
                } else {
                    const ta = document.createElement("textarea");
                    ta.value = text;
                    ta.setAttribute("readonly", "");
                    ta.style.position = "fixed";
                    ta.style.opacity = "0";
                    document.body.appendChild(ta);
                    ta.select();
                    document.execCommand("copy");
                    document.body.removeChild(ta);
                }
                this.copiedId = item.id;
                setTimeout(() => {
                    if (this.copiedId === item.id) {
                        this.copiedId = null;
                    }
                }, 1800);
                this.$root.toastSuccess && this.$root.toastSuccess(this.$t("inv_disc_copied"));
            } catch {
                this.$root.toastError && this.$root.toastError("Copy failed");
            }
        },
    },
};
</script>

<style lang="scss" scoped>
@import "../theme/tokens.scss";

.modal-backdrop-mk {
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

.modal-box-mk {
    background: var(--bs-body-bg, #fff);
    border: 1px solid rgba(var(--bs-border-color-rgb, 0, 0, 0), 0.15);
    border-radius: 10px;
    width: 760px;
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

.mk-form-card {
    padding: 12px;
    border-radius: 8px;
    border: 1px solid rgba(var(--bs-primary-rgb), 0.3);
    background: rgba(var(--bs-primary-rgb), 0.05);
}

.mk-root-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
}

.mk-root-card {
    padding: 12px;
    border-radius: 8px;
    border: 1px solid rgba(var(--bs-border-color-rgb, 0, 0, 0), 0.14);

    .dark & {
        background-color: $dark-bg2;
        border-color: $dark-border-color;
    }
}

.mk-remote-grid {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 8px;
    border-top: 1px dashed rgba(var(--bs-border-color-rgb, 0, 0, 0), 0.12);
}

.mk-remote-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
}

.mk-code-text {
    font-size: 12px;
    word-break: break-all;
}

@media (max-width: 767.98px) {
    .modal-backdrop-mk {
        padding: 0;
        align-items: flex-end;
    }

    .modal-box-mk {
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

    .mk-copy-btn,
    .mk-open-btn {
        width: 100%;
    }
}
</style>
