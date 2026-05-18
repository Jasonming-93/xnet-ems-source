<template>
    <div class="drawer-overlay" @click.self="$emit('close')">
        <div class="drawer-panel">
            <!-- Header -->
            <div class="drawer-header">
                <div>
                    <div class="drawer-title">{{ asset ? "Deploy Asset" : "Add New Asset" }}</div>
                    <div class="drawer-sub" v-if="asset">{{ asset.asset_code }} — {{ asset.device_model }}</div>
                </div>
                <button class="drawer-close" @click="$emit('close')">✕</button>
            </div>

            <!-- Steps indicator -->
            <div class="drawer-steps">
                <div class="step" :class="{ active: step === 1, done: step > 1 }">
                    <span class="step-num">1</span><span class="step-label">Asset Info</span>
                </div>
                <div class="step-line" :class="{ done: step > 1 }"></div>
                <div class="step" :class="{ active: step === 2, done: step > 2 }">
                    <span class="step-num">2</span><span class="step-label">Monitor Config</span>
                </div>
                <div class="step-line" :class="{ done: step > 2 }"></div>
                <div class="step" :class="{ active: step === 3 }">
                    <span class="step-num">3</span><span class="step-label">GIS Coordinates</span>
                </div>
            </div>

            <!-- Error Banner -->
            <div v-if="error" class="drawer-error">{{ error }}</div>

            <!-- Step 1: Asset Info (only when no asset) -->
            <div v-if="step === 1" class="drawer-body">
                <div class="form-group">
                    <label>Asset Code</label>
                    <input v-model="form.asset_code" placeholder="e.g. ASSET-001" />
                </div>
                <div class="form-row">
                    <div class="form-group">
                        <label>Serial Number</label>
                        <input v-model="form.serial_number" placeholder="SN" />
                    </div>
                    <div class="form-group">
                        <label>MAC Address</label>
                        <input v-model="form.mac_address" placeholder="AA:BB:CC:DD:EE:FF" />
                    </div>
                </div>
                <div class="form-row">
                    <div class="form-group">
                        <label>Device Model</label>
                        <input v-model="form.device_model" placeholder="e.g. Cisco 2960X" />
                    </div>
                    <div class="form-group">
                        <label>Vendor</label>
                        <input v-model="form.vendor" placeholder="e.g. Cisco" />
                    </div>
                </div>
                <div class="form-row">
                    <div class="form-group">
                        <label>Device Type</label>
                        <select v-model="form.device_type">
                            <option value="">Select type</option>
                            <option value="router">Router</option>
                            <option value="switch">Switch</option>
                            <option value="ap">Access Point</option>
                            <option value="server">Server</option>
                            <option value="firewall">Firewall</option>
                            <option value="olt">OLT</option>
                            <option value="onu">ONU/ONT</option>
                            <option value="cpe">CPE</option>
                            <option value="other">Other</option>
                        </select>
                    </div>
                    <div class="form-group">
                        <label>Warehouse Location</label>
                        <input v-model="form.warehouse_location" placeholder="e.g. Rack A-3" />
                    </div>
                </div>
                <div class="form-group">
                    <label>Notes</label>
                    <textarea v-model="form.notes" rows="2" placeholder="Optional notes…"></textarea>
                </div>
            </div>

            <!-- Step 2: Monitor Config -->
            <div v-if="step === 2" class="drawer-body">
                <div class="step-info">
                    This will create a new Monitor using the existing monitor engine. GIS will auto-update via the realtime pipeline.
                </div>
                <div class="form-group">
                    <label>Monitor Name <span class="req">*</span></label>
                    <input v-model="form.monitorName" placeholder="e.g. Core Switch - Nairobi HQ" />
                </div>
                <div class="form-row">
                    <div class="form-group">
                        <label>Hostname / IP <span class="req">*</span></label>
                        <input v-model="form.hostname" placeholder="192.168.1.1" />
                    </div>
                    <div class="form-group">
                        <label>Monitor Type <span class="req">*</span></label>
                        <select v-model="form.monitorType">
                            <option value="ping">Ping (ICMP)</option>
                            <option value="http">HTTP/HTTPS</option>
                            <option value="tcp-ping">TCP Port</option>
                            <option value="snmp">SNMP</option>
                            <option value="mqtt">MQTT</option>
                            <option value="push">Push</option>
                        </select>
                    </div>
                </div>
                <div v-if="form.monitorType === 'http'" class="form-group">
                    <label>URL</label>
                    <input v-model="form.url" placeholder="https://example.com" />
                </div>
                <div v-if="form.monitorType === 'tcp-ping'" class="form-group">
                    <label>Port</label>
                    <input v-model.number="form.port" type="number" placeholder="80" />
                </div>
                <div class="form-row">
                    <div class="form-group">
                        <label>Check Interval (sec)</label>
                        <input v-model.number="form.interval" type="number" placeholder="60" min="20" />
                    </div>
                    <div class="form-group">
                        <label>Zone (optional)</label>
                        <input v-model="form.zone" placeholder="e.g. Nairobi" />
                    </div>
                </div>
            </div>

            <!-- Step 3: GIS Coordinates -->
            <div v-if="step === 3" class="drawer-body">
                <div class="step-info">
                    Coordinates will be written to <code>monitor_assets</code> — the GIS layer. The device will appear on the map once the monitor is UP.
                </div>
                <div class="form-row">
                    <div class="form-group">
                        <label>Latitude</label>
                        <input v-model.number="form.lat" type="number" step="any" placeholder="-1.2921" />
                    </div>
                    <div class="form-group">
                        <label>Longitude</label>
                        <input v-model.number="form.lng" type="number" step="any" placeholder="36.8219" />
                    </div>
                </div>
                <div class="form-group">
                    <label>Map Role</label>
                    <select v-model="form.role">
                        <option value="node">Node</option>
                        <option value="gateway">Gateway</option>
                        <option value="tower">Tower</option>
                        <option value="cpe">CPE</option>
                        <option value="pop">PoP</option>
                    </select>
                </div>
                <div class="coords-preview" v-if="form.lat && form.lng">
                    <div class="coords-pin">📍</div>
                    <div>
                        <div class="coords-val">{{ form.lat }}, {{ form.lng }}</div>
                        <div class="coords-hint">Coordinates will be set after deploy</div>
                    </div>
                </div>
            </div>

            <!-- Footer -->
            <div class="drawer-footer">
                <button class="inv-btn-outline" @click="onBack" :disabled="submitting">
                    {{ step === 1 ? 'Cancel' : '← Back' }}
                </button>
                <div class="footer-right">
                    <span v-if="submitting" class="submitting-label">Deploying…</span>
                    <button v-if="step < totalSteps" class="inv-btn-primary" @click="onNext">Next →</button>
                    <button v-else class="inv-btn-primary inv-btn-deploy" @click="onDeploy" :disabled="submitting">
                        🚀 {{ asset ? "Deploy Device" : "Create & Deploy" }}
                    </button>
                </div>
            </div>
        </div>
    </div>
</template>

<script>
export default {
    name: "DeployAssetDrawer",
    emits: ["close", "deployed"],

    props: {
        asset: { type: Object, default: null },
    },

    data() {
        return {
            step: 1,
            submitting: false,
            error: null,
            form: {
                // Asset fields (step 1 - only when creating new)
                asset_code: "",
                serial_number: "",
                mac_address: "",
                device_model: "",
                vendor: "",
                device_type: "",
                warehouse_location: "",
                notes: "",
                // Monitor fields (step 2)
                monitorName: "",
                hostname: "",
                monitorType: "ping",
                url: "",
                port: null,
                interval: 60,
                zone: "",
                // GIS fields (step 3)
                lat: null,
                lng: null,
                role: "node",
            },
        };
    },

    computed: {
        totalSteps() { return this.asset ? 2 : 3; },
        // When editing existing asset, steps are 1=Monitor, 2=GIS (skip asset info)
        adjustedStep() {
            if (this.asset) return this.step + 1; // offset steps
            return this.step;
        },
    },

    mounted() {
        if (this.asset) {
            // Pre-fill asset info hints
            this.form.monitorName = this.asset.device_model || this.asset.asset_code || "";
            this.step = 1; // Step 1 = Monitor config when asset exists
        }
    },

    methods: {
        onBack() {
            if (this.step === 1) { this.$emit("close"); return; }
            this.step--;
        },

        onNext() {
            this.error = null;
            if (!this.asset && this.step === 1) {
                if (!this.form.asset_code) { this.error = "Asset Code is required."; return; }
            }
            if ((this.asset ? this.step === 1 : this.step === 2)) {
                // Validate monitor fields
                if (!this.form.monitorName) { this.error = "Monitor Name is required."; return; }
                if (!this.form.hostname) { this.error = "Hostname / IP is required."; return; }
            }
            this.step++;
        },

        async onDeploy() {
            this.error = null;
            const lastStep = this.asset ? 2 : 3;
            if (this.step === lastStep) {
                // Validate GIS (optional — allow empty)
            }
            this.submitting = true;

            try {
                const socket = this.$root.getSocket();

                // Step A: If no existing asset, create one first
                let inventoryId = this.asset?.id;
                if (!inventoryId) {
                    const createRes = await this._emit(socket, "createInventoryAsset", {
                        asset_code: this.form.asset_code,
                        serial_number: this.form.serial_number,
                        mac_address: this.form.mac_address,
                        device_model: this.form.device_model,
                        vendor: this.form.vendor,
                        device_type: this.form.device_type,
                        warehouse_location: this.form.warehouse_location,
                        notes: this.form.notes,
                    });
                    if (!createRes.ok) throw new Error(createRes.msg || "Failed to create asset.");
                    inventoryId = createRes.id;
                }

                // Step B: Create Monitor via existing socket.emit("add") — zero change to monitor chain
                const monitorPayload = {
                    name: this.form.monitorName,
                    hostname: this.form.hostname,
                    type: this.form.monitorType,
                    interval: this.form.interval || 60,
                    retryInterval: 60,
                    maxretries: 3,
                    active: true,
                    ...(this.form.monitorType === "http" ? { url: this.form.url || `http://${this.form.hostname}` } : {}),
                    ...(this.form.monitorType === "tcp-ping" ? { port: this.form.port } : {}),
                    // Physical asset fields (written to monitor_assets)
                    latitude: this.form.lat,
                    longitude: this.form.lng,
                    role: this.form.role,
                    mac_address: this.asset?.mac_address || this.form.mac_address,
                };
                const addRes = await this._emit(socket, "add", monitorPayload);
                if (!addRes.ok) throw new Error(addRes.msg || "Failed to create monitor.");

                const monitorId = addRes.monitorID;

                // Step C: Bind monitor to inventory asset
                const bindRes = await this._emit(socket, "bindInventoryAsset", { id: inventoryId, monitor_id: monitorId });
                if (!bindRes.ok) throw new Error(bindRes.msg || "Monitor created but binding failed. Please bind manually.");

                this.$emit("deployed");
            } catch (e) {
                this.error = e.message;
            } finally {
                this.submitting = false;
            }
        },

        _emit(socket, event, payload) {
            return new Promise((resolve) => {
                socket.emit(event, payload, (res) => resolve(res || {}));
            });
        },
    },
};
</script>

<style scoped>
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap');
* { box-sizing: border-box; }
.drawer-overlay {
    position: fixed; inset: 0; background: rgba(0,0,0,.65); backdrop-filter: blur(4px);
    z-index: 9999; display: flex; justify-content: flex-end;
}
.drawer-panel {
    width: 520px; max-width: 96vw; height: 100vh;
    background: #15151f; border-left: 1px solid rgba(255,255,255,.08);
    display: flex; flex-direction: column; font-family: 'Inter', sans-serif;
    animation: slideIn .25s cubic-bezier(.4,0,.2,1);
}
@keyframes slideIn { from { transform: translateX(40px); opacity: 0; } to { transform: translateX(0); opacity: 1; } }

.drawer-header {
    display: flex; align-items: flex-start; justify-content: space-between;
    padding: 24px 24px 20px; border-bottom: 1px solid rgba(255,255,255,.07);
}
.drawer-title { font-size: 18px; font-weight: 700; color: #fff; }
.drawer-sub { font-size: 12px; color: rgba(255,255,255,.4); margin-top: 3px; }
.drawer-close { background: none; border: none; color: rgba(255,255,255,.4); font-size: 18px; cursor: pointer; padding: 0; line-height: 1; transition: color .15s; }
.drawer-close:hover { color: #fff; }

.drawer-steps {
    display: flex; align-items: center; padding: 16px 24px;
    border-bottom: 1px solid rgba(255,255,255,.06);
}
.step { display: flex; align-items: center; gap: 7px; }
.step-num {
    width: 24px; height: 24px; border-radius: 50%; font-size: 12px; font-weight: 700;
    display: flex; align-items: center; justify-content: center;
    background: rgba(255,255,255,.1); color: rgba(255,255,255,.4); transition: all .2s;
}
.step.active .step-num { background: #009ef7; color: #fff; }
.step.done .step-num { background: #34d399; color: #fff; }
.step-label { font-size: 12px; color: rgba(255,255,255,.4); transition: color .2s; }
.step.active .step-label { color: #009ef7; font-weight: 600; }
.step.done .step-label { color: #34d399; }
.step-line { flex: 1; height: 1px; background: rgba(255,255,255,.1); margin: 0 10px; transition: background .2s; }
.step-line.done { background: #34d399; }

.drawer-error { margin: 12px 24px 0; padding: 10px 14px; background: rgba(239,68,68,.12); border: 1px solid rgba(239,68,68,.3); border-radius: 8px; color: #f87171; font-size: 13px; }
.drawer-body { flex: 1; overflow-y: auto; padding: 20px 24px; display: flex; flex-direction: column; gap: 14px; }
.step-info { background: rgba(0,158,247,.08); border: 1px solid rgba(0,158,247,.2); border-radius: 8px; padding: 10px 14px; font-size: 13px; color: rgba(255,255,255,.7); line-height: 1.6; }
.step-info code { background: rgba(0,158,247,.15); border-radius: 4px; padding: 1px 6px; font-size: 12px; color: #60a5fa; }
.form-group { display: flex; flex-direction: column; gap: 6px; }
.form-row { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
.form-group label { font-size: 12px; font-weight: 600; color: rgba(255,255,255,.5); text-transform: uppercase; letter-spacing: .5px; }
.req { color: #f87171; }
.form-group input, .form-group select, .form-group textarea {
    background: #1e1e30; border: 1px solid rgba(255,255,255,.1); border-radius: 8px;
    color: rgba(255,255,255,.85); padding: 9px 12px; font-size: 14px; outline: none;
    font-family: 'Inter', sans-serif; transition: border-color .15s;
}
.form-group input:focus, .form-group select:focus, .form-group textarea:focus { border-color: rgba(0,158,247,.5); }
.form-group input::placeholder, .form-group textarea::placeholder { color: rgba(255,255,255,.25); }
.form-group select option { background: #1e1e30; }
.form-group textarea { resize: vertical; min-height: 64px; }
.coords-preview {
    display: flex; align-items: center; gap: 12px;
    background: rgba(52,211,153,.08); border: 1px solid rgba(52,211,153,.2);
    border-radius: 10px; padding: 12px 16px;
}
.coords-pin { font-size: 24px; }
.coords-val { font-family: monospace; font-size: 14px; color: #34d399; font-weight: 600; }
.coords-hint { font-size: 11px; color: rgba(255,255,255,.35); margin-top: 2px; }
.drawer-footer {
    display: flex; align-items: center; justify-content: space-between;
    padding: 16px 24px; border-top: 1px solid rgba(255,255,255,.07);
    background: #0e0e1a;
}
.footer-right { display: flex; align-items: center; gap: 12px; }
.submitting-label { font-size: 13px; color: rgba(255,255,255,.45); }
.inv-btn-primary { background: linear-gradient(135deg,#009ef7,#0070c0); color: #fff; border: none; border-radius: 9px; padding: 9px 20px; font-size: 14px; font-weight: 600; cursor: pointer; transition: opacity .15s, transform .1s; }
.inv-btn-primary:hover:not(:disabled) { opacity: .9; transform: translateY(-1px); }
.inv-btn-primary:disabled { opacity: .45; cursor: not-allowed; }
.inv-btn-deploy { background: linear-gradient(135deg,#34d399,#059669); }
.inv-btn-outline { background: transparent; color: rgba(255,255,255,.6); border: 1px solid rgba(255,255,255,.15); border-radius: 9px; padding: 9px 16px; font-size: 14px; cursor: pointer; transition: all .15s; }
.inv-btn-outline:hover:not(:disabled) { border-color: rgba(255,255,255,.35); color: #fff; }
</style>
