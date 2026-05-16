<template>
    <div class="offcanvas offcanvas-end" tabindex="-1" ref="assetDrawer" id="assetDrawer" aria-labelledby="assetDrawerLabel">
        <div class="offcanvas-header">
            <h5 class="offcanvas-title" id="assetDrawerLabel">
                <font-awesome-icon icon="box" class="me-2" />
                {{ $t("Device Asset Details") }}
            </h5>
            <button type="button" class="btn-close text-reset" data-bs-dismiss="offcanvas" aria-label="Close"></button>
        </div>
        <div class="offcanvas-body">
            <div v-if="loading" class="text-center mt-5">
                <div class="spinner-border" role="status"></div>
            </div>
            <div v-else>
                <form @submit.prevent="saveAsset">
                    <div class="mb-3">
                        <label class="form-label">{{ $t("Asset Code") }}</label>
                        <input type="text" class="form-control" v-model="asset.asset_code" placeholder="e.g. AST-10001" />
                    </div>
                    <div class="mb-3">
                        <label class="form-label">{{ $t("Serial Number") }}</label>
                        <input type="text" class="form-control" v-model="asset.serial_number" />
                    </div>
                    <div class="row">
                        <div class="col-md-6 mb-3">
                            <label class="form-label">{{ $t("Model") }}</label>
                            <input type="text" class="form-control" v-model="asset.model" />
                        </div>
                        <div class="col-md-6 mb-3">
                            <label class="form-label">{{ $t("Vendor") }}</label>
                            <input type="text" class="form-control" v-model="asset.vendor" />
                        </div>
                    </div>
                    <div class="mb-3">
                        <label class="form-label">{{ $t("Install Date") }}</label>
                        <input type="date" class="form-control" v-model="asset.install_date" />
                    </div>
                    
                    <h6 class="mt-4 border-bottom pb-2">{{ $t("Customer & Location") }}</h6>
                    <div class="mb-3">
                        <label class="form-label">{{ $t("Customer Name") }}</label>
                        <input type="text" class="form-control" v-model="asset.customer_name" />
                    </div>
                    <div class="mb-3">
                        <label class="form-label">{{ $t("Contact Info") }}</label>
                        <input type="text" class="form-control" v-model="asset.contact" />
                    </div>
                    <div class="mb-3">
                        <label class="form-label">{{ $t("Location Note") }}</label>
                        <input type="text" class="form-control" v-model="asset.location_note" />
                    </div>

                    <h6 class="mt-4 border-bottom pb-2">{{ $t("Maintenance & Warranty") }}</h6>
                    <div class="row">
                        <div class="col-md-6 mb-3">
                            <label class="form-label">{{ $t("Status") }}</label>
                            <select class="form-select" v-model="asset.maintenance_status">
                                <option value="Active">Active</option>
                                <option value="In Repair">In Repair</option>
                                <option value="Retired">Retired</option>
                            </select>
                        </div>
                        <div class="col-md-6 mb-3">
                            <label class="form-label">{{ $t("Warranty Expiry") }}</label>
                            <input type="date" class="form-control" v-model="asset.warranty_expiry" />
                        </div>
                    </div>

                    <div class="mb-3">
                        <label class="form-label">{{ $t("Notes") }}</label>
                        <textarea class="form-control" v-model="asset.notes" rows="3"></textarea>
                    </div>

                    <!-- Tags / Custom logic can be added here if needed -->

                    <div class="mt-4 d-flex justify-content-between">
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="offcanvas">
                            {{ $t("Cancel") }}
                        </button>
                        <button type="submit" class="btn btn-primary" :disabled="saving">
                            <div v-if="saving" class="spinner-border spinner-border-sm me-1"></div>
                            {{ $t("Save Asset") }}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    </div>
</template>

<script>
import { Offcanvas } from "bootstrap";
import { useToast } from "vue-toastification";

const toast = useToast();

export default {
    name: "AssetDrawer",
    data() {
        return {
            monitorId: null,
            offcanvas: null,
            loading: false,
            saving: false,
            asset: {
                asset_code: "",
                serial_number: "",
                model: "",
                vendor: "",
                install_date: "",
                customer_name: "",
                contact: "",
                location_note: "",
                maintenance_status: "Active",
                warranty_expiry: "",
                notes: "",
                tags_json: [],
                custom_json: {}
            }
        };
    },
    mounted() {
        this.offcanvas = new Offcanvas(this.$refs.assetDrawer);
    },
    methods: {
        open(monitorId) {
            this.monitorId = monitorId;
            this.resetForm();
            this.loadAsset();
            this.offcanvas.show();
        },
        close() {
            this.offcanvas.hide();
        },
        resetForm() {
            this.asset = {
                asset_code: "", serial_number: "", model: "", vendor: "",
                install_date: "", customer_name: "", contact: "", location_note: "",
                maintenance_status: "Active", warranty_expiry: "", notes: "",
                tags_json: [], custom_json: {}
            };
        },
        loadAsset() {
            this.loading = true;
            this.$root.getSocket().emit("getAsset", this.monitorId, (res) => {
                this.loading = false;
                if (res.ok) {
                    if (res.asset) {
                        // Merge fields
                        Object.assign(this.asset, res.asset);
                        // Convert dates for input[type=date] YYYY-MM-DD
                        if (this.asset.install_date) this.asset.install_date = this.asset.install_date.split('T')[0];
                        if (this.asset.warranty_expiry) this.asset.warranty_expiry = this.asset.warranty_expiry.split('T')[0];
                    }
                } else {
                    toast.error(res.msg);
                }
            });
        },
        saveAsset() {
            this.saving = true;
            this.$root.getSocket().emit("upsertAsset", this.monitorId, this.asset, (res) => {
                this.saving = false;
                if (res.ok) {
                    toast.success(this.$t("Asset saved successfully"));
                    this.close();
                } else {
                    toast.error(res.msg);
                }
            });
        }
    }
};
</script>

<style scoped>
.offcanvas {
    width: 450px;
}
</style>
