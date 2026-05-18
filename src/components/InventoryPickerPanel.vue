<template>
    <div class="inv-picker">
        <div class="inv-picker-header" @click="expanded = !expanded">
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
                <div v-if="filteredAssets.length === 0" class="inv-empty">
                    No deployable assets found. Add assets via Inventory Dashboard first.
                </div>
                <div
                    v-for="asset in filteredAssets"
                    :key="asset.id"
                    class="inv-asset-row"
                    :class="{ 'is-selected': selected && selected.id === asset.id }"
                    @click="selectAsset(asset)"
                >
                    <div class="inv-asset-main">
                        <span class="inv-asset-code">{{ asset.asset_code || '—' }}</span>
                        <span class="inv-asset-model">{{ asset.device_model }} {{ asset.vendor ? '/ ' + asset.vendor : '' }}</span>
                    </div>
                    <div class="inv-asset-sub">
                        <span class="mono">{{ asset.mac_address || asset.serial_number || '' }}</span>
                        <span class="inv-badge" :class="`badge-${asset.lifecycle_state}`">{{ asset.lifecycle_state }}</span>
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
        this.loadAssets();
    },
    methods: {
        loadAssets() {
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
        selectAsset(asset) {
            this.selected = asset;
            this.expanded = false;
            this.$emit("asset-selected", asset);
        },
        clearSelection() {
            this.selected = null;
            this.$emit("asset-cleared");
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
.inv-picker-body { border-top: 1px solid rgba(var(--bs-primary-rgb), 0.15); padding: 12px; max-height: 280px; overflow-y: auto; }
.inv-search {
    width: 100%; background: var(--bs-body-bg); border: 1px solid var(--bs-border-color);
    border-radius: 7px; color: var(--bs-body-color); padding: 8px 11px;
    font-size: 13px; outline: none; margin-bottom: 10px; box-sizing: border-box;
}
.inv-search:focus { border-color: rgba(var(--bs-primary-rgb), 0.5); }
.inv-loading, .inv-empty, .inv-error {
    text-align: center; padding: 16px; font-size: 13px;
    color: var(--bs-secondary);
}
.inv-error { color: var(--bs-danger); }
.inv-asset-row {
    padding: 9px 10px; border-radius: 7px; cursor: pointer;
    transition: background 0.12s;
    border: 1px solid transparent;
    margin-bottom: 4px;
}
.inv-asset-row:hover { background: rgba(var(--bs-primary-rgb), 0.08); }
.inv-asset-row.is-selected { background: rgba(var(--bs-primary-rgb), 0.14); border-color: rgba(var(--bs-primary-rgb), 0.3); }
.inv-asset-main { display: flex; align-items: baseline; gap: 8px; margin-bottom: 3px; }
.inv-asset-code { font-weight: 600; font-size: 13px; color: var(--bs-body-color); }
.inv-asset-model { font-size: 12px; color: var(--bs-secondary); }
.inv-asset-sub { display: flex; align-items: center; gap: 8px; }
.mono { font-family: monospace; font-size: 11.5px; color: var(--bs-secondary); }
.inv-badge { display: inline-block; padding: 2px 8px; border-radius: 20px; font-size: 10px; font-weight: 600; text-transform: capitalize; }
.badge-inventory   { background: rgba(167,139,250,.15); color: #a78bfa; border: 1px solid rgba(167,139,250,.3); }
.badge-staging     { background: rgba(96,165,250,.12);  color: #60a5fa; border: 1px solid rgba(96,165,250,.3); }
.badge-deployed    { background: rgba(52,211,153,.12);  color: #34d399; border: 1px solid rgba(52,211,153,.3); }
.badge-maintenance { background: rgba(251,191,36,.12);  color: #fbbf24; border: 1px solid rgba(251,191,36,.3); }
.badge-retired     { background: rgba(128,128,128,.1);  color: #9ca3af; border: 1px solid rgba(128,128,128,.2); }
</style>
