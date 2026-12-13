<template>
    <div
        class="modal-backdrop-csv"
        role="dialog"
        aria-modal="true"
        aria-labelledby="inv-csv-import-title"
        @click.self="handleClose"
    >
        <div class="modal-box-csv shadow-lg">
            <!-- Header -->
            <div class="modal-box-header d-flex justify-content-between align-items-center">
                <span id="inv-csv-import-title" class="fw-bold d-flex align-items-center gap-2">
                    <font-awesome-icon icon="upload" class="text-primary" />
                    {{ $t("inv_csv_title") }}
                </span>
                <button
                    type="button"
                    class="btn-close"
                    :disabled="busy"
                    :aria-label="$t('Close')"
                    @click="handleClose"
                ></button>
            </div>

            <!-- Body -->
            <div class="modal-box-body">
                <!-- Error Banner -->
                <div v-if="requestError" class="alert alert-danger py-2 small mb-3 d-flex align-items-center gap-2">
                    <font-awesome-icon icon="times-circle" />
                    <span>{{ requestError }}</span>
                </div>

                <!-- ── STEP 1: Select or Paste CSV ─────────────────────────────── -->
                <template v-if="step === 'input'">
                    <div class="template-hint mb-3 d-flex justify-content-between align-items-center flex-wrap gap-2">
                        <div class="small">
                            <div class="fw-semibold mb-1">{{ $t("inv_csv_template_label") }}</div>
                            <code class="template-cols">asset_code,mac_address,serial_number,vendor,device_model,last_known_ip[,warehouse_location,latitude,longitude]</code>
                        </div>
                        <button
                            type="button"
                            class="btn btn-outline-primary btn-sm"
                            @click="downloadTemplate"
                        >
                            <font-awesome-icon icon="file" class="me-1" />
                            {{ $t("inv_csv_download_template") }}
                        </button>
                    </div>

                    <!-- Dropzone -->
                    <div
                        class="csv-dropzone mb-3"
                        :class="{ 'is-dragover': isDragging }"
                        @dragover.prevent="isDragging = true"
                        @dragleave.prevent="isDragging = false"
                        @drop.prevent="onDropFile"
                        @click="$refs.fileInput.click()"
                    >
                        <input
                            ref="fileInput"
                            type="file"
                            accept=".csv,text/csv,.txt"
                            class="d-none"
                            @change="onFileSelected"
                        >
                        <font-awesome-icon icon="upload" class="dropzone-icon mb-2 text-primary" />
                        <div class="fw-semibold small">
                            {{ fileName ? fileName : $t("inv_csv_drop_hint") }}
                        </div>
                        <div class="text-muted mt-1" style="font-size: 12px;">
                            {{ $t("inv_csv_size_hint") }}
                        </div>
                    </div>

                    <!-- Direct Paste / Edit Textarea -->
                    <div class="mb-2">
                        <label for="inv-csv-textarea" class="form-label form-label-sm fw-semibold mb-1">
                            {{ $t("inv_csv_paste_label") }}
                        </label>
                        <textarea
                            id="inv-csv-textarea"
                            v-model="csvText"
                            rows="6"
                            class="form-control form-control-sm font-monospace csv-textarea"
                            :placeholder="samplePlaceholder"
                            spellcheck="false"
                        ></textarea>
                    </div>
                </template>

                <!-- ── STEP 2: Dry-Run Pre-Validation Report ───────────────────── -->
                <template v-else-if="step === 'preview' && dryRunResult">
                    <div class="summary-grid mb-3">
                        <div class="summary-card">
                            <div class="summary-label">{{ $t("inv_csv_total_rows") }}</div>
                            <div class="summary-value">{{ dryRunResult.totalRows }}</div>
                        </div>
                        <div class="summary-card summary-valid">
                            <div class="summary-label">{{ $t("inv_csv_valid_rows") }}</div>
                            <div class="summary-value">{{ dryRunResult.validCount }}</div>
                        </div>
                        <div class="summary-card summary-dup">
                            <div class="summary-label">{{ $t("inv_csv_duplicate_rows") }}</div>
                            <div class="summary-value">{{ dryRunResult.duplicateCount }}</div>
                        </div>
                        <div class="summary-card summary-err">
                            <div class="summary-label">{{ $t("inv_csv_error_rows") }}</div>
                            <div class="summary-value">{{ dryRunResult.errorCount }}</div>
                        </div>
                    </div>

                    <div
                        v-if="dryRunResult.errorCount > 0 || dryRunResult.duplicateCount > 0"
                        class="alert alert-warning py-2 small mb-3 d-flex align-items-start gap-2"
                    >
                        <font-awesome-icon icon="exclamation-triangle" class="mt-1 flex-shrink-0" />
                        <span>
                            {{ $t("inv_csv_dryrun_notice", {
                                valid: dryRunResult.validCount,
                                dup: dryRunResult.duplicateCount,
                                err: dryRunResult.errorCount
                            }) }}
                        </span>
                    </div>
                    <div
                        v-else
                        class="alert alert-success py-2 small mb-3 d-flex align-items-center gap-2"
                    >
                        <font-awesome-icon icon="check-circle" />
                        <span>{{ $t("inv_csv_dryrun_all_valid", { valid: dryRunResult.validCount }) }}</span>
                    </div>

                    <!-- Result Tabs -->
                    <div class="btn-group btn-group-sm mb-2" role="group">
                        <button
                            type="button"
                            class="btn"
                            :class="activeTab === 'errors' ? 'btn-danger' : 'btn-outline-secondary'"
                            @click="activeTab = 'errors'"
                        >
                            {{ $t("inv_csv_tab_errors") }} ({{ dryRunResult.errorCount }})
                        </button>
                        <button
                            type="button"
                            class="btn"
                            :class="activeTab === 'duplicates' ? 'btn-warning' : 'btn-outline-secondary'"
                            @click="activeTab = 'duplicates'"
                        >
                            {{ $t("inv_csv_tab_duplicates") }} ({{ dryRunResult.duplicateCount }})
                        </button>
                        <button
                            type="button"
                            class="btn"
                            :class="activeTab === 'valid' ? 'btn-success' : 'btn-outline-secondary'"
                            @click="activeTab = 'valid'"
                        >
                            {{ $t("inv_csv_tab_valid") }} ({{ dryRunResult.validCount }})
                        </button>
                    </div>

                    <!-- Tab Tables -->
                    <div class="report-table-wrap">
                        <!-- Errors -->
                        <table v-if="activeTab === 'errors'" class="table table-sm table-hover mb-0 csv-report-table">
                            <thead>
                                <tr>
                                    <th style="width: 68px;">{{ $t("inv_csv_col_line") }}</th>
                                    <th>asset_code</th>
                                    <th>MAC</th>
                                    <th>SN</th>
                                    <th>{{ $t("inv_csv_col_reason") }}</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr v-for="row in dryRunResult.errors" :key="'err-' + row.rowNumber">
                                    <td class="font-monospace">#{{ row.rowNumber }}</td>
                                    <td>{{ row.asset_code || "—" }}</td>
                                    <td class="font-monospace">{{ row.mac_address || "—" }}</td>
                                    <td class="font-monospace">{{ row.serial_number || "—" }}</td>
                                    <td class="text-danger">{{ row.reasons.join("; ") }}</td>
                                </tr>
                                <tr v-if="dryRunResult.errors.length === 0">
                                    <td colspan="5" class="text-center text-muted py-3">{{ $t("inv_csv_no_errors") }}</td>
                                </tr>
                            </tbody>
                        </table>

                        <!-- Duplicates -->
                        <table v-else-if="activeTab === 'duplicates'" class="table table-sm table-hover mb-0 csv-report-table">
                            <thead>
                                <tr>
                                    <th style="width: 68px;">{{ $t("inv_csv_col_line") }}</th>
                                    <th>asset_code</th>
                                    <th>MAC</th>
                                    <th>SN</th>
                                    <th>{{ $t("inv_csv_col_reason") }}</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr v-for="row in dryRunResult.duplicates" :key="'dup-' + row.rowNumber">
                                    <td class="font-monospace">#{{ row.rowNumber }}</td>
                                    <td>{{ row.asset_code || "—" }}</td>
                                    <td class="font-monospace">{{ row.mac_address || "—" }}</td>
                                    <td class="font-monospace">{{ row.serial_number || "—" }}</td>
                                    <td class="text-warning-emphasis">{{ row.reasons.join("; ") }}</td>
                                </tr>
                                <tr v-if="dryRunResult.duplicates.length === 0">
                                    <td colspan="5" class="text-center text-muted py-3">{{ $t("inv_csv_no_duplicates") }}</td>
                                </tr>
                            </tbody>
                        </table>

                        <!-- Valid Preview -->
                        <table v-else class="table table-sm table-hover mb-0 csv-report-table">
                            <thead>
                                <tr>
                                    <th style="width: 68px;">{{ $t("inv_csv_col_line") }}</th>
                                    <th>asset_code</th>
                                    <th>MAC</th>
                                    <th>SN</th>
                                    <th>Vendor / Model</th>
                                    <th>last_known_ip</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr v-for="row in validPreviewRows" :key="'val-' + row.rowNumber">
                                    <td class="font-monospace">#{{ row.rowNumber }}</td>
                                    <td class="fw-semibold">{{ row.asset_code || "—" }}</td>
                                    <td class="font-monospace">{{ row.mac_address || "—" }}</td>
                                    <td class="font-monospace">{{ row.serial_number || "—" }}</td>
                                    <td>{{ [row.vendor, row.device_model].filter(Boolean).join(" / ") || "—" }}</td>
                                    <td class="font-monospace">{{ row.last_known_ip || "—" }}</td>
                                </tr>
                                <tr v-if="validPreviewRows.length === 0">
                                    <td colspan="6" class="text-center text-muted py-3">{{ $t("inv_csv_no_valid") }}</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                    <div v-if="dryRunResult.previewTruncated && activeTab === 'valid'" class="text-muted small mt-1">
                        {{ $t("inv_csv_preview_truncated") }}
                    </div>
                </template>

                <!-- ── STEP 3: Execution Result Summary ────────────────────────── -->
                <template v-else-if="step === 'result' && executeResult">
                    <div class="alert alert-success py-2 small mb-3 d-flex align-items-center gap-2">
                        <font-awesome-icon icon="check-circle" />
                        <span>
                            {{ $t("inv_csv_import_done", {
                                imported: executeResult.importedCount,
                                skipped: executeResult.skippedCount,
                                err: executeResult.errorCount
                            }) }}
                        </span>
                    </div>

                    <div class="summary-grid mb-3">
                        <div class="summary-card">
                            <div class="summary-label">{{ $t("inv_csv_total_rows") }}</div>
                            <div class="summary-value">{{ executeResult.totalRows }}</div>
                        </div>
                        <div class="summary-card summary-valid">
                            <div class="summary-label">{{ $t("inv_csv_imported_rows") }}</div>
                            <div class="summary-value">{{ executeResult.importedCount }}</div>
                        </div>
                        <div class="summary-card summary-dup">
                            <div class="summary-label">{{ $t("inv_csv_skipped_rows") }}</div>
                            <div class="summary-value">{{ executeResult.skippedCount }}</div>
                        </div>
                        <div class="summary-card summary-err">
                            <div class="summary-label">{{ $t("inv_csv_error_rows") }}</div>
                            <div class="summary-value">{{ executeResult.errorCount }}</div>
                        </div>
                    </div>

                    <div v-if="executeResult.backupFile" class="text-muted small mb-3 d-flex align-items-center gap-2">
                        <font-awesome-icon icon="info-circle" class="text-info" />
                        <span>{{ $t("inv_csv_backup_created", { file: executeResult.backupFile }) }}</span>
                    </div>

                    <!-- Skipped Duplicates & Errors Details -->
                    <div v-if="executeResult.duplicates.length > 0 || executeResult.errors.length > 0" class="report-table-wrap">
                        <table class="table table-sm table-hover mb-0 csv-report-table">
                            <thead>
                                <tr>
                                    <th style="width: 68px;">{{ $t("inv_csv_col_line") }}</th>
                                    <th style="width: 96px;">{{ $t("inv_csv_col_status") }}</th>
                                    <th>asset_code</th>
                                    <th>MAC / SN</th>
                                    <th>{{ $t("inv_csv_col_reason") }}</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr v-for="row in executeResult.duplicates" :key="'res-dup-' + row.rowNumber">
                                    <td class="font-monospace">#{{ row.rowNumber }}</td>
                                    <td><span class="badge bg-warning text-dark">{{ $t("inv_csv_badge_skipped") }}</span></td>
                                    <td>{{ row.asset_code || "—" }}</td>
                                    <td class="font-monospace">{{ [row.mac_address, row.serial_number].filter(Boolean).join(" / ") || "—" }}</td>
                                    <td>{{ row.reasons.join("; ") }}</td>
                                </tr>
                                <tr v-for="row in executeResult.errors" :key="'res-err-' + row.rowNumber">
                                    <td class="font-monospace">#{{ row.rowNumber }}</td>
                                    <td><span class="badge bg-danger">{{ $t("inv_csv_badge_error") }}</span></td>
                                    <td>{{ row.asset_code || "—" }}</td>
                                    <td class="font-monospace">{{ [row.mac_address, row.serial_number].filter(Boolean).join(" / ") || "—" }}</td>
                                    <td class="text-danger">{{ row.reasons.join("; ") }}</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                </template>
            </div>

            <!-- Footer -->
            <div class="modal-box-footer d-flex justify-content-between align-items-center gap-2">
                <div>
                    <button
                        v-if="step === 'preview'"
                        type="button"
                        class="btn btn-outline-secondary btn-sm"
                        :disabled="busy"
                        @click="backToInput"
                    >
                        ← {{ $t("inv_csv_back") }}
                    </button>
                    <button
                        v-if="step === 'result'"
                        type="button"
                        class="btn btn-outline-primary btn-sm"
                        @click="resetAll"
                    >
                        {{ $t("inv_csv_import_another") }}
                    </button>
                </div>

                <div class="d-flex gap-2">
                    <button
                        type="button"
                        class="btn btn-secondary btn-sm"
                        :disabled="busy"
                        @click="handleClose"
                    >
                        {{ step === "result" ? $t("Close") : $t("Cancel") }}
                    </button>

                    <button
                        v-if="step === 'input'"
                        type="button"
                        class="btn btn-primary btn-sm"
                        :disabled="busy || !csvText.trim()"
                        @click="runDryRun"
                    >
                        <font-awesome-icon v-if="busy" icon="spinner" spin class="me-1" />
                        {{ busy ? $t("inv_csv_validating") : $t("inv_csv_run_dryrun") }}
                    </button>

                    <button
                        v-if="step === 'preview'"
                        type="button"
                        class="btn btn-success btn-sm fw-bold"
                        :disabled="busy || !dryRunResult || dryRunResult.validCount === 0"
                        @click="confirmImport"
                    >
                        <font-awesome-icon v-if="busy" icon="spinner" spin class="me-1" />
                        <font-awesome-icon v-else icon="check" class="me-1" />
                        {{ busy ? $t("inv_csv_importing") : $t("inv_csv_confirm_import", { count: dryRunResult ? dryRunResult.validCount : 0 }) }}
                    </button>
                </div>
            </div>
        </div>
    </div>
</template>

<script>
const TEMPLATE_CSV = [
    "asset_code,mac_address,serial_number,vendor,device_model,last_known_ip",
    "ASSET-001,00:11:22:33:44:55,SN-998822,Cisco,C9200-24T,192.168.1.10",
    "ASSET-002,00:11:22:33:44:66,SN-998823,Mikrotik,RB750Gr3,192.168.1.11",
].join("\n");

const MAX_FILE_BYTES = 5 * 1024 * 1024;

export default {
    name: "InventoryCsvImportModal",
    emits: ["close", "imported"],

    data() {
        return {
            step: "input", // "input" | "preview" | "result"
            busy: false,
            isDragging: false,
            fileName: "",
            csvText: "",
            requestError: null,
            dryRunResult: null,
            executeResult: null,
            activeTab: "valid", // "errors" | "duplicates" | "valid"
            samplePlaceholder: TEMPLATE_CSV,
        };
    },

    computed: {
        validPreviewRows() {
            if (!this.dryRunResult || !Array.isArray(this.dryRunResult.preview)) {
                return [];
            }
            return this.dryRunResult.preview.filter((r) => r.status === "valid");
        },
    },

    mounted() {
        this._onKeyDown = (e) => {
            if (e.key === "Escape" && !this.busy) {
                this.handleClose();
            }
        };
        window.addEventListener("keydown", this._onKeyDown);
    },

    beforeUnmount() {
        if (this._onKeyDown) {
            window.removeEventListener("keydown", this._onKeyDown);
        }
    },

    methods: {
        handleClose() {
            if (this.busy) {
                return;
            }
            this.$emit("close");
        },

        backToInput() {
            this.requestError = null;
            this.step = "input";
        },

        resetAll() {
            this.step = "input";
            this.fileName = "";
            this.csvText = "";
            this.requestError = null;
            this.dryRunResult = null;
            this.executeResult = null;
            if (this.$refs.fileInput) {
                this.$refs.fileInput.value = "";
            }
        },

        downloadTemplate() {
            const blob = new Blob(["\uFEFF" + TEMPLATE_CSV + "\n"], { type: "text/csv;charset=utf-8;" });
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.setAttribute("download", "xnet_inventory_template.csv");
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);
        },

        onFileSelected(event) {
            const file = event.target?.files?.[0];
            if (file) {
                this.readCsvFile(file);
            }
        },

        onDropFile(event) {
            this.isDragging = false;
            const file = event.dataTransfer?.files?.[0];
            if (file) {
                this.readCsvFile(file);
            }
        },

        readCsvFile(file) {
            this.requestError = null;
            if (file.size > MAX_FILE_BYTES) {
                this.requestError = this.$t("inv_csv_file_too_large");
                return;
            }
            this.fileName = file.name;
            const reader = new FileReader();
            reader.onload = (e) => {
                this.csvText = String(e.target?.result || "");
            };
            reader.onerror = () => {
                this.requestError = this.$t("inv_csv_file_read_error");
            };
            reader.readAsText(file, "UTF-8");
        },

        runDryRun() {
            if (!this.csvText.trim() || this.busy) {
                return;
            }
            this.busy = true;
            this.requestError = null;
            this.$root.getSocket().emit(
                "importInventoryAssetsCsv",
                { csvText: this.csvText, dryRun: true },
                (res) => {
                    this.busy = false;
                    if (res && res.ok) {
                        this.dryRunResult = res.data;
                        if (res.data.errorCount > 0) {
                            this.activeTab = "errors";
                        } else if (res.data.duplicateCount > 0) {
                            this.activeTab = "duplicates";
                        } else {
                            this.activeTab = "valid";
                        }
                        this.step = "preview";
                    } else {
                        this.requestError = res?.msg || this.$t("inv_csv_dryrun_failed");
                    }
                }
            );
        },

        confirmImport() {
            if (!this.csvText.trim() || this.busy) {
                return;
            }
            this.busy = true;
            this.requestError = null;
            this.$root.getSocket().emit(
                "importInventoryAssetsCsv",
                { csvText: this.csvText, dryRun: false },
                (res) => {
                    this.busy = false;
                    if (res && res.ok) {
                        this.executeResult = res.data;
                        this.step = "result";
                        if (res.data.importedCount > 0) {
                            this.$emit("imported", res.data);
                        }
                    } else {
                        this.requestError = res?.msg || this.$t("inv_csv_import_failed");
                    }
                }
            );
        },
    },
};
</script>

<style lang="scss" scoped>
@import "../theme/tokens.scss";

.modal-backdrop-csv {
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

.modal-box-csv {
    background: var(--bs-body-bg, #fff);
    border: 1px solid rgba(var(--bs-border-color-rgb, 0, 0, 0), 0.15);
    border-radius: 10px;
    width: 780px;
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

.template-hint {
    padding: 10px 12px;
    border-radius: 8px;
    background: rgba(var(--bs-primary-rgb), 0.06);
    border: 1px solid rgba(var(--bs-primary-rgb), 0.2);
}

.template-cols {
    font-size: 12px;
    word-break: break-all;
}

.csv-dropzone {
    border: 2px dashed rgba(var(--bs-primary-rgb), 0.35);
    border-radius: 8px;
    padding: 20px 16px;
    text-align: center;
    cursor: pointer;
    transition: border-color 0.15s ease, background-color 0.15s ease;

    &:hover,
    &.is-dragover {
        border-color: var(--bs-primary);
        background: rgba(var(--bs-primary-rgb), 0.06);
    }
}

.dropzone-icon {
    font-size: 22px;
}

.csv-textarea {
    font-size: 12px;
    line-height: 1.45;
    resize: vertical;
}

.summary-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 10px;

    @media (max-width: 576px) {
        grid-template-columns: repeat(2, minmax(0, 1fr));
    }
}

.summary-card {
    padding: 10px 12px;
    border-radius: 8px;
    border: 1px solid rgba(var(--bs-border-color-rgb, 0, 0, 0), 0.15);
    background: rgba(var(--bs-secondary-rgb, 108, 117, 125), 0.06);

    .dark & {
        border-color: $dark-border-color;
        background: rgba(255, 255, 255, 0.03);
    }

    &.summary-valid {
        border-color: rgba(40, 167, 69, 0.35);
        .summary-value { color: #28a745; }
    }

    &.summary-dup {
        border-color: rgba(255, 193, 7, 0.45);
        .summary-value { color: #d97706; }
    }

    &.summary-err {
        border-color: rgba(220, 53, 69, 0.4);
        .summary-value { color: #dc3545; }
    }
}

.summary-label {
    font-size: 11px;
    color: var(--bs-secondary);
}

.summary-value {
    font-size: 20px;
    font-weight: 700;
    line-height: 1.25;
}

.report-table-wrap {
    max-height: 280px;
    overflow-y: auto;
    border: 1px solid rgba(var(--bs-border-color-rgb, 0, 0, 0), 0.15);
    border-radius: 6px;

    .dark & {
        border-color: $dark-border-color;
    }
}

.csv-report-table {
    font-size: 12px;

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

@media (max-width: 767.98px) {
    .modal-backdrop-csv {
        padding: 0;
        align-items: flex-end;
    }

    .modal-box-csv {
        width: 100vw;
        max-width: 100vw;
        height: 100dvh;
        max-height: 100dvh;
        border-radius: 0;
        border: none;
    }

    .modal-box-footer {
        padding: 12px 16px calc(12px + env(safe-area-inset-bottom));
        flex-wrap: wrap;
    }
}
</style>
