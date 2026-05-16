<template>
    <!-- Ping / Globalping Ping advanced options -->
    <div v-if="monitor.type === 'ping' || (monitor.type === 'globalping' && monitor.subtype === 'ping')">
        <!-- Max Packets / Count -->
        <div class="my-3">
            <label for="ping-count" class="form-label">{{ $t("pingCountLabel") }}</label>
            <input
                id="ping-count"
                v-model="monitor.ping_count"
                type="number"
                class="form-control"
                required
                min="1"
                max="100"
                step="1"
            />
            <div class="form-text">
                {{ $t("pingCountDescription") }}
            </div>
        </div>

        <!-- Numeric Output (ping only) -->
        <div v-if="monitor.type === 'ping'" class="my-3 form-check">
            <input
                id="ping_numeric"
                v-model="monitor.ping_numeric"
                type="checkbox"
                class="form-check-input"
                :checked="monitor.ping_numeric"
            />
            <label class="form-check-label" for="ping_numeric">
                {{ $t("pingNumericLabel") }}
            </label>
            <div class="form-text">
                {{ $t("pingNumericDescription") }}
            </div>
        </div>

        <!-- Packet size (ping only) -->
        <div v-if="monitor.type === 'ping'" class="my-3">
            <label for="packet-size" class="form-label">{{ $t("Packet Size") }}</label>
            <input
                id="packet-size"
                v-model="monitor.packetSize"
                type="number"
                class="form-control"
                required
                min="1"
                :max="65500"
                step="1"
            />
        </div>

        <!-- Per-request timeout (ping only) -->
        <div v-if="monitor.type === 'ping'" class="my-3">
            <label for="ping_per_request_timeout" class="form-label">
                {{ $t("pingPerRequestTimeoutLabel") }}
            </label>
            <input
                id="ping_per_request_timeout"
                v-model="monitor.ping_per_request_timeout"
                type="number"
                class="form-control"
                required
                min="0"
                max="300"
                step="1"
            />
            <div class="form-text">
                {{ $t("pingPerRequestTimeoutDescription") }}
            </div>
        </div>
    </div>
</template>

<script>
export default {
    name: "EditMonitorPingOptions",
    props: {
        modelValue: {
            type: Object,
            required: true,
        },
    },
    emits: ["update:modelValue"],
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
