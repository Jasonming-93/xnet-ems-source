<template>
    <div
        v-if="
            monitor.type === 'http' ||
            monitor.type === 'keyword' ||
            monitor.type === 'json-query'
        "
    >
        <h2 class="mt-5 mb-2">{{ $t("Proxy") }}</h2>
        <p v-if="$root.proxyList.length === 0">
            {{ $t("Not available, please setup.") }}
        </p>

        <div v-if="$root.proxyList.length > 0" class="form-check my-3">
            <input
                id="proxy-disable"
                v-model="monitor.proxyId"
                :value="null"
                name="proxy"
                class="form-check-input"
                type="radio"
            />
            <label class="form-check-label" for="proxy-disable">{{ $t("No Proxy") }}</label>
        </div>

        <div v-for="proxy in $root.proxyList" :key="proxy.id" class="form-check my-3">
            <input
                :id="`proxy-${proxy.id}`"
                v-model="monitor.proxyId"
                :value="proxy.id"
                name="proxy"
                class="form-check-input"
                type="radio"
            />

            <label class="form-check-label" :for="`proxy-${proxy.id}`">
                {{ proxy.host }}:{{ proxy.port }} ({{ proxy.protocol }})
                <a href="#" @click="$emit('show-proxy-dialog', proxy.id)">{{ $t("Edit") }}</a>
            </label>

            <span v-if="proxy.default === true" class="badge bg-primary ms-2">
                {{ $t("default") }}
            </span>
        </div>

        <button class="btn btn-primary me-2" type="button" @click="$emit('show-proxy-dialog')">
            {{ $t("Setup Proxy") }}
        </button>
    </div>
</template>

<script>
export default {
    name: "EditMonitorProxySettings",
    props: {
        modelValue: {
            type: Object,
            required: true,
        },
    },
    emits: ["update:modelValue", "show-proxy-dialog"],
    computed: {
        monitor: {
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
