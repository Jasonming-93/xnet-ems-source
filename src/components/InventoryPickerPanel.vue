<template>
    <div class="inv-picker-container">
        <!-- ── Region selector row (separate, above picker) ────────────────── -->
        <div v-if="availableGroups.length > 0" class="inv-region-row">
            <span class="inv-region-label">📌 {{ $t('Region') }}</span>
            <select v-model="filterGroup" class="inv-region-row-select">
                <option :value="null" disabled hidden>{{ $t('inv_select_region') }}</option>
                <option v-for="g in availableGroups" :key="g.id" :value="g">{{ g.name }}</option>
            </select>
            <button v-if="filterGroup" class="inv-region-clear-btn" @click="filterGroup = null" title="清除区域">✕</button>
        </div>

        <!-- ── Picker (search bar + expanded body) ──────────────────────────── -->
        <div class="inv-picker" v-if="!availableGroups.length || filterGroup || selected">
            <div class="inv-picker-header" @click="focusOrToggle">
                <span class="inv-picker-icon">📦</span>

                <template v-if="selected">
                    <span class="inv-picker-label">
                        {{ $t('inv_linked', { name: selected.asset_code || selected.device_model || ('Asset #' + selected.id) }) }}
                    </span>
                    <span class="inv-picker-badge">
                        <span class="inv-badge" :class="`badge-${selected.lifecycle_state}`">{{ formatLifecycle(selected.lifecycle_state) }}</span>
                    </span>
                    <button class="inv-clear-btn" @click.stop="clearSelection" :title="$t('inv_remove_link')">✕</button>
                </template>
                <template v-else>
                    <span class="inv-picker-placeholder">{{ $t('inv_click_to_expand') }}</span>
                </template>

                <span class="inv-chevron" @click.stop="toggleExpanded">{{ expanded ? '▲' : '▼' }}</span>
            </div>

            <div v-if="expanded" class="inv-picker-body">
                <!-- Search at top of body -->
                <div class="inv-search-row">
                    <input
                        ref="searchInput"
                        v-model="search"
                        class="inv-search-body"
                        :placeholder="$t('inv_search_ip_suffix')"
                        @click.stop
                    />
                </div>

                <div v-if="loading" class="inv-loading">{{ $t('Loading inventory...') }}</div>
                <div v-else-if="error" class="inv-error">{{ error }}</div>
                <template v-else>
                    <div v-if="filteredAssets.length === 0" class="inv-empty">
                        {{ $t('inv_no_assets') }}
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
                                <span class="inv-asset-code">{{ asset.asset_code || $t('inv_no_asset_code') }}</span>
                                <span class="inv-badge" :class="`badge-${asset.lifecycle_state}`">{{ formatLifecycle(asset.lifecycle_state) }}</span>
                            </div>
                            <div class="inv-card-body">
                                <div class="inv-card-row">
                                    <span class="inv-card-label">{{ $t('device_role') }}:</span>
                                    <span class="inv-card-value">{{ formatRole(asset.device_type) || '—' }}</span>
                                </div>
                                <div class="inv-card-row">
                                    <span class="inv-card-label">{{ $t('Type') }}:</span>
                                    <span class="inv-card-value">{{ asset.device_model || '—' }}</span>
                                </div>
                                <div class="inv-card-row full-width">
                                    <span class="inv-card-label">{{ $t('Extranet IP') }}:</span>
                                    <span class="inv-card-value mono">{{ getCustomField(asset, 'hostname') || '—' }}</span>
                                </div>
                                <div class="inv-card-row full-width">
                                    <span class="inv-card-label">{{ $t('mac_address') }}:</span>
                                    <span class="inv-card-value mono">{{ asset.mac_address || '—' }}</span>
                                </div>
                            </div>
                        </div>
                    </div>
                </template>
            </div>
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
            filterGroup: null,  // null = all regions
        };
    },
    watch: {
        filterGroup(newVal) {
            // Auto-expand when a region is selected
            if (newVal) {
                this.expanded = true;
                this.$nextTick(() => {
                    if (this.$refs.searchInput) this.$refs.searchInput.focus();
                });
            }
        },
        expanded(newVal) {
            if (newVal) {
                if (this.assets.length === 0 && !this.loading) {
                    this.loadAssets();
                }
                if (!this.selected) {
                    this.$nextTick(() => {
                        if (this.$refs.searchInput) {
                            this.$refs.searchInput.focus();
                        }
                    });
                }
            }
        },
        regionFilteredUnassigned(newList) {
            this.$emit("unassigned-count", newList.length);
        }
    },
    computed: {
        availableGroups() {
            const list = this.$root?.monitorList;
            if (!list || typeof list !== 'object') return [];
            return Object.values(list).filter(m => m.type === 'group');
        },
        regionFilteredUnassigned() {
            let list = this.assets.filter(a => ["inventory", "staging"].includes(a.lifecycle_state));
            if (this.filterGroup) {
                list = list.filter(a => {
                    try {
                        const cfg = typeof a.custom_json === 'string' ? JSON.parse(a.custom_json) : (a.custom_json || {});
                        return cfg.group_id === this.filterGroup.id;
                    } catch { return false; }
                });
            }
            return list;
        },
        filteredAssets() {
            let list = this.regionFilteredUnassigned;
            // Search filter (IP suffix)
            if (this.search.trim()) {
                const q = this.search.trim().toLowerCase();
                list = list.filter(a =>
                    (a.asset_code || "").toLowerCase().endsWith(q)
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
            if (this.assets.length > 0) return; // already loaded
            this.loading = true;
            this.$root.getSocket().emit("listInventoryAssets", {}, (res) => {
                this.loading = false;
                if (res.ok) {
                    this.assets = res.data || [];
                    this.$emit("unassigned-count", this.regionFilteredUnassigned.length);
                } else {
                    this.error = res.msg || this.$t("Failed to load inventory.");
                }
            });
        },
        focusOrToggle() {
            this.expanded = !this.expanded;
            if (this.expanded) {
                this.$nextTick(() => {
                    if (this.$refs.searchInput) this.$refs.searchInput.focus();
                });
            }
        },
        toggleExpanded() {
            this.expanded = !this.expanded;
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
        getCustomField(asset, field) {
            try {
                if (!asset.custom_json) return '';
                const parsed = typeof asset.custom_json === 'string' ? JSON.parse(asset.custom_json) : asset.custom_json;
                return parsed[field] || '';
            } catch (e) {
                return '';
            }
        },
        formatRole(roleKey) {
            if (!roleKey) return '';
            return this.$t('role_' + roleKey) || roleKey;
        },
        formatLifecycle(state) {
            if (!state) return '';
            const map = {
                inventory: this.$t('inv_state_inventory'),
                staging: this.$t('inv_state_inventory'),
                deployed: this.$t('inv_state_deployed'),
                maintenance: this.$t('inv_state_maintenance'),
                retired: this.$t('inv_state_retired')
            };
            return map[state] || state;
        }
    },
};
</script>

<style lang="scss" scoped>
@import "../theme/tokens.scss";
/* ── Container ──────────────────────────────────────────────────────────── */
.inv-picker-container {
    display: flex;
    flex-direction: column;
    gap: 8px;
}

/* ── Region row (standalone above picker) ───────────────────────────────── */
.inv-region-row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 12px;
    background: var(--bs-body-bg);
    border: 1px solid var(--bs-border-color);
    border-radius: 6px;
}
.dark .inv-region-row {
    background-color: #070a10;
    border-color: #1d2634;
}
.inv-region-label {
    font-size: 12px;
    color: var(--bs-secondary);
    white-space: nowrap;
    flex-shrink: 0;
}
.inv-region-row-select {
    flex: 1;
    background: transparent;
    border: none;
    color: var(--bs-body-color);
    font-size: 14px;
    font-weight: 500;
    outline: none;
    cursor: pointer;
    min-width: 0;
}
.dark .inv-region-row-select { color: #f0f6fc; }
.inv-region-row-select:focus { outline: none; }

.inv-picker {
    border: 1px solid var(--bs-border-color);
    border-radius: 6px;
    overflow: hidden;
    background: var(--bs-body-bg);
}
.dark .inv-picker {
    background-color: #070a10;
    border-color: #1d2634;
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
.inv-picker-header:hover { background: transparent; }
.inv-picker-icon { font-size: 16px; }
.inv-picker-label {
    flex: 1;
    color: #495057;
}
.dark .inv-picker-label {
    color: #f0f6fc !important;
}
.inv-picker-badge { margin-left: 4px; }
.inv-clear-btn {
    background: none; border: none; color: rgba(var(--bs-danger-rgb), 0.7);
    font-size: 14px; cursor: pointer; padding: 0 2px; line-height: 1;
    transition: color 0.15s;
}
.inv-clear-btn:hover { color: var(--bs-danger); }
.inv-chevron { font-size: 11px; color: var(--bs-secondary); margin-left: auto; flex-shrink: 0; }
.dark .inv-chevron { color: #b1b8c0 !important; }
.inv-picker-body { 
    border-top: 1px solid var(--bs-border-color); 
    padding: 12px; max-height: 380px; overflow-y: auto; 
}
.dark .inv-picker-body { border-top-color: #1d2634; }

/* ── Header region selector ─────────────────────────────────────────────── */
.inv-header-region-wrap {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
}
.inv-header-region-select {
    flex: 1;
    background: transparent !important;
    border: none !important;
    color: var(--bs-body-color);
    outline: none;
    box-shadow: none !important;
    padding: 0;
    font-size: 14px;
    min-width: 0;
    cursor: pointer;
}
.inv-header-region-select:focus { outline: none; box-shadow: none; }
.dark .inv-header-region-select { color: #f0f6fc; }
.inv-region-clear-btn {
    background: none;
    border: none;
    color: rgba(220, 53, 69, 0.7);
    cursor: pointer;
    font-size: 11px;
    padding: 0 2px;
    line-height: 1;
    flex-shrink: 0;
}
.inv-region-clear-btn:hover { color: #dc3545; }
.inv-picker-placeholder {
    flex: 1;
    font-size: 14px;
    color: var(--bs-secondary);
    font-style: italic;
}

/* ── Body search input ──────────────────────────────────────────────────── */
.inv-search-row {
    margin-bottom: 10px;
    padding-bottom: 10px;
    border-bottom: 1px solid var(--bs-border-color);
}
.dark .inv-search-row { border-bottom-color: #1d2634; }
.inv-search-body {
    width: 100%;
    background: rgba(0,0,0,0.12);
    border: 1px solid rgba(255,255,255,0.1);
    border-radius: 50rem;
    color: var(--bs-body-color);
    padding: 6px 12px;
    font-size: 13px;
    outline: none;
    transition: all ease-in-out 0.15s;
}
.inv-search-body:focus {
    border-color: rgba(0, 0, 0, 0.2);
    box-shadow: none;
}
.dark .inv-search-body {
    background: #070a10;
    border-color: #1d2634;
    color: #b1b8c0;
}
.dark .inv-search-body:focus {
    border-color: #1d2634 !important;
    box-shadow: none !important;
}
.dark .inv-search-body::placeholder { color: rgba(255,255,255,0.25); }

.dark .inv-search-inline { color: #f0f6fc; }
.inv-search-inline::placeholder { color: rgba(100, 100, 100, 0.5); }
.dark .inv-search-inline::placeholder { color: rgba(255, 255, 255, 0.3); }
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
    background: rgba(var(--bs-primary-rgb), 0.02);
    border: 1px solid rgba(var(--bs-primary-rgb), 0.15);
    border-radius: 8px;
    padding: 10px;
    cursor: pointer;
    transition: all 0.15s ease-in-out;
}
.dark .inv-asset-card {
    background: rgba(255, 255, 255, 0.03);
    border-color: #1d2634;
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
.dark .inv-card-header { border-bottom-color: #1d2634; }
.inv-asset-code { font-weight: 600; font-size: 13px; color: var(--bs-body-color); }
.dark .inv-asset-code { color: #f0f6fc; }

.inv-card-body {
    display: grid;
    grid-template-columns: 1fr 1fr;
    column-gap: 24px;
    row-gap: 6px;
}
.inv-card-row.full-width {
    grid-column: 1 / -1;
}
.inv-card-row {
    display: flex;
    justify-content: flex-start;
    align-items: baseline;
    font-size: 12px;
}
.inv-card-label { color: var(--bs-secondary); font-size: 11px; width: 60px; flex-shrink: 0; }
.dark .inv-card-label { color: rgba(255, 255, 255, 0.4); }
.inv-card-value { color: var(--bs-body-color); text-align: left; word-break: break-all; }
.dark .inv-card-value { color: #b1b8c0; }
.mono { font-family: $ems-font-family-mono; font-size: 11.5px; }

.inv-badge { display: inline-block; padding: 2px 8px; border-radius: 20px; font-size: 10px; font-weight: 600; text-transform: capitalize; }
.badge-inventory   { background: rgba(167,139,250,.15); color: #a78bfa; border: 1px solid rgba(167,139,250,.3); }
.badge-staging     { background: rgba(96,165,250,.12);  color: #60a5fa; border: 1px solid rgba(96,165,250,.3); }
.badge-deployed    { background: rgba(52,211,153,.12);  color: #34d399; border: 1px solid rgba(52,211,153,.3); }
.badge-maintenance { background: rgba(251,191,36,.12);  color: #ca8a04; border: 1px solid rgba(251,191,36,.3); }
.badge-retired     { background: rgba(128,128,128,.1);  color: #6b7280; border: 1px solid rgba(128,128,128,.2); }
</style>
