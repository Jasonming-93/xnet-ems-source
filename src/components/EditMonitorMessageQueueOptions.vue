<template>
    <div>
        <!-- RabbitMQ Nodes List -->
        <template v-if="monitor.type === 'rabbitmq'">
            <div class="my-3">
                <label for="rabbitmqNodes" class="form-label">{{ $t("RabbitMQ Nodes") }}</label>
                <VueMultiselect
                    id="rabbitmqNodes"
                    v-model="monitor.rabbitmqNodes"
                    :required="true"
                    :multiple="true"
                    :options="[]"
                    :placeholder="$t('Enter the list of nodes')"
                    :tag-placeholder="$t('Press Enter to add node')"
                    :max-height="500"
                    :taggable="true"
                    :show-no-options="false"
                    :close-on-select="false"
                    :clear-on-select="false"
                    :preserve-search="false"
                    :preselect-first="false"
                    @tag="addRabbitmqNode"
                ></VueMultiselect>
                <div class="form-text">
                    {{ $t("rabbitmqNodesDescription", ["https://node1.rabbitmq.com:15672"]) }}
                </div>
            </div>

            <div class="my-3">
                <label for="rabbitmqUsername" class="form-label">
                    RabbitMQ {{ $t("RabbitMQ Username") }}
                </label>
                <input
                    id="rabbitmqUsername"
                    v-model="monitor.rabbitmqUsername"
                    type="text"
                    required
                    class="form-control"
                />
            </div>

            <div class="my-3">
                <label for="rabbitmqPassword" class="form-label">
                    {{ $t("RabbitMQ Password") }}
                </label>
                <HiddenInput
                    id="rabbitmqPassword"
                    v-model="monitor.rabbitmqPassword"
                    autocomplete="false"
                    required="true"
                ></HiddenInput>
            </div>
        </template>

        <!-- MQTT -->
        <template v-if="monitor.type === 'mqtt'">
            <div class="my-3">
                <label for="mqttUsername" class="form-label">MQTT {{ $t("Username") }}</label>
                <input
                    id="mqttUsername"
                    v-model="monitor.mqttUsername"
                    type="text"
                    class="form-control"
                />
            </div>

            <div class="my-3">
                <label for="mqttPassword" class="form-label">MQTT {{ $t("Password") }}</label>
                <HiddenInput
                    id="mqttPassword"
                    v-model="monitor.mqttPassword"
                    autocomplete="new-password"
                />
            </div>

            <div class="my-3">
                <label for="mqttTopic" class="form-label">MQTT {{ $t("Topic") }}</label>
                <input
                    id="mqttTopic"
                    v-model="monitor.mqttTopic"
                    type="text"
                    class="form-control"
                    required
                />
                <div class="form-text">
                    {{ $t("topicExplanation") }}
                </div>
            </div>

            <div class="my-3">
                <label for="mqttWebsocketPath" class="form-label">
                    {{ $t("mqttWebSocketPath") }}
                </label>
                <input
                    v-if="/wss?:\/\/.+/.test(monitor.hostname)"
                    id="mqttWebsocketPath"
                    v-model="monitor.mqttWebsocketPath"
                    type="text"
                    class="form-control"
                />
                <input v-else type="text" class="form-control" disabled />
                <div class="form-text">
                    {{ $t("mqttWebsocketPathExplanation") }}
                </div>
            </div>

            <div class="my-3">
                <label for="mqttCheckType" class="form-label">MQTT {{ $t("Check Type") }}</label>
                <select
                    id="mqttCheckType"
                    v-model="monitor.mqttCheckType"
                    class="form-select"
                    required
                >
                    <option value="keyword">{{ $t("Keyword") }}</option>
                    <option value="json-query">{{ $t("Json Query") }}</option>
                </select>
            </div>

            <div v-if="monitor.mqttCheckType === 'keyword'" class="my-3">
                <label for="mqttSuccessKeyword" class="form-label">
                    MQTT {{ $t("successKeyword") }}
                </label>
                <input
                    id="mqttSuccessKeyword"
                    v-model="monitor.mqttSuccessMessage"
                    type="text"
                    class="form-control"
                />
                <div class="form-text">
                    {{ $t("successKeywordExplanation") }}
                </div>
            </div>

            <!-- Json Query -->
            <div v-if="monitor.mqttCheckType === 'json-query'" class="my-3">
                <label for="jsonPath" class="form-label">{{ $t("Json Query") }}</label>
                <input
                    id="jsonPath"
                    v-model="monitor.jsonPath"
                    type="text"
                    class="form-control"
                    required
                />

                <i18n-t tag="div" class="form-text" keypath="jsonQueryDescription">
                    <a href="https://jsonata.org/" target="_blank" rel="noopener noreferrer">
                        jsonata.org
                    </a>
                    <a href="https://try.jsonata.org/" target="_blank" rel="noopener noreferrer">
                        {{ $t("here") }}
                    </a>
                </i18n-t>
                <br />

                <label for="expectedValue" class="form-label">{{ $t("Expected Value") }}</label>
                <input
                    id="expectedValue"
                    v-model="monitor.expectedValue"
                    type="text"
                    class="form-control"
                    required
                />
            </div>
        </template>

        <!-- Kafka Producer only -->
        <template v-if="monitor.type === 'kafka-producer'">
            <h2 class="mt-5 mb-2">{{ $t("Kafka SASL Options") }}</h2>
            <div class="my-3">
                <label class="form-label" for="kafkaProducerSaslMechanism">
                    {{ $t("Mechanism") }}
                </label>
                <VueMultiselect
                    id="kafkaProducerSaslMechanism"
                    v-model="monitor.kafkaProducerSaslOptions.mechanism"
                    :options="kafkaSaslMechanismOptions"
                    :multiple="false"
                    :clear-on-select="false"
                    :preserve-search="false"
                    :placeholder="$t('Pick a SASL Mechanism...')"
                    :preselect-first="false"
                    :max-height="500"
                    :allow-empty="false"
                    :taggable="false"
                ></VueMultiselect>
            </div>
            <div v-if="monitor.kafkaProducerSaslOptions.mechanism !== 'None'">
                <div v-if="monitor.kafkaProducerSaslOptions.mechanism !== 'aws'" class="my-3">
                    <label for="kafkaProducerSaslUsername" class="form-label">
                        {{ $t("Username") }}
                    </label>
                    <input
                        id="kafkaProducerSaslUsername"
                        v-model="monitor.kafkaProducerSaslOptions.username"
                        type="text"
                        autocomplete="kafkaProducerSaslUsername"
                        class="form-control"
                    />
                </div>
                <div v-if="monitor.kafkaProducerSaslOptions.mechanism !== 'aws'" class="my-3">
                    <label for="kafkaProducerSaslPassword" class="form-label">
                        {{ $t("Password") }}
                    </label>
                    <HiddenInput
                        id="kafkaProducerSaslPassword"
                        v-model="monitor.kafkaProducerSaslOptions.password"
                        autocomplete="kafkaProducerSaslPassword"
                    />
                </div>
                <div v-if="monitor.kafkaProducerSaslOptions.mechanism === 'aws'" class="my-3">
                    <label for="kafkaProducerSaslAuthorizationIdentity" class="form-label">
                        {{ $t("Authorization Identity") }}
                    </label>
                    <input
                        id="kafkaProducerSaslAuthorizationIdentity"
                        v-model="monitor.kafkaProducerSaslOptions.authorizationIdentity"
                        type="text"
                        autocomplete="kafkaProducerSaslAuthorizationIdentity"
                        class="form-control"
                        required
                    />
                </div>
                <div v-if="monitor.kafkaProducerSaslOptions.mechanism === 'aws'" class="my-3">
                    <label for="kafkaProducerSaslAccessKeyId" class="form-label">
                        {{ $t("AccessKey Id") }}
                    </label>
                    <input
                        id="kafkaProducerSaslAccessKeyId"
                        v-model="monitor.kafkaProducerSaslOptions.accessKeyId"
                        type="text"
                        autocomplete="kafkaProducerSaslAccessKeyId"
                        class="form-control"
                        required
                    />
                </div>
                <div v-if="monitor.kafkaProducerSaslOptions.mechanism === 'aws'" class="my-3">
                    <label for="kafkaProducerSaslSecretAccessKey" class="form-label">
                        {{ $t("Secret AccessKey") }}
                    </label>
                    <HiddenInput
                        id="kafkaProducerSaslSecretAccessKey"
                        v-model="monitor.kafkaProducerSaslOptions.secretAccessKey"
                        autocomplete="kafkaProducerSaslSecretAccessKey"
                        :required="true"
                    />
                </div>
                <div v-if="monitor.kafkaProducerSaslOptions.mechanism === 'aws'" class="my-3">
                    <label for="kafkaProducerSaslSessionToken" class="form-label">
                        {{ $t("Session Token") }}
                    </label>
                    <HiddenInput
                        id="kafkaProducerSaslSessionToken"
                        v-model="monitor.kafkaProducerSaslOptions.sessionToken"
                        autocomplete="kafkaProducerSaslSessionToken"
                    />
                </div>
            </div>
        </template>
    </div>
</template>

<script>
import VueMultiselect from "vue-multiselect";
import HiddenInput from "./HiddenInput.vue";

export default {
    components: {
        VueMultiselect,
        HiddenInput,
    },
    props: {
        modelValue: {
            type: Object,
            required: true,
        },
    },
    emits: ["update:modelValue"],
    data() {
        return {
            kafkaSaslMechanismOptions: ["None", "plain", "scram-sha-256", "scram-sha-512", "aws"],
        };
    },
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
    mounted() {
        if (this.$root && this.$root.info && this.$root.info.kafkaSaslMechanisms) {
            this.kafkaSaslMechanismOptions = ["None", ...this.$root.info.kafkaSaslMechanisms];
        }
    },
    methods: {
        addRabbitmqNode(newTag) {
            this.monitor.rabbitmqNodes.push(newTag);
        },
    },
};
</script>
