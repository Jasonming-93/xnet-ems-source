<template>
    <div class="inv-picker">
        <div class="inv-picker-header" @click="toggleExpanded">
            <span class="inv-picker-icon">📦</span>
            <span class="inv-picker-label">
                {{ selected ? `Linked: ${selected.asset_code || selected.device_model || 'Asset #' + selected.id}` : 'Link from Inventory (optional)' }}
            </span>
            <span class="inv-picker-badge" v-if="selected">
                <span class="inv-badge" :class="`badge-${selected.lifecycle_state}`">{{ selected.lifecycle_state }}</span>
            </span>
            <button v-if="selected" class="inv-clear-btn" @click.stop="clearSelection" title="Remove link">✕</button>
            <span class="inv-chevron">{{ expanded ? '▲' : '▼' }}</span>
        </div>

        <div v-if="expanded" class="inv-picker-body">
            <div v-if="loading" class="inv-loading">Loading inventory…</div>
            <div v-else-if="error" class="inv-error">{{ error }}</div>
            <template v-else>
                <input
                    v-model="search"
                    class="inv-search"
                    placeholder="Search asset code, SN, MAC, model…"
                    @click.stop
                />
                <div v-if="filteredAssets.length === 0 && !showQuickAdd" class="inv-empty">
                    No deployable assets found.
                    <a href="#" class="d-inline-block mt-2" @click.prevent="showQuickAdd = true">Quick Register Asset</a>
                </div>

                <!-- Quick Add Form -->
                <div v-if="showQuickAdd" class="inv-quick-add p-3 mb-2 rounded" style="background: rgba(var(--bs-primary-rgb), 0.05); border: 1px dashed rgba(var(--bs-primary-rgb), 0.3);">
                    <div class="d-flex justify-content-between align-items-center mb-2">
                        <span class="fw-semibold" style="font-size: 13px;">Quick Register Asset</span>
                        <button type="button" class="btn-close" style="font-size: 10px;" aria-label="Close" @click="showQuickAdd = false"></button>
                    </div>
                    <div class="row g-2">
                        <div class="col-sm-6">
                            <input v-model="quickAddData.mac_address" class="form-control form-control-sm" placeholder="MAC Address" @click.stop />
                        </div>
                        <div class="col-sm-6">
                            <input v-model="quickAddData.device_model" class="form-control form-control-sm" placeholder="Device Model" @click.stop />
                        </div>
                        <div class="col-sm-6">
                            <input v-model="quickAddData.asset_code" class="form-control form-control-sm" placeholder="Asset Code (optional)" @click.stop />
                        </div>
                        <div class="col-sm-6">
                            <button type="button" class="btn btn-sm btn-primary w-100" :disabled="!quickAddData.mac_address || !quickAddData.device_model || adding" @click.stop="submitQuickAdd">
                                {{ adding ? 'Saving...' : 'Save & Select' }}
                            </button>
                        </div>
                    </div>
                </div>
                <div class="inv-cards-grid">
                    <div
                        v-for="asset in filteredAssets"
                        :key="asset.id"
                        class="inv-asset-card"
                        :class="{ 'is-selected': selected && selected.id === asset.id }"
                        @click="selectAsset(asset)"
                    >
                        <div class="inv-card-header">
                            <span class="inv-asset-code">{{ asset.asset_code || 'No Asset Code' }}</span>
                            <span class="inv-badge" :class="`badge-${asset.lifecycle_state}`">{{ asset.lifecycle_state }}</span>
                        </div>
                        <div class="inv-card-body">
                            <div class="inv-card-row">
                                <span class="inv-card-label">Model:</span>
                                <span class="inv-card-value">{{ asset.device_model || '—' }} {{ asset.vendor ? `(${asset.vendor})` : '' }}</span>
                            </div>
                            <div class="inv-card-row">
                                <span class="inv-card-label">MAC:</span>
                                <span class="inv-card-value mono">{{ asset.mac_address || '—' }}</span>
                            </div>
                        </div>
                    </div>
                </div>
            </template>
        </div>
    </div>
</template>

<script>
export default {
    name: "InventoryPickerPanel",
    emits: ["asset-selected", "asset-cleared"],
    data() {
        return {
            expanded: false,
            loading: false,
            error: null,
            assets: [],
            search: "",
            selected: null,
            showQuickAdd: false,
            adding: false,
            quickAddData: {
                mac_address: "",
                device_model: "",
                asset_code: ""
            },
        };
    },
    computed: {
        filteredAssets() {
            let list = this.assets.filter(a => ["inventory", "staging"].includes(a.lifecycle_state));
            if (this.search.trim()) {
                const q = this.search.trim().toLowerCase();
                list = list.filter(a =>
                    (a.asset_code||"").toLowerCase().includes(q) ||
                    (a.serial_number||"").toLowerCase().includes(q) ||
                    (a.mac_address||"").toLowerCase().includes(q) ||
                    (a.device_model||"").toLowerCase().includes(q) ||
                    (a.vendor||"").toLowerCase().includes(q)
                );
            }
            return list;
        },
    },
    mounted() {
        // Lazy load: do NOT fetch on mount.
        // Assets are fetched only when the user manually expands the picker.
    },
    methods: {
        loadAssets() {
            if (this.assets.length > 0) return; // already loaded
            this.loading = true;
            this.$root.getSocket().emit("listInventoryAssets", {}, (res) => {
                this.loading = false;
                if (res.ok) {
                    this.assets = res.data || [];
                } else {
                    this.error = res.msg || "Failed to load inventory.";
                }
            });
        },
        toggleExpanded() {
            this.expanded = !this.expanded;
            if (this.expanded && this.assets.length === 0 && !this.loading) {
                this.loadAssets();
            }
        },
        selectAsset(asset) {
            this.selected = asset;
            this.expanded = false;
            this.$emit("asset-selected", asset);
        },
        clearSelection() {
            this.selected = null;
            this.$emit("asset-cleared");
        },
        submitQuickAdd() {
            this.adding = true;
            const payload = {
                mac_address: this.quickAddData.mac_address,
                device_model: this.quickAddData.device_model,
                asset_code: this.quickAddData.asset_code,
                lifecycle_state: "inventory" // default for newly added
            };
            this.$root.getSocket().emit("createInventoryAsset", payload, (res) => {
                this.adding = false;
                if (res.ok) {
                    this.showQuickAdd = false;
                    this.quickAddData = { mac_address: "", device_model: "", asset_code: "" };
                    // Reload list and automatically select the newly created one
                    this.loading = true;
                    this.$root.getSocket().emit("listInventoryAssets", {}, (listRes) => {
                        this.loading = false;
                        if (listRes.ok) {
                            this.assets = listRes.data || [];
                            const newlyAdded = this.assets.find(a => a.id === res.data.id);
                            if (newlyAdded) {
                                this.selectAsset(newlyAdded);
                            }
                        }
                    });
                } else {
                    this.error = res.msg || "Failed to create asset.";
                }
            });
        },
    },
};
</script>

<style scoped>
.inv-picker {
    border: 1px solid rgba(var(--bs-primary-rgb), 0.25);
    border-radius: 10px;
    overflow: hidden;
    background: rgba(var(--bs-primary-rgb), 0.03);
    margin-bottom: 0;
}
.inv-picker-header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 14px;
    cursor: pointer;
    user-select: none;
    font-size: 14px;
    font-weight: 500;
    transition: background 0.15s;
}
.inv-picker-header:hover { background: rgba(var(--bs-primary-rgb), 0.06); }
.inv-picker-icon { font-size: 16px; }
.inv-picker-label { flex: 1; color: var(--bs-body-color); }
.inv-picker-badge { margin-left: 4px; }
.inv-clear-btn {
    background: none; border: none; color: rgba(var(--bs-danger-rgb), 0.7);
    font-size: 14px; cursor: pointer; padding: 0 2px; line-height: 1;
    transition: color 0.15s;
}
.inv-clear-btn:hover { color: var(--bs-danger); }
.inv-chevron { font-size: 11px; color: var(--bs-secondary); }
.inv-picker-body { border-top: 1px solid rgba(var(--bs-primary-rgb), 0.15); padding: 12px; max-height: 380px; overflow-y: auto; }
.inv-search {
    width: 100%; background: var(--bs-body-bg); border: 1px solid var(--bs-border-color);
    border-radius: 7px; color: var(--bs-body-color); padding: 8px 11px;
    font-size: 13px; outline: none; margin-bottom: 12px; box-sizing: border-box;
}
.inv-search:focus { border-color: rgba(var(--bs-primary-rgb), 0.5); }
.inv-loading, .inv-empty, .inv-error {
    text-align: center; padding: 16px; font-size: 13px;
    color: var(--bs-secondary);
}
.inv-error { color: var(--bs-danger); }

.inv-cards-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
    gap: 10px;
}

.inv-asset-card {
    background: var(--bs-body-bg);
    border: 1px solid var(--bs-border-color);
    border-radius: 8px;
    padding: 10px;
    cursor: pointer;
    transition: all 0.15s ease-in-out;
}
.inv-asset-card:hover {
    border-color: rgba(var(--bs-primary-rgb), 0.5);
    box-shadow: 0 4px 12px rgba(var(--bs-primary-rgb), 0.08);
    transform: translateY(-1px);
}
.inv-asset-card.is-selected {
    background: rgba(var(--bs-primary-rgb), 0.08);
    border-color: var(--bs-primary);
    box-shadow: 0 0 0 1px var(--bs-primary);
}

.inv-card-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 8px;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--bs-border-color);
}
.inv-asset-code { font-weight: 600; font-size: 13px; color: var(--bs-body-color); }

.inv-card-body {
    display: flex;
    flex-direction: column;
    gap: 4px;
}
.inv-card-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    font-size: 12px;
}
.inv-card-label { color: var(--bs-secondary); font-size: 11px; }
.inv-card-value { color: var(--bs-body-color); text-align: right; }
.mono { font-family: monospace; font-size: 11.5px; }

.inv-badge { display: inline-block; padding: 2px 8px; border-radius: 20px; font-size: 10px; font-weight: 600; text-transform: capitalize; }
.badge-inventory   { background: rgba(167,139,250,.15); color: #a78bfa; border: 1px solid rgba(167,139,250,.3); }
.badge-staging     { background: rgba(96,165,250,.12);  color: #60a5fa; border: 1px solid rgba(96,165,250,.3); }
.badge-deployed    { background: rgba(52,211,153,.12);  color: #34d399; border: 1px solid rgba(52,211,153,.3); }
.badge-maintenance { background: rgba(251,191,36,.12);  color: #ca8a04; border: 1px solid rgba(251,191,36,.3); }
.badge-retired     { background: rgba(128,128,128,.1);  color: #6b7280; border: 1px solid rgba(128,128,128,.2); }
</style>
