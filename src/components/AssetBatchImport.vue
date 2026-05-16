<template>
    <div class="modal fade" id="assetImportModal" tabindex="-1" ref="importModal">
        <div class="modal-dialog modal-lg">
            <div class="modal-content">
                <div class="modal-header">
                    <h5 class="modal-title">{{ $t("Asset Batch Import") }}</h5>
                    <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
                </div>
                <div class="modal-body">
                    <div class="alert alert-info">
                        <strong>{{ $t("Backup Protection:") }}</strong> {{ $t("A database backup will be created automatically before import.") }}
                    </div>
                    
                    <div class="mb-4">
                        <h6>{{ $t("Step 1: Download Template") }}</h6>
                        <button class="btn btn-outline-secondary btn-sm" @click="downloadTemplate">
                            <font-awesome-icon icon="download" class="me-1" />
                            {{ $t("Download CSV Template") }}
                        </button>
                    </div>

                    <div class="mb-3">
                        <h6>{{ $t("Step 2: Upload CSV") }}</h6>
                        <input type="file" class="form-control" accept=".csv" @change="onFileChange" />
                    </div>

                    <div v-if="parsedRows.length > 0" class="mt-4">
                        <h6>{{ $t("Preview") }} ({{ parsedRows.length }} rows)</h6>
                        <div class="table-responsive" style="max-height: 250px;">
                            <table class="table table-sm table-bordered">
                                <thead>
                                    <tr>
                                        <th>monitor_id</th>
                                        <th>asset_code</th>
                                        <th>serial_number</th>
                                        <th>model</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    <tr v-for="(row, index) in parsedRows.slice(0, 10)" :key="index">
                                        <td>{{ row.monitor_id }}</td>
                                        <td>{{ row.asset_code }}</td>
                                        <td>{{ row.serial_number }}</td>
                                        <td>{{ row.model }}</td>
                                    </tr>
                                </tbody>
                            </table>
                            <div v-if="parsedRows.length > 10" class="text-muted small">
                                ... and {{ parsedRows.length - 10 }} more rows.
                            </div>
                        </div>
                    </div>
                    
                    <div v-if="importResult" class="mt-3">
                        <div class="alert" :class="importResult.failed === 0 ? 'alert-success' : 'alert-warning'">
                            Import completed. Success: {{ importResult.success }}, Failed: {{ importResult.failed }}
                            <ul v-if="importResult.errors.length > 0" class="mb-0 mt-2 small text-danger">
                                <li v-for="(err, idx) in importResult.errors" :key="idx">{{ err }}</li>
                            </ul>
                        </div>
                    </div>
                </div>
                <div class="modal-footer d-flex justify-content-between">
                    <div>
                        <button type="button" class="btn btn-outline-info me-2" @click="doImport(true)" :disabled="parsedRows.length === 0 || loading">
                            {{ $t("Dry Run (Validate Only)") }}
                        </button>
                    </div>
                    <div>
                        <button type="button" class="btn btn-secondary me-2" data-bs-dismiss="modal">{{ $t("Close") }}</button>
                        <button type="button" class="btn btn-primary" @click="doImport(false)" :disabled="parsedRows.length === 0 || loading">
                            <div v-if="loading" class="spinner-border spinner-border-sm me-1"></div>
                            {{ $t("Import Now") }}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    </div>
</template>

<script>
import { Modal } from "bootstrap";
import { useToast } from "vue-toastification";
import Papa from "papaparse";

const toast = useToast();

export default {
    name: "AssetBatchImport",
    data() {
        return {
            modal: null,
            parsedRows: [],
            loading: false,
            importResult: null
        };
    },
    mounted() {
        this.modal = new Modal(this.$refs.importModal);
    },
    methods: {
        show() {
            this.parsedRows = [];
            this.importResult = null;
            this.modal.show();
        },
        downloadTemplate() {
            const template = "monitor_id,asset_code,serial_number,model,vendor,install_date,customer_name,contact,location_note,maintenance_status,warranty_expiry,notes\n1,AST-001,SN12345,Cisco 2960,Cisco,2023-01-01,Acme Corp,John Doe,Rack A,Active,2026-01-01,Test Note";
            const blob = new Blob([template], { type: 'text/csv;charset=utf-8;' });
            const link = document.createElement("a");
            const url = URL.createObjectURL(blob);
            link.setAttribute("href", url);
            link.setAttribute("download", "asset_import_template.csv");
            link.style.visibility = 'hidden';
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
        },
        onFileChange(e) {
            const file = e.target.files[0];
            if (!file) return;
            
            Papa.parse(file, {
                header: true,
                skipEmptyLines: true,
                complete: (results) => {
                    if (results.errors.length > 0) {
                        toast.error("CSV format error: " + results.errors[0].message);
                        return;
                    }
                    this.parsedRows = results.data;
                    this.importResult = null;
                }
            });
        },
        doImport(dryRun = false) {
            this.loading = true;
            this.importResult = null;
            
            this.$root.getSocket().emit("importAssets", this.parsedRows, dryRun, (res) => {
                this.loading = false;
                if (res.ok) {
                    this.importResult = res.result;
                    if (dryRun) {
                        toast.info(`Dry Run: ${res.result.success} OK, ${res.result.failed} Failed`);
                    } else {
                        toast.success(`Import complete!`);
                    }
                } else {
                    toast.error(res.msg);
                }
            });
        }
    }
};
</script>
