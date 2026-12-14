<template>
    <div
        class="modal-backdrop-kml"
        role="dialog"
        aria-modal="true"
        @click.self="$emit('close')"
    >
        <div class="modal-box-kml shadow-lg">
            <div class="modal-box-header d-flex justify-content-between align-items-center gap-2">
                <span class="fw-bold d-flex align-items-center gap-2">
                    <font-awesome-icon icon="globe" class="text-primary" />
                    {{ $t("kml_import_title") }}
                </span>
                <button type="button" class="btn-close" :aria-label="$t('Close')" @click="$emit('close')"></button>
            </div>

            <div class="modal-box-body">
                <div class="alert alert-info py-2 small mb-3">
                    {{ $t("kml_import_desc") }}
                </div>

                <div v-if="errorMsg" class="alert alert-danger py-2 small mb-3">
                    {{ errorMsg }}
                </div>

                <!-- Step 1: Region + File -->
                <div class="row g-2 mb-3">
                    <div class="col-12 col-md-5">
                        <label class="form-label form-label-sm mb-1 fw-semibold">{{ $t("Region") }} *</label>
                        <select
                            v-if="!$root.isAdmin && allowedRegionList.length > 0"
                            v-model="selectedRegion"
                            class="form-select form-select-sm"
                        >
                            <option value="">— {{ $t("Region") }} —</option>
                            <option v-for="r in allowedRegionList" :key="r" :value="r">{{ r }}</option>
                        </select>
                        <template v-else>
                            <input
                                v-model.trim="selectedRegion"
                                type="text"
                                class="form-control form-control-sm"
                                list="kml-region-list"
                                :placeholder="$t('xnet_stale_region_placeholder')"
                            />
                            <datalist id="kml-region-list">
                                <option v-for="r in regionSuggestions" :key="r" :value="r" />
                            </datalist>
                        </template>
                    </div>

                    <div class="col-12 col-md-7">
                        <label class="form-label form-label-sm mb-1 fw-semibold">{{ $t("kml_file_label") }} *</label>
                        <input
                            ref="fileInput"
                            type="file"
                            accept=".kml,.kmz,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz"
                            class="form-control form-control-sm"
                            @change="onFileSelected"
                        />
                    </div>
                </div>

                <div class="d-flex flex-wrap gap-2 mb-3">
                    <button
                        type="button"
                        class="btn btn-primary btn-sm"
                        :disabled="busy || !selectedRegion || !filePayload"
                        @click="runImport(true)"
                    >
                        <font-awesome-icon :icon="busy ? 'spinner' : 'search'" :spin="busy" class="me-1" />
                        {{ $t("kml_preview_btn") }}
                    </button>

                    <button
                        v-if="previewResult && (previewResult.created > 0 || previewResult.updated > 0)"
                        type="button"
                        class="btn btn-success btn-sm fw-bold"
                        :disabled="busy"
                        @click="runImport(false)"
                    >
                        <font-awesome-icon :icon="busy ? 'spinner' : 'check'" :spin="busy" class="me-1" />
                        {{ $t("kml_confirm_btn") }} ({{ previewResult.created + previewResult.updated }})
                    </button>
                </div>

                <!-- Preview / Result Summary -->
                <div v-if="previewResult" class="mt-2">
                    <div class="d-flex flex-wrap gap-2 mb-2">
                        <span class="badge bg-secondary">{{ $t("Total") }}: {{ previewResult.total }}</span>
                        <span class="badge bg-success">{{ $t("kml_stat_create") }}: {{ previewResult.created }}</span>
                        <span class="badge bg-primary">{{ $t("kml_stat_update") }}: {{ previewResult.updated }}</span>
                        <span v-if="previewResult.errors > 0" class="badge bg-danger">
                            {{ $t("kml_stat_error") }}: {{ previewResult.errors }}
                        </span>
                    </div>

                    <div class="table-responsive kml-preview-table">
                        <table class="table table-sm table-hover align-middle mb-0">
                            <thead>
                                <tr>
                                    <th>#</th>
                                    <th>{{ $t("Name") }}</th>
                                    <th>IP</th>
                                    <th>{{ $t("geoCoordinates") }}</th>
                                    <th>{{ $t("Action") }}</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr v-for="row in previewResult.rows.slice(0, 200)" :key="row.index">
                                    <td class="small text-muted">{{ row.index }}</td>
                                    <td class="small fw-semibold">{{ row.name }}</td>
                                    <td class="small font-monospace">{{ row.ip || "-" }}</td>
                                    <td class="small font-monospace">
                                        <span v-if="row.latitude != null && row.longitude != null">
                                            {{ row.latitude }}, {{ row.longitude }}
                                        </span>
                                        <span v-else class="text-danger">-</span>
                                    </td>
                                    <td>
                                        <span v-if="row.action === 'create'" class="badge bg-success">{{ $t("kml_stat_create") }}</span>
                                        <span v-else-if="row.action === 'update'" class="badge bg-primary">{{ $t("kml_stat_update") }}</span>
                                        <span v-else class="badge bg-danger" :title="row.reason">{{ row.reason || $t("kml_stat_error") }}</span>
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>

            <div class="modal-box-footer d-flex justify-content-end">
                <button type="button" class="btn btn-secondary btn-sm" @click="$emit('close')">
                    {{ $t("Close") }}
                </button>
            </div>
        </div>
    </div>
</template>

<script>
export default {
    name: "InventoryKmlImportModal",
    props: {
        regionOptions: {
            type: Array,
            default: () => [],
        },
    },
    emits: ["close", "imported"],
    data() {
        return {
            selectedRegion: "",
            fileName: "",
            filePayload: null,
            busy: false,
            errorMsg: null,
            previewResult: null,
        };
    },
    computed: {
        allowedRegionList() {
            return Array.isArray(this.$root.employeeProfile?.allowedRegions)
                ? this.$root.employeeProfile.allowedRegions
                : [];
        },
        regionSuggestions() {
            const set = new Set();
            for (const opt of this.regionOptions || []) {
                const name = typeof opt === "string" ? opt : opt?.name;
                if (name && String(name).trim()) set.add(String(name).trim());
            }
            return Array.from(set).sort();
        },
    },
    methods: {
        onFileSelected(event) {
            this.errorMsg = null;
            this.previewResult = null;
            const file = event?.target?.files?.[0];
            if (!file) {
                this.filePayload = null;
                return;
            }
            this.fileName = file.name;
            const isKmz = file.name.toLowerCase().endsWith(".kmz");
            const reader = new FileReader();
            reader.onload = () => {
                if (isKmz) {
                    const dataUrl = String(reader.result || "");
                    this.filePayload = { kmzBase64: dataUrl };
                } else {
                    this.filePayload = { kmlText: String(reader.result || "") };
                }
            };
            reader.onerror = () => {
                this.errorMsg = "Failed to read file.";
                this.filePayload = null;
            };
            if (isKmz) {
                reader.readAsDataURL(file);
            } else {
                reader.readAsText(file, "utf-8");
            }
        },

        runImport(dryRun) {
            if (!this.selectedRegion || !this.filePayload) return;
            this.busy = true;
            this.errorMsg = null;
            this.$root.getSocket().emit(
                "importInventoryKml",
                {
                    region: this.selectedRegion,
                    ...this.filePayload,
                    dryRun,
                },
                (res) => {
                    this.busy = false;
                    if (res && res.ok && res.data) {
                        this.previewResult = res.data;
                        if (!dryRun) {
                            this.$root.toastSuccess(
                                this.$t("kml_import_done", {
                                    created: res.data.created,
                                    updated: res.data.updated,
                                })
                            );
                            this.$emit("imported", res.data);
                        }
                    } else {
                        this.errorMsg = res?.msg || "KML/KMZ import failed";
                    }
                }
            );
        },
    },
};
</script>

<style scoped lang="scss">
.modal-backdrop-kml {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.55);
    z-index: 1060;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
}

.modal-box-kml {
    width: 100%;
    max-width: 780px;
    max-height: 90vh;
    display: flex;
    flex-direction: column;
    border-radius: 12px;
    background: var(--bs-body-bg, #fff);
    overflow: hidden;
}

.modal-box-header,
.modal-box-footer {
    padding: 12px 16px;
    border-bottom: 1px solid rgba(128, 128, 128, 0.2);
}

.modal-box-footer {
    border-bottom: none;
    border-top: 1px solid rgba(128, 128, 128, 0.2);
}

.modal-box-body {
    padding: 16px;
    overflow-y: auto;
}

.kml-preview-table {
    max-height: 300px;
    overflow-y: auto;
    border: 1px solid rgba(128, 128, 128, 0.2);
    border-radius: 8px;
}
</style>
