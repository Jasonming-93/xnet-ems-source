<template>
    <div>
        <!-- HTTP Auth -->
        <h4 class="mt-5 mb-2">{{ $t("Authentication") }}</h4>

        <!-- Method -->
        <div class="my-3">
            <label for="auth-method" class="form-label">{{ $t("Method") }}</label>
            <select id="auth-method" v-model="localMonitor.authMethod" class="form-select">
                <option :value="null">
                    {{ $t("None") }}
                </option>
                <option value="basic">
                    {{ $t("HTTP Basic Auth") }}
                </option>
                <option value="oauth2-cc">
                    {{ $t("OAuth2: Client Credentials") }}
                </option>
                <option value="ntlm">NTLM</option>
                <option value="mtls">mTLS</option>
            </select>
        </div>
        <template v-if="localMonitor.authMethod && localMonitor.authMethod !== null">
            <template v-if="localMonitor.authMethod === 'mtls'">
                <div class="my-3">
                    <label for="tls-cert" class="form-label">
                        {{ $t("mtls-auth-server-cert-label") }}
                    </label>
                    <textarea
                        id="tls-cert"
                        v-model="localMonitor.tlsCert"
                        class="form-control"
                        :placeholder="$t('mtls-auth-server-cert-placeholder')"
                        required
                    ></textarea>
                </div>
                <div class="my-3">
                    <label for="tls-key" class="form-label">
                        {{ $t("mtls-auth-server-key-label") }}
                    </label>
                    <textarea
                        id="tls-key"
                        v-model="localMonitor.tlsKey"
                        class="form-control"
                        :placeholder="$t('mtls-auth-server-key-placeholder')"
                        required
                    ></textarea>
                </div>
                <div class="my-3">
                    <label for="tls-ca" class="form-label">
                        {{ $t("mtls-auth-server-ca-label") }}
                    </label>
                    <textarea
                        id="tls-ca"
                        v-model="localMonitor.tlsCa"
                        class="form-control"
                        :placeholder="$t('mtls-auth-server-ca-placeholder')"
                    ></textarea>
                </div>
            </template>
            <template v-else-if="localMonitor.authMethod === 'oauth2-cc'">
                <div class="my-3">
                    <label for="oauth_auth_method" class="form-label">
                        {{ $t("Authentication Method") }}
                    </label>
                    <select
                        id="oauth_auth_method"
                        v-model="localMonitor.oauth_auth_method"
                        class="form-select"
                    >
                        <option value="client_secret_basic">
                            {{ $t("Authorization Header") }}
                        </option>
                        <option value="client_secret_post">
                            {{ $t("Form Data Body") }}
                        </option>
                    </select>
                </div>
                <div class="my-3">
                    <label for="oauth_token_url" class="form-label">
                        {{ $t("OAuth Token URL") }}
                    </label>
                    <input
                        id="oauth_token_url"
                        v-model="localMonitor.oauth_token_url"
                        type="text"
                        class="form-control"
                        :placeholder="$t('OAuth Token URL')"
                        required
                    />
                </div>
                <div class="my-3">
                    <label for="oauth_client_id" class="form-label">
                        {{ $t("Client ID") }}
                    </label>
                    <input
                        id="oauth_client_id"
                        v-model="localMonitor.oauth_client_id"
                        type="text"
                        class="form-control"
                        :placeholder="$t('Client ID')"
                        required
                    />
                </div>
                <template
                    v-if="
                        localMonitor.oauth_auth_method === 'client_secret_post' ||
                        localMonitor.oauth_auth_method === 'client_secret_basic'
                    "
                >
                    <div class="my-3">
                        <label for="oauth_client_secret" class="form-label">
                            {{ $t("Client Secret") }}
                        </label>
                        <HiddenInput
                            id="oauth_client_secret"
                            v-model="localMonitor.oauth_client_secret"
                            :placeholder="$t('Client Secret')"
                            :required="true"
                        />
                    </div>
                    <div class="my-3">
                        <label for="oauth_scopes" class="form-label">
                            {{ $t("OAuth Scope") }}
                        </label>
                        <input
                            id="oauth_scopes"
                            v-model="localMonitor.oauth_scopes"
                            type="text"
                            class="form-control"
                            :placeholder="$t('Optional: Space separated list of scopes')"
                        />
                    </div>
                    <div class="my-3">
                        <label for="oauth_audience" class="form-label">
                            {{ $t("OAuth Audience") }}
                        </label>
                        <input
                            id="oauth_audience"
                            v-model="localMonitor.oauth_audience"
                            type="text"
                            class="form-control"
                            :placeholder="$t('Optional: The audience to request the JWT for')"
                        />
                    </div>
                </template>
            </template>
            <template v-else>
                <div class="my-3">
                    <label for="basicauth-user" class="form-label">{{ $t("Username") }}</label>
                    <input
                        id="basicauth-user"
                        v-model="localMonitor.basic_auth_user"
                        type="text"
                        class="form-control"
                        :placeholder="$t('Username')"
                    />
                </div>

                <div class="my-3">
                    <label for="basicauth-pass" class="form-label">{{ $t("Password") }}</label>
                    <HiddenInput
                        id="basicauth-pass"
                        v-model="localMonitor.basic_auth_pass"
                        autocomplete="new-password"
                        :placeholder="$t('Password')"
                    />
                </div>
                <template v-if="localMonitor.authMethod === 'ntlm'">
                    <div class="my-3">
                        <label for="ntlm-domain" class="form-label">{{ $t("Domain") }}</label>
                        <input
                            id="ntlm-domain"
                            v-model="localMonitor.authDomain"
                            type="text"
                            class="form-control"
                            :placeholder="$t('Domain')"
                        />
                    </div>

                    <div class="my-3">
                        <label for="ntlm-workstation" class="form-label">
                            {{ $t("Workstation") }}
                        </label>
                        <input
                            id="ntlm-workstation"
                            v-model="localMonitor.authWorkstation"
                            type="text"
                            class="form-control"
                            :placeholder="$t('Workstation')"
                        />
                    </div>
                </template>
            </template>
        </template>
    </div>
</template>

<script>
import HiddenInput from "./HiddenInput.vue";

export default {
    name: "EditMonitorAuthOptions",
    components: {
        HiddenInput,
    },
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
