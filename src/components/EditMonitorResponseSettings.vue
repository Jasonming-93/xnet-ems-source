<template>
    <div>
        <h2 class="mt-5 mb-2">{{ $t("Response") }}</h2>
        <div class="my-3">
            <label for="checkfor" class="form-label">{{ $t("Check for") }}</label>
            <select id="checkfor" v-model="monitor.responsecheck" class="form-select">
                <option :value="null">
                    {{ $t("None") }}
                </option>
                <option value="keyword">
                    {{ $t("Keyword") }}
                </option>
                <option value="json-query">
                    {{ $t("Json Query Expression") }}
                </option>
            </select>
        </div>

        <!-- Keyword -->
        <template v-if="monitor.responsecheck === 'keyword'">
            <div class="my-3">
                <label for="keyword" class="form-label">{{ $t("Keyword") }}</label>
                <input
                    id="keyword"
                    v-model="monitor.keyword"
                    type="text"
                    class="form-control"
                />
                <div class="form-text">
                    {{ $t("keywordDescription") }}
                </div>
            </div>

            <!-- Invert keyword -->
            <div class="my-3 form-check">
                <input
                    id="invert-keyword"
                    v-model="monitor.invertKeyword"
                    class="form-check-input"
                    type="checkbox"
                />
                <label class="form-check-label" for="invert-keyword">
                    {{ $t("Invert Keyword") }}
                </label>
                <div class="form-text">
                    {{ $t("invertKeywordDescription") }}
                </div>
            </div>
        </template>

        <!-- Json Query -->
        <template v-if="monitor.responsecheck === 'json-query'">
            <div class="my-3">
                <div class="my-2">
                    <label for="jsonPath" class="form-label mb-0">
                        {{ $t("Json Query Expression") }}
                    </label>
                    <i18n-t tag="div" class="form-text mb-2" keypath="jsonQueryDescription">
                        <a href="https://jsonata.org/">jsonata.org</a>
                        <a href="https://try.jsonata.org/">{{ $t("playground") }}</a>
                    </i18n-t>
                    <input
                        id="jsonPath"
                        v-model="monitor.jsonPath"
                        type="text"
                        class="form-control"
                        placeholder="$"
                        required
                    />
                </div>

                <div class="d-flex align-items-start">
                    <div class="me-2">
                        <label for="json_path_operator" class="form-label">
                            {{ $t("Condition") }}
                        </label>
                        <select
                            id="json_path_operator"
                            v-model="monitor.jsonPathOperator"
                            class="form-select me-3"
                            required
                        >
                            <option value=">">&gt;</option>
                            <option value=">=">&gt;=</option>
                            <option value="<">&lt;</option>
                            <option value="<=">&lt;=</option>
                            <option value="!=">&#33;=</option>
                            <option value="==">==</option>
                            <option value="contains">contains</option>
                        </select>
                    </div>
                    <div class="flex-grow-1">
                        <label for="expectedValue" class="form-label">
                            {{ $t("Expected Value") }}
                        </label>
                        <input
                            v-if="
                                monitor.jsonPathOperator !== 'contains' &&
                                monitor.jsonPathOperator !== '==' &&
                                monitor.jsonPathOperator !== '!='
                            "
                            id="expectedValue"
                            v-model="monitor.expectedValue"
                            type="number"
                            class="form-control"
                            required
                            step=".01"
                        />
                        <input
                            v-else
                            id="expectedValue"
                            v-model="monitor.expectedValue"
                            type="text"
                            class="form-control"
                            required
                        />
                    </div>
                </div>
            </div>
        </template>
    </div>
</template>

<script>
export default {
    name: "EditMonitorResponseSettings",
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
