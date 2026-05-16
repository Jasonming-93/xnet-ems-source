<template>
    <template
        v-if="
            monitor.type === 'http' ||
            monitor.type === 'keyword' ||
            monitor.type === 'json-query'
        "
    >
        <h2 class="mt-5 mb-2">{{ $t("HTTP Options") }}</h2>

        <!-- Method -->
        <div class="my-3">
            <label for="method" class="form-label">{{ $t("Method") }}</label>
            <select id="method" v-model="monitor.method" class="form-select">
                <option value="GET">GET</option>
                <option value="POST">POST</option>
                <option value="PUT">PUT</option>
                <option value="PATCH">PATCH</option>
                <option value="DELETE">DELETE</option>
                <option value="HEAD">HEAD</option>
                <option value="OPTIONS">OPTIONS</option>
            </select>
        </div>

        <!-- Encoding -->
        <div class="my-3">
            <label for="httpBodyEncoding" class="form-label">{{ $t("Body Encoding") }}</label>
            <select
                id="httpBodyEncoding"
                v-model="monitor.httpBodyEncoding"
                class="form-select"
            >
                <option value="json">JSON</option>
                <option value="form">x-www-form-urlencoded</option>
                <option value="xml">XML</option>
            </select>
        </div>

        <!-- Body -->
        <div class="my-3">
            <label for="body" class="form-label">{{ $t("Body") }}</label>
            <textarea
                id="body"
                v-model="monitor.body"
                class="form-control"
                :placeholder="bodyPlaceholder"
            ></textarea>
        </div>

        <!-- Headers -->
        <div class="my-3">
            <label for="headers" class="form-label">{{ $t("Headers") }}</label>
            <textarea
                id="headers"
                v-model="monitor.headers"
                class="form-control"
                :placeholder="headersPlaceholder"
            ></textarea>
        </div>

        <!-- HTTP Auth -->
        <slot name="auth" />
    </template>
</template>

<script>
export default {
    name: "EditMonitorHttpOptions",
    props: {
        modelValue: {
            type: Object,
            required: true,
        },
        bodyPlaceholder: {
            type: String,
            default: "",
        },
        headersPlaceholder: {
            type: String,
            default: "",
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
