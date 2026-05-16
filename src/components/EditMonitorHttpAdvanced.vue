<template>
    <!-- HTTP / Keyword / JSON-query / gRPC-keyword: advanced response options -->
    <template
        v-if="
            monitor.type === 'http' ||
            monitor.type === 'keyword' ||
            monitor.type === 'json-query' ||
            monitor.type === 'grpc-keyword'
        "
    >
        <!-- Max Redirects -->
        <div class="my-3">
            <label for="maxRedirects" class="form-label">{{ $t("Max. Redirects") }}</label>
            <input
                id="maxRedirects"
                v-model="monitor.maxredirects"
                type="number"
                class="form-control"
                required
                min="0"
                step="1"
            />
            <div class="form-text">
                {{ $t("maxRedirectDescription") }}
            </div>
        </div>

        <!-- Save Error Response -->
        <div
            v-if="
                monitor.type === 'http' ||
                monitor.type === 'keyword' ||
                monitor.type === 'json-query'
            "
            class="my-3"
        >
            <div class="form-check">
                <input
                    id="saveErrorResponse"
                    v-model="monitor.saveErrorResponse"
                    class="form-check-input"
                    type="checkbox"
                />
                <label class="form-check-label" for="saveErrorResponse">
                    {{ $t("saveErrorResponseForNotifications") }}
                </label>
            </div>
            <div class="form-text">
                <i18n-t keypath="saveResponseDescription" tag="div" class="form-text">
                    <template #templateVariable>
                        <code>heartbeatJSON.response</code>
                    </template>
                </i18n-t>
            </div>
        </div>

        <!-- Save (All) Responses -->
        <div
            v-if="
                (monitor.type === 'http' ||
                    monitor.type === 'keyword' ||
                    monitor.type === 'json-query') &&
                monitor.saveErrorResponse
            "
            class="my-3"
        >
            <div class="form-check">
                <input
                    id="saveResponse"
                    v-model="monitor.saveResponse"
                    class="form-check-input"
                    type="checkbox"
                />
                <label class="form-check-label" for="saveResponse">
                    {{ $t("saveResponseForNotifications") }}
                </label>
            </div>
            <div class="form-text">
                <i18n-t keypath="saveResponseDescription" tag="div" class="form-text">
                    <template #templateVariable>
                        <code>heartbeatJSON.response</code>
                    </template>
                </i18n-t>
            </div>
        </div>

        <!-- Response Max Length -->
        <div
            v-if="
                (monitor.type === 'http' ||
                    monitor.type === 'keyword' ||
                    monitor.type === 'json-query') &&
                (monitor.saveResponse || monitor.saveErrorResponse)
            "
            class="my-3"
        >
            <label for="responseMaxLength" class="form-label">
                {{ $t("responseMaxLength") }}
            </label>
            <input
                id="responseMaxLength"
                v-model="monitor.responseMaxLength"
                type="number"
                class="form-control"
                required
                min="0"
                step="1"
            />
            <div class="form-text">
                {{ $t("responseMaxLengthDescription") }}
            </div>
        </div>

        <!-- Accepted Status Codes -->
        <div class="my-3">
            <label for="acceptedStatusCodes" class="form-label">
                {{ $t("Accepted Status Codes") }}
            </label>
            <VueMultiselect
                id="acceptedStatusCodes"
                v-model="monitor.accepted_statuscodes"
                :options="acceptedStatusCodeOptions"
                :multiple="true"
                :close-on-select="false"
                :clear-on-select="false"
                :preserve-search="true"
                :placeholder="$t('Pick Accepted Status Codes...')"
                :preselect-first="false"
                :max-height="600"
                :taggable="true"
            ></VueMultiselect>
            <div class="form-text">
                {{ $t("acceptedStatusCodesDescription") }}
            </div>
        </div>

        <!-- IP Family -->
        <div class="my-3">
            <label for="ipFamily" class="form-label">{{ $t("Ip Family") }}</label>
            <select id="ipFamily" v-model="monitor.ipFamily" class="form-select">
                <option :value="null">{{ $t("auto-select") }}</option>
                <option value="ipv4">IPv4</option>
                <option value="ipv6">IPv6</option>
            </select>
            <i18n-t
                v-if="monitor.ipFamily == null"
                keypath="ipFamilyDescriptionAutoSelect"
                tag="div"
                class="form-text"
            >
                <template #happyEyeballs>
                    <a href="https://en.wikipedia.org/wiki/Happy_Eyeballs" target="_blank">
                        {{ $t("Happy Eyeballs algorithm") }}
                    </a>
                </template>
            </i18n-t>
        </div>

        <!-- Globalping Accepted Status Codes (for globalping + http subtype) -->
        <div v-if="monitor.type === 'globalping' && monitor.subtype === 'http'" class="my-3">
            <label for="globalpingAcceptedStatusCodes" class="form-label">
                {{ $t("Accepted Status Codes") }}
            </label>
            <VueMultiselect
                id="globalpingAcceptedStatusCodes"
                v-model="monitor.accepted_statuscodes"
                :options="acceptedStatusCodeOptions"
                :multiple="true"
                :close-on-select="false"
                :clear-on-select="false"
                :preserve-search="true"
                :placeholder="$t('Pick Accepted Status Codes...')"
                :preselect-first="false"
                :max-height="600"
                :taggable="true"
            ></VueMultiselect>
            <div class="form-text">
                {{ $t("acceptedStatusCodesDescription") }}
            </div>
        </div>
    </template>
</template>

<script>
import VueMultiselect from "vue-multiselect";

export default {
    name: "EditMonitorHttpAdvanced",
    components: { VueMultiselect },
    props: {
        modelValue: {
            type: Object,
            required: true,
        },
        acceptedStatusCodeOptions: {
            type: Array,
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
