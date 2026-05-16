<template>
    <div>
        <!-- Certificate Expiry -->
        <div
            v-if="
                monitor.type === 'http' ||
                monitor.type === 'keyword' ||
                monitor.type === 'json-query' ||
                (monitor.type === 'port' &&
                    ['starttls', 'secure'].includes(monitor.smtpSecurity)) ||
                (monitor.type === 'globalping' && monitor.subtype === 'http')
            "
            class="my-3 form-check"
            :title="monitor.ignoreTls ? $t('ignoredTLSError') : ''"
        >
            <input
                id="expiry-notification"
                v-model="monitor.expiryNotification"
                class="form-check-input"
                type="checkbox"
                :disabled="monitor.ignoreTls"
            />
            <label class="form-check-label" for="expiry-notification">
                {{ $t("Certificate Expiry Notification") }}
            </label>
            <div class="form-text">
                {{ $t("certificateExpiryNotificationHelp") }}
            </div>
        </div>

        <!-- Screenshot Delay - Real Browser only -->
        <div v-if="monitor.type === 'real-browser'" class="my-3">
            <label for="screenshot-delay" class="form-label">
                {{
                    $t("Screenshot Delay", {
                        milliseconds: $t("milliseconds", monitor.screenshot_delay),
                    })
                }}
            </label>
            <input
                id="screenshot-delay"
                v-model="monitor.screenshot_delay"
                type="number"
                class="form-control"
                min="0"
                :max="Math.floor(monitor.interval * 1000 * 0.5)"
                step="100"
            />
            <div class="form-text">
                {{
                    $t("screenshotDelayDescription", {
                        maxValueMs: Math.floor(monitor.interval * 1000 * 0.5),
                    })
                }}
            </div>
            <div v-if="monitor.screenshot_delay" class="form-text text-warning">
                {{ $t("screenshotDelayWarning") }}
            </div>
        </div>

        <div v-if="showDomainExpiryNotification" class="my-3 form-check">
            <input
                id="domain-expiry-notification"
                v-model="monitor.domainExpiryNotification"
                class="form-check-input"
                type="checkbox"
            />
            <label class="form-check-label" for="domain-expiry-notification">
                {{ $t("labelDomainNameExpiryNotification") }}
            </label>
            <div class="form-text">
                {{ $t("domainExpiryNotificationHelp") }}
            </div>
            <div
                v-if="monitor.domainExpiryNotification && domainExpiryUnsupportedReason"
                class="form-text"
            >
                {{ domainExpiryUnsupportedReason }}
            </div>
        </div>

        <div v-if="monitor.type === 'websocket-upgrade'" class="my-3 form-check">
            <input
                id="wsIgnoreSecWebsocketAcceptHeader"
                v-model="monitor.wsIgnoreSecWebsocketAcceptHeader"
                class="form-check-input"
                type="checkbox"
            />
            <i18n-t
                tag="label"
                keypath="Ignore Sec-WebSocket-Accept header"
                class="form-check-label"
                for="wsIgnoreSecWebsocketAcceptHeader"
            >
                <code>Sec-Websocket-Accept</code>
            </i18n-t>
            <div class="form-text">
                {{ $t("ignoreSecWebsocketAcceptHeaderDescription") }}
            </div>
        </div>

        <div
            v-if="
                monitor.type === 'http' ||
                monitor.type === 'keyword' ||
                monitor.type === 'json-query' ||
                monitor.type === 'redis' ||
                (monitor.type === 'globalping' && monitor.subtype === 'http')
            "
            class="my-3 form-check"
        >
            <input
                id="ignore-tls"
                v-model="monitor.ignoreTls"
                class="form-check-input"
                type="checkbox"
                value=""
            />
            <label class="form-check-label" for="ignore-tls">
                {{ monitor.type === "redis" ? $t("ignoreTLSErrorGeneral") : $t("ignoreTLSError") }}
            </label>
        </div>

        <div
            v-if="
                monitor.type === 'http' ||
                monitor.type === 'keyword' ||
                monitor.type === 'json-query' ||
                (monitor.type === 'globalping' && monitor.subtype === 'http')
            "
            class="my-3 form-check"
        >
            <input
                id="cache-bust"
                v-model="monitor.cacheBust"
                class="form-check-input"
                type="checkbox"
                value=""
            />
            <label class="form-check-label" for="cache-bust">
                <i18n-t
                    tag="label"
                    keypath="cacheBusterParam"
                    class="form-check-label"
                    for="cache-bust"
                >
                    <code>uptime_kuma_cachebuster</code>
                </i18n-t>
            </label>
            <div class="form-text">
                {{ $t("cacheBusterParamDescription") }}
            </div>
        </div>

        <div class="my-3 form-check">
            <input
                id="upside-down"
                v-model="monitor.upsideDown"
                class="form-check-input"
                type="checkbox"
            />
            <label class="form-check-label" for="upside-down">
                {{ $t("Upside Down Mode") }}
            </label>
            <div class="form-text">
                {{ $t("upsideDownModeDescription") }}
            </div>
        </div>

        <div v-if="monitor.type === 'gamedig'" class="my-3 form-check">
            <input
                id="gamedig-guess-port"
                v-model="monitor.gamedigGivenPortOnly"
                :true-value="false"
                :false-value="true"
                class="form-check-input"
                type="checkbox"
            />
            <label class="form-check-label" for="gamedig-guess-port">
                {{ $t("gamedigGuessPort") }}
            </label>
            <div class="form-text">
                {{ $t("gamedigGuessPortDescription") }}
            </div>
        </div>
    </div>
</template>

<script>
export default {
    name: "EditMonitorAdvancedToggles",
    props: {
        modelValue: {
            type: Object,
            required: true,
        },
        showDomainExpiryNotification: {
            type: Boolean,
            required: true,
        },
        domainExpiryUnsupportedReason: {
            type: String,
            default: null,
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
