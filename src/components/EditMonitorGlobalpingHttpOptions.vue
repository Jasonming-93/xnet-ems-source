<template>
    <!-- Globalping HTTP subtype: Method, Headers, Auth -->
    <template v-if="monitor.type === 'globalping' && monitor.subtype === 'http'">
        <h2 class="mt-5 mb-2">{{ $t("HTTP Options") }}</h2>

        <!-- Method -->
        <div class="my-3">
            <label for="gp-method" class="form-label">{{ $t("Method") }}</label>
            <select id="gp-method" v-model="monitor.method" class="form-select">
                <option value="HEAD">HEAD</option>
                <option value="GET">GET</option>
                <option value="OPTIONS">OPTIONS</option>
            </select>
        </div>

        <!-- Headers -->
        <div class="my-3">
            <label for="gp-headers" class="form-label">{{ $t("Headers") }}</label>
            <textarea
                id="gp-headers"
                v-model="monitor.headers"
                class="form-control"
                :placeholder="headersPlaceholder"
            ></textarea>
        </div>

        <!-- HTTP Auth -->
        <h4 class="mt-5 mb-2">{{ $t("Authentication") }}</h4>

        <div class="my-3">
            <label for="gp-auth-method" class="form-label">{{ $t("Method") }}</label>
            <select id="gp-auth-method" v-model="monitor.authMethod" class="form-select">
                <option :value="null">{{ $t("None") }}</option>
                <option value="basic">{{ $t("HTTP Basic Auth") }}</option>
                <option value="oauth2-cc">{{ $t("OAuth2: Client Credentials") }}</option>
            </select>
        </div>

        <!-- Basic Auth -->
        <template v-if="monitor.authMethod === 'basic'">
            <div class="my-3">
                <label for="gp-basicauth-user" class="form-label">{{ $t("Username") }}</label>
                <input
                    id="gp-basicauth-user"
                    v-model="monitor.basic_auth_user"
                    type="text"
                    class="form-control"
                    :placeholder="$t('Username')"
                />
            </div>
            <div class="my-3">
                <label for="gp-basicauth-pass" class="form-label">{{ $t("Password") }}</label>
                <input
                    id="gp-basicauth-pass"
                    v-model="monitor.basic_auth_pass"
                    type="password"
                    autocomplete="new-password"
                    class="form-control"
                    :placeholder="$t('Password')"
                />
            </div>
        </template>

        <!-- OAuth2 CC -->
        <template v-else-if="monitor.authMethod === 'oauth2-cc'">
            <div class="my-3">
                <label for="gp-oauth-method" class="form-label">
                    {{ $t("Authentication Method") }}
                </label>
                <select id="gp-oauth-method" v-model="monitor.oauth_auth_method" class="form-select">
                    <option value="client_secret_basic">{{ $t("Authorization Header") }}</option>
                    <option value="client_secret_post">{{ $t("Form Data Body") }}</option>
                </select>
            </div>
            <div class="my-3">
                <label for="gp-oauth-token-url" class="form-label">{{ $t("OAuth Token URL") }}</label>
                <input
                    id="gp-oauth-token-url"
                    v-model="monitor.oauth_token_url"
                    type="text"
                    class="form-control"
                    :placeholder="$t('OAuth Token URL')"
                    required
                />
            </div>
            <div class="my-3">
                <label for="gp-oauth-client-id" class="form-label">{{ $t("Client ID") }}</label>
                <input
                    id="gp-oauth-client-id"
                    v-model="monitor.oauth_client_id"
                    type="text"
                    class="form-control"
                    :placeholder="$t('Client ID')"
                    required
                />
            </div>
            <template
                v-if="
                    monitor.oauth_auth_method === 'client_secret_post' ||
                    monitor.oauth_auth_method === 'client_secret_basic'
                "
            >
                <div class="my-3">
                    <label for="gp-oauth-client-secret" class="form-label">{{ $t("Client Secret") }}</label>
                    <input
                        id="gp-oauth-client-secret"
                        v-model="monitor.oauth_client_secret"
                        type="password"
                        class="form-control"
                        :placeholder="$t('Client Secret')"
                        required
                    />
                </div>
                <div class="my-3">
                    <label for="gp-oauth-scopes" class="form-label">{{ $t("OAuth Scope") }}</label>
                    <input
                        id="gp-oauth-scopes"
                        v-model="monitor.oauth_scopes"
                        type="text"
                        class="form-control"
                        :placeholder="$t('Optional: Space separated list of scopes')"
                    />
                </div>
                <div class="my-3">
                    <label for="gp-oauth-audience" class="form-label">{{ $t("OAuth Audience") }}</label>
                    <input
                        id="gp-oauth-audience"
                        v-model="monitor.oauth_audience"
                        type="text"
                        class="form-control"
                        :placeholder="$t('Optional: The audience to request the JWT for')"
                    />
                </div>
            </template>
        </template>

        <EditMonitorResponseSettings v-model="monitor" />
    </template>
</template>

<script>
import EditMonitorResponseSettings from "./EditMonitorResponseSettings.vue";

export default {
    name: "EditMonitorGlobalpingHttpOptions",
    components: { EditMonitorResponseSettings },
    props: {
        modelValue: {
            type: Object,
            required: true,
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
