<template>
    <template v-if="monitor.type === 'globalping'">
        <!-- Hostname -->
        <div v-if="monitor.subtype === 'ping' || monitor.subtype === 'dns'" class="my-3">
            <label for="gp-hostname" class="form-label">{{ $t("Hostname") }}</label>
            <input
                id="gp-hostname"
                v-model="monitor.hostname"
                type="text"
                class="form-control"
                :pattern="ipOrHostnameRegexPattern"
                required
                data-testid="hostname-input"
            />
            <div class="form-text">
                {{ $t("GlobalpingHostname") }}
            </div>
        </div>

        <div v-if="monitor.subtype === 'http'" class="my-3">
            <label for="gp-url" class="form-label">{{ $t("URL") }}</label>
            <input
                id="gp-url"
                v-model="monitor.url"
                type="url"
                class="form-control"
                pattern="https?://.+"
                required
                data-testid="url-input"
            />
            <div class="form-text">
                {{ $t("GlobalpingHostname") }}
            </div>
        </div>

        <!-- Location -->
        <div class="my-3">
            <label for="gp-location" class="form-label">{{ $t("Location") }}</label>
            <input
                id="gp-location"
                v-model="monitor.location"
                type="text"
                class="form-control"
                required
            />
            <i18n-t keypath="GlobalpingLocationDescription" tag="div" class="form-text">
                <template #plus>
                    <code>+</code>
                </template>
                <template #amazonPlusGermany>
                    <code>amazon+germany</code>
                </template>
                <template #comcastPlusCalifornia>
                    <code>comcast+california</code>
                </template>
                <template #datacenter>
                    <code>+datacenter</code>
                </template>
                <template #fullDocs>
                    <a
                        href="https://github.com/jsdelivr/globalping?tab=readme-ov-file#basic-location-targeting-"
                        target="_blank"
                    >
                        {{ $t("GlobalpingLocationDocs") }}
                    </a>
                </template>
            </i18n-t>
        </div>

        <!-- IP Family -->
        <div class="my-3">
            <label for="gp-ipFamily" class="form-label">{{ $t("Ip Family") }}</label>
            <select id="gp-ipFamily" v-model="monitor.ipFamily" class="form-select">
                <option :value="null">{{ $t("auto-select") }}</option>
                <option value="ipv4">IPv4</option>
                <option value="ipv6">IPv6</option>
            </select>
            <div class="form-text">
                {{ $t("GlobalpingIpFamilyInfo") }}
            </div>
        </div>

        <div v-if="monitor.subtype === 'http' || monitor.subtype === 'dns'" class="my-3">
            <label for="gp-dns-server" class="form-label">
                {{ $t("Resolver Server") }}
            </label>
            <input
                id="gp-dns-server"
                v-model="monitor.dns_resolve_server"
                type="text"
                class="form-control"
            />
            <div class="form-text">
                {{ $t("GlobalpingResolverInfo") }}
            </div>
        </div>

        <!-- DNS -->
        <template v-if="monitor.subtype === 'dns'">
            <!-- Port -->
            <div class="my-3">
                <label for="gp-dns-port" class="form-label">{{ $t("Port") }}</label>
                <input
                    id="gp-dns-port"
                    v-model="monitor.port"
                    type="number"
                    class="form-control"
                    required
                    min="0"
                    max="65535"
                    step="1"
                    value="53"
                />
                <div class="form-text">
                    {{ $t("dnsPortDescription") }}
                </div>
            </div>

            <div class="my-3">
                <label for="gp-dns-resolve-type" class="form-label">
                    {{ $t("Resource Record Type") }}
                </label>
                <!-- :allow-empty="false" is not working, set a default value instead -->
                <VueMultiselect
                    id="gp-dns-resolve-type"
                    v-model="monitor.dns_resolve_type"
                    :options="dnsResolveTypeOptions"
                    :multiple="false"
                    :close-on-select="true"
                    :clear-on-select="false"
                    :preserve-search="false"
                    :placeholder="$t('Pick a RR-Type...')"
                    :preselect-first="false"
                    :max-height="500"
                    :taggable="false"
                    data-testid="resolve-type-select"
                ></VueMultiselect>
                <div class="form-text">
                    {{ $t("rrtypeDescription") }}
                </div>
            </div>

            <div class="my-3">
                <label for="gp-keyword" class="form-label">{{ $t("RecordMatch") }}</label>
                <input
                    id="gp-keyword"
                    v-model="monitor.keyword"
                    type="text"
                    class="form-control"
                />
                <div class="form-text">
                    {{ $t("RegexMatch") }}
                </div>
            </div>
        </template>

        <!-- Protocol -->
        <div class="my-3">
            <label for="gp-protocol" class="form-label">{{ $t("Protocol") }}</label>
            <select id="gp-protocol" v-model="monitor.protocol" class="form-select" required>
                <template v-if="monitor.subtype === 'ping'">
                    <option value="ICMP">ICMP</option>
                    <option value="TCP">TCP</option>
                </template>
                <template v-else-if="monitor.subtype === 'http'">
                    <option :value="null">{{ $t("auto-select") }}</option>
                    <option value="HTTP2">HTTP2</option>
                </template>
                <template v-else-if="monitor.subtype === 'dns'">
                    <option value="UDP">UDP</option>
                    <option value="TCP">TCP</option>
                </template>
            </select>
        </div>
    </template>
</template>

<script>
import VueMultiselect from "vue-multiselect";

export default {
    components: {
        VueMultiselect,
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
            dnsResolveTypeOptions: [],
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
        ipOrHostnameRegexPattern() {
            // Matches FQDN or IPv4/IPv6
            return "^(([a-zA-Z0-9]|[a-zA-Z0-9][a-zA-Z0-9\\-]*[a-zA-Z0-9])\\.)*([A-Za-z0-9]|[A-Za-z0-9][A-Za-z0-9\\-]*[A-Za-z0-9])$|^((25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\\.){3}(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$|^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))$";
        },
    },
    mounted() {
        // Initialise DNS RR-type options (same list as EditMonitor init())
        this.dnsResolveTypeOptions = [
            "A", "AAAA", "CAA", "CNAME", "DS", "DNSKEY", "MX",
            "NS", "NSEC", "PTR", "RRSIG", "SOA", "TXT", "SRV",
        ];
    },
};
</script>
