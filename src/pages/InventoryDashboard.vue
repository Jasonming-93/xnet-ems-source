<template>
    <div class="inv-dashboard">
        <div class="inv-header">
            <div class="inv-header-left">
                <span class="inv-logo">Xㆍ</span>
                <span class="inv-title">Inventory Dashboard</span>
            </div>
            <div class="inv-header-right">
                <router-link to="/dashboard" class="inv-back-btn">← Dashboard</router-link>
            </div>
        </div>

        <div class="inv-metrics">
            <div class="inv-card" v-for="m in metricCards" :key="m.key" :class="`card-${m.key}`">
                <div class="inv-card-icon">{{ m.icon }}</div>
                <div class="inv-card-value">{{ summary[m.key] ?? 0 }}</div>
                <div class="inv-card-label">{{ m.label }}</div>
            </div>
        </div>

        <div class="inv-toolbar">
            <input v-model="search" class="inv-search" placeholder="Search asset code, SN, MAC, model…" />
            <select v-model="filterState" class="inv-filter-sel">
                <option value="">All States</option>
                <option value="inventory">Inventory</option>
                <option value="staging">Staging</option>
                <option value="deployed">Deployed</option>
                <option value="maintenance">Maintenance</option>
                <option value="retired">Retired</option>
            </select>
            <button class="inv-btn-primary" @click="openDeployDrawer(null)">+ Add Asset</button>
            <button class="inv-btn-outline" @click="loadAssets" :disabled="loading">{{ loading ? "Loading…" : "⟳ Refresh" }}</button>
        </div>

        <div v-if="error" class="inv-error">{{ error }}</div>

        <div class="inv-table-wrap">
            <table class="inv-table">
                <thead>
                    <tr>
                        <th>Asset Code</th><th>Serial Number</th><th>MAC Address</th>
                        <th>Model / Vendor</th><th>Type</th><th>State</th><th>Monitor</th><th>Actions</th>
                    </tr>
                </thead>
                <tbody>
                    <tr v-if="filteredAssets.length === 0">
                        <td colspan="8" class="inv-empty">{{ loading ? "Loading assets…" : "No assets found. Add your first device above." }}</td>
                    </tr>
                    <tr v-for="asset in filteredAssets" :key="asset.id" class="inv-row">
                        <td class="mono">{{ asset.asset_code || '—' }}</td>
                        <td class="mono small">{{ asset.serial_number || '—' }}</td>
                        <td class="mono small">{{ asset.mac_address || '—' }}</td>
                        <td>
                            <span class="fw-medium">{{ asset.device_model || '—' }}</span>
                            <span v-if="asset.vendor" class="text-muted"> / {{ asset.vendor }}</span>
                        </td>
                        <td>{{ asset.device_type || '—' }}</td>
                        <td><span class="inv-badge" :class="`badge-${asset.lifecycle_state}`">{{ asset.lifecycle_state }}</span></td>
                        <td class="mono small">{{ asset.current_monitor_id || '—' }}</td>
                        <td>
                            <div class="inv-actions">
                                <button v-if="canDeploy(asset)" class="act-btn act-deploy" @click="openDeployDrawer(asset)" title="Deploy">Deploy</button>
                                <button v-if="asset.lifecycle_state === 'deployed'" class="act-btn act-maint" @click="doLifecycle(asset, 'maintenance')">Maintenance</button>
                                <button v-if="asset.lifecycle_state === 'maintenance'" class="act-btn act-deploy" @click="openDeployDrawer(asset)">Redeploy</button>
                                <button v-if="asset.current_monitor_id" class="act-btn act-unbind" @click="doUnbind(asset)">Unbind</button>
                                <button v-if="asset.lifecycle_state !== 'retired'" class="act-btn act-retire" @click="doLifecycle(asset, 'retired')">Retire</button>
                            </div>
                        </td>
                    </tr>
                </tbody>
            </table>
        </div>

        <DeployAssetDrawer v-if="showDeploy" :asset="selectedAsset" @close="showDeploy = false" @deployed="onDeployed" />

        <div v-if="confirmDialog.show" class="inv-overlay" @click.self="confirmDialog.show = false">
            <div class="inv-confirm-box">
                <div class="inv-confirm-title">{{ confirmDialog.title }}</div>
                <div class="inv-confirm-msg">{{ confirmDialog.message }}</div>
                <div class="inv-confirm-actions">
                    <button class="inv-btn-outline" @click="confirmDialog.show = false">Cancel</button>
                    <button class="inv-btn-danger" @click="confirmDialog.onConfirm">Confirm</button>
                </div>
            </div>
        </div>
    </div>
</template>

<script>
import DeployAssetDrawer from "../components/DeployAssetDrawer.vue";

const ALLOWED_TRANSITIONS = {
    inventory: ["staging", "deployed", "retired"],
    staging: ["inventory", "deployed", "retired"],
    deployed: ["maintenance", "retired"],
    maintenance: ["deployed", "retired"],
    retired: [],
};

export default {
    name: "InventoryDashboard",
    components: { DeployAssetDrawer },
    data() {
        return {
            assets: [], loading: false, error: null,
            search: "", filterState: "",
            showDeploy: false, selectedAsset: null,
            summary: { total: 0, inventory: 0, staging: 0, deployed: 0, maintenance: 0, retired: 0 },
            confirmDialog: { show: false, title: "", message: "", onConfirm: null },
            metricCards: [
                { key: "total",       label: "Total",       icon: "📦" },
                { key: "inventory",   label: "In Stock",    icon: "🏭" },
                { key: "deployed",    label: "Deployed",    icon: "🟢" },
                { key: "maintenance", label: "Maintenance", icon: "🔧" },
                { key: "retired",     label: "Retired",     icon: "🗑️" },
            ],
        };
    },
    computed: {
        filteredAssets() {
            let list = this.assets;
            if (this.filterState) list = list.filter(a => a.lifecycle_state === this.filterState);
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
    mounted() { this.loadAssets(); },
    methods: {
        loadAssets() {
            this.loading = true; this.error = null;
            this.$root.getSocket().emit("listInventoryAssets", {}, (res) => {
                this.loading = false;
                if (!res.ok) { this.error = res.msg || "Failed to load assets."; return; }
                this.assets = res.data || [];
                this.summary = res.summary || {};
            });
        },
        canDeploy(asset) { return ["inventory", "staging"].includes(asset.lifecycle_state); },
        openDeployDrawer(asset) { this.selectedAsset = asset; this.showDeploy = true; },
        doUnbind(asset) {
            this.confirmDialog = {
                show: true, title: "Unbind Monitor",
                message: `Only the monitoring link will be removed. Asset "${asset.asset_code || asset.id}", GIS coordinates, and history remain completely intact.`,
                onConfirm: () => {
                    this.confirmDialog.show = false;
                    this.$root.getSocket().emit("unbindInventoryAsset", { id: asset.id }, (res) => {
                        if (res.ok) this.loadAssets(); else this.error = res.msg;
                    });
                },
            };
        },
        doLifecycle(asset, nextState) {
            const allowed = ALLOWED_TRANSITIONS[asset.lifecycle_state] || [];
            if (!allowed.includes(nextState)) { this.error = `Cannot transition from '${asset.lifecycle_state}' to '${nextState}'.`; return; }
            this.confirmDialog = {
                show: true, title: "Change Lifecycle State",
                message: `Change "${asset.asset_code || asset.id}" from '${asset.lifecycle_state}' → '${nextState}'?`,
                onConfirm: () => {
                    this.confirmDialog.show = false;
                    this.$root.getSocket().emit("changeInventoryLifecycle", { id: asset.id, lifecycle_state: nextState }, (res) => {
                        if (res.ok) this.loadAssets(); else this.error = res.msg;
                    });
                },
            };
        },
        onDeployed() { this.showDeploy = false; this.loadAssets(); },
    },
};
</script>

<style scoped>
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap');
* { box-sizing: border-box; }
.inv-dashboard { font-family:'Inter',sans-serif; background:#13131f; min-height:100vh; color:rgba(255,255,255,.87); display:flex; flex-direction:column; }
.inv-header { display:flex; align-items:center; justify-content:space-between; padding:0 24px; height:56px; background:#0e0e1a; border-bottom:1px solid rgba(255,255,255,.07); }
.inv-logo { font-size:20px; font-weight:900; color:#009ef7; letter-spacing:-1px; }
.inv-title { font-size:16px; font-weight:600; color:rgba(255,255,255,.85); margin-left:8px; }
.inv-back-btn { font-size:13px; color:#009ef7; text-decoration:none; padding:5px 14px; border:1px solid rgba(0,158,247,.3); border-radius:8px; transition:all .18s; }
.inv-back-btn:hover { background:rgba(0,158,247,.1); border-color:rgba(0,158,247,.6); }
.inv-metrics { display:flex; gap:16px; padding:20px 24px; flex-wrap:wrap; }
.inv-card { flex:1; min-width:130px; background:#1a1a2e; border-radius:14px; padding:18px 20px; display:flex; flex-direction:column; gap:4px; border:1px solid rgba(255,255,255,.06); transition:transform .15s,box-shadow .15s; }
.inv-card:hover { transform:translateY(-2px); box-shadow:0 8px 24px rgba(0,0,0,.35); }
.inv-card-icon { font-size:22px; }
.inv-card-value { font-size:32px; font-weight:700; line-height:1.1; }
.inv-card-label { font-size:11px; color:rgba(255,255,255,.4); text-transform:uppercase; letter-spacing:.5px; }
.card-total .inv-card-value { color:#009ef7; }
.card-inventory .inv-card-value { color:#a78bfa; }
.card-deployed .inv-card-value { color:#34d399; }
.card-maintenance .inv-card-value { color:#fbbf24; }
.card-retired .inv-card-value { color:rgba(255,255,255,.3); }
.inv-toolbar { display:flex; gap:10px; align-items:center; padding:0 24px 16px; flex-wrap:wrap; }
.inv-search { flex:1; min-width:200px; background:#1a1a2e; border:1px solid rgba(255,255,255,.1); border-radius:9px; color:rgba(255,255,255,.85); padding:9px 14px; font-size:14px; outline:none; }
.inv-search:focus { border-color:rgba(0,158,247,.5); }
.inv-search::placeholder { color:rgba(255,255,255,.3); }
.inv-filter-sel { background:#1a1a2e; border:1px solid rgba(255,255,255,.1); border-radius:9px; color:rgba(255,255,255,.85); padding:9px 12px; font-size:14px; outline:none; cursor:pointer; }
.inv-btn-primary { background:linear-gradient(135deg,#009ef7,#0070c0); color:#fff; border:none; border-radius:9px; padding:9px 18px; font-size:14px; font-weight:600; cursor:pointer; transition:opacity .15s,transform .1s; }
.inv-btn-primary:hover { opacity:.9; transform:translateY(-1px); }
.inv-btn-outline { background:transparent; color:rgba(255,255,255,.6); border:1px solid rgba(255,255,255,.15); border-radius:9px; padding:9px 16px; font-size:14px; cursor:pointer; transition:all .15s; }
.inv-btn-outline:hover { border-color:rgba(255,255,255,.35); color:#fff; }
.inv-btn-outline:disabled { opacity:.4; cursor:default; }
.inv-error { margin:0 24px 12px; padding:10px 16px; background:rgba(239,68,68,.12); border:1px solid rgba(239,68,68,.3); border-radius:8px; color:#f87171; font-size:13px; }
.inv-table-wrap { flex:1; overflow-x:auto; padding:0 24px 24px; }
.inv-table { width:100%; border-collapse:collapse; font-size:13.5px; }
.inv-table thead th { padding:10px 14px; text-align:left; color:rgba(255,255,255,.4); font-size:11px; font-weight:600; letter-spacing:.6px; text-transform:uppercase; border-bottom:1px solid rgba(255,255,255,.07); }
.inv-row:hover { background:rgba(255,255,255,.03); }
.inv-row td { padding:11px 14px; border-bottom:1px solid rgba(255,255,255,.05); color:rgba(255,255,255,.78); vertical-align:middle; }
.mono { font-family:monospace; font-size:12.5px; }
.small { font-size:12px; }
.fw-medium { font-weight:500; }
.text-muted { color:rgba(255,255,255,.4); }
.inv-empty { text-align:center; padding:40px; color:rgba(255,255,255,.3); font-size:14px; }
.inv-badge { display:inline-block; padding:3px 10px; border-radius:20px; font-size:11px; font-weight:600; letter-spacing:.4px; text-transform:capitalize; }
.badge-inventory   { background:rgba(167,139,250,.15); color:#a78bfa; border:1px solid rgba(167,139,250,.3); }
.badge-staging     { background:rgba(96,165,250,.12);  color:#60a5fa; border:1px solid rgba(96,165,250,.3); }
.badge-deployed    { background:rgba(52,211,153,.12);  color:#34d399; border:1px solid rgba(52,211,153,.3); }
.badge-maintenance { background:rgba(251,191,36,.12);  color:#fbbf24; border:1px solid rgba(251,191,36,.3); }
.badge-retired     { background:rgba(255,255,255,.06); color:rgba(255,255,255,.3); border:1px solid rgba(255,255,255,.12); }
.inv-actions { display:flex; gap:6px; flex-wrap:wrap; }
.act-btn { padding:4px 10px; border-radius:6px; font-size:12px; font-weight:600; cursor:pointer; border:1px solid transparent; transition:all .15s; }
.act-deploy  { background:rgba(52,211,153,.12); color:#34d399; border-color:rgba(52,211,153,.25); }
.act-deploy:hover { background:rgba(52,211,153,.22); }
.act-maint   { background:rgba(251,191,36,.12);  color:#fbbf24; border-color:rgba(251,191,36,.25); }
.act-maint:hover { background:rgba(251,191,36,.22); }
.act-unbind  { background:rgba(96,165,250,.12);  color:#60a5fa; border-color:rgba(96,165,250,.25); }
.act-unbind:hover { background:rgba(96,165,250,.22); }
.act-retire  { background:rgba(239,68,68,.1);    color:#f87171; border-color:rgba(239,68,68,.2); }
.act-retire:hover { background:rgba(239,68,68,.2); }
.inv-overlay { position:fixed; inset:0; background:rgba(0,0,0,.65); backdrop-filter:blur(4px); z-index:9999; display:flex; align-items:center; justify-content:center; }
.inv-confirm-box { background:#1a1a2e; border:1px solid rgba(255,255,255,.1); border-radius:16px; padding:28px 32px; max-width:420px; width:90%; box-shadow:0 24px 64px rgba(0,0,0,.5); }
.inv-confirm-title { font-size:17px; font-weight:700; color:#fff; margin-bottom:10px; }
.inv-confirm-msg { font-size:13.5px; color:rgba(255,255,255,.6); line-height:1.6; margin-bottom:24px; }
.inv-confirm-actions { display:flex; gap:12px; justify-content:flex-end; }
.inv-btn-danger { background:rgba(239,68,68,.15); color:#f87171; border:1px solid rgba(239,68,68,.3); border-radius:9px; padding:8px 20px; font-size:14px; font-weight:600; cursor:pointer; transition:all .15s; }
.inv-btn-danger:hover { background:rgba(239,68,68,.28); }
</style>
