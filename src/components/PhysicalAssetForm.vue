<template>
    <div class="row g-3 xnet-physical-asset-form">
        <!-- 第一行：角色与 PPPOE 用户名 -->
        <div class="col-md-6 mt-3">
            <label class="form-label w-100 text-center">{{ $t('device_role') }}</label>
            <select v-model="localMonitor.device_role" class="form-select">
                <optgroup :label="$t('ONU') || '终端接入'">
                    <option value="standard">{{ $t('role_standard') }}</option>
                    <option value="pppoe_onu">{{ $t('role_pppoe_onu') }}</option>
                </optgroup>
                <optgroup :label="$t('Core & Access') || '核心与接入'">
                    <option value="router">{{ $t('role_router') }}</option>
                    <option value="starlink">{{ $t('role_starlink') }}</option>
                </optgroup>
                <optgroup :label="$t('Switching') || '交换设备'">
                    <option value="standard_switch">{{ $t('role_standard_switch') }}</option>
                    <option value="ring_switch">{{ $t('role_ring_switch') }}</option>
                </optgroup>
                <optgroup :label="$t('Wireless') || '无线传输'">
                    <option value="bridge_tx">{{ $t('role_bridge_tx') }}</option>
                    <option value="bridge_rx">{{ $t('role_bridge_rx') }}</option>
                </optgroup>
                <optgroup :label="$t('Power') || '供电系统'">
                    <option value="power_node">{{ $t('role_power_node') }}</option>
                    <option value="ats_power_node">{{ $t('role_ats_power_node') }}</option>
                    <option value="power_ring">{{ $t('role_power_ring') }}</option>
                </optgroup>
            </select>
        </div>

        <div v-if="localMonitor.device_role === 'pppoe_onu'" class="col-md-6 mt-3">
            <label for="pppoe-username" class="form-label w-100 text-center">{{ $t('pppoe_username') }}</label>
            <input
                id="pppoe-username"
                v-model="localMonitor.pppoe_username"
                type="text"
                class="form-control"
                :placeholder="$t('pppoe_username')"
            />
        </div>
        <div v-else class="col-md-6 mt-3 d-none d-md-block">
            <!-- 占位符，保持对齐 -->
        </div>

        <!-- 第二行：状态与 MAC 地址 -->
        <div class="col-md-6 mt-3">
            <label for="physical-status" class="form-label w-100 text-center">{{ $t("physicalStatus") }}</label>
            <select
                id="physical-status"
                v-model="localMonitor.physicalStatus"
                class="form-select"
            >
                <option :value="null">— {{ $t("None") }} —</option>
                <option value="pending-deploy">{{ $t("statusPendingDeploy") }}</option>
                <option value="normal">{{ $t("statusNormal") }}</option>
                <option value="fault">{{ $t("statusFault") }}</option>
            </select>
        </div>

        <div class="col-md-6 mt-3">
            <label for="mac-address" class="form-label w-100 text-center">{{ $t("macAddress") }}</label>
            <input
                id="mac-address"
                v-model="localMonitor.macAddress"
                type="text"
                class="form-control"
                :placeholder="$t('macAddress')"
            />
        </div>
    </div>
</template>

<script>
export default {
    name: "PhysicalAssetForm",
    props: {
        modelValue: {
            type: Object,
            required: true,
        },
    },
    emits: ["update:modelValue"],
    computed: {
        localMonitor: {
            get() {
                return this.modelValue;
            },
            set(value) {
                this.$emit("update:modelValue", value);
            },
        },
    },
};
</script>

<style scoped>
.xnet-physical-asset-form {
    background: transparent;
}
</style>
