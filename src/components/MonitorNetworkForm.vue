<template>
    <div class="xnet-monitor-network-form">
        <!-- Interval -->
        <div class="my-3">
            <label for="interval" class="form-label">
                {{ $t("Heartbeat Interval") }} ({{ $t("checkEverySecond", [localMonitor.interval]) }})
            </label>
            <input
                id="interval"
                v-model="localMonitor.interval"
                type="number"
                class="form-control"
                required
                :min="minInterval"
                :max="maxInterval"
                step="1"
                @focus="$emit('interval-focus')"
                @blur="$emit('interval-blur')"
            />
            <div class="form-text">
                {{ localMonitor.humanReadableInterval }}
            </div>
            <div v-if="localMonitor.interval < 20" class="form-text">
                {{ $t("minimumIntervalWarning") }}
            </div>
        </div>

        <!-- Retries -->
        <div class="my-3">
            <label for="maxRetries" class="form-label">{{ $t("Retries") }}</label>
            <input
                id="maxRetries"
                v-model="localMonitor.maxretries"
                type="number"
                class="form-control"
                required
                min="0"
                step="1"
            />
            <div class="form-text">
                {{ $t("retriesDescription") }}
            </div>
        </div>

        <!-- Retry Interval (only when retries > 0) -->
        <div v-if="localMonitor.maxretries" class="my-3">
            <label for="retry-interval" class="form-label">
                {{ $t("Heartbeat Retry Interval") }}
                <span>({{ $t("retryCheckEverySecond", [localMonitor.retryInterval]) }})</span>
            </label>
            <input
                id="retry-interval"
                v-model="localMonitor.retryInterval"
                type="number"
                class="form-control"
                required
                :min="minInterval"
                step="1"
                @focus="$emit('interval-focus')"
            />
            <div v-if="localMonitor.retryInterval < 20" class="form-text">
                {{ $t("minimumIntervalWarning") }}
            </div>
        </div>

        <!-- Retry only on status code failure (JSON Query only) -->
        <div v-if="localMonitor.type === 'json-query' && localMonitor.maxretries > 0" class="my-3">
            <div class="form-check">
                <input
                    id="retry-only-on-status-code-failure"
                    v-model="localMonitor.retryOnlyOnStatusCodeFailure"
                    type="checkbox"
                    class="form-check-input"
                />
                <label for="retry-only-on-status-code-failure" class="form-check-label">
                    {{ $t("Only retry if status code check fails") }}
                </label>
            </div>
            <div class="form-text">
                {{ $t("retryOnlyOnStatusCodeFailureDescription") }}
            </div>
        </div>

        <!-- Timeout: HTTP / JSON query / Keyword / Ping / RabbitMQ / SNMP / Websocket Upgrade only -->
        <div v-if="showTimeout" class="my-3">
            <label for="timeout" class="form-label">
                {{ localMonitor.type === "ping" ? $t("pingGlobalTimeoutLabel") : $t("Request Timeout") }}
                <span v-if="localMonitor.type !== 'ping'">
                    ({{ $t("timeoutAfter", [localMonitor.timeout || clampedTimeout]) }})
                </span>
            </label>
            <input
                id="timeout"
                v-model="localMonitor.timeout"
                type="number"
                class="form-control"
                :min="timeoutMin"
                :max="timeoutMax"
                :step="timeoutStep"
                required
            />
            <div v-if="localMonitor.type === 'ping'" class="form-text">
                {{ $t("pingGlobalTimeoutDescription") }}
            </div>
        </div>

        <!-- Resend Notification if Down X times consecutively -->
        <div class="my-3">
            <label for="resend-interval" class="form-label">
                {{ $t("Resend Notification if Down X times consecutively") }}
                <span v-if="localMonitor.resendInterval > 0">
                    ({{ $t("resendEveryXTimes", [localMonitor.resendInterval]) }})
                </span>
                <span v-else>({{ $t("resendDisabled") }})</span>
            </label>
            <input
                id="resend-interval"
                v-model="localMonitor.resendInterval"
                type="number"
                class="form-control"
                required
                min="0"
                step="1"
            />
        </div>
    </div>
</template>

<script>
/**
 * MonitorNetworkForm.vue
 * ───────────────────────────────────────────────────────────
 * 止血式重构 P1 — 纯 UI 组件
 *
 * 职责：渲染 Interval / Retries / Timeout / Resend 四类字段。
 *
 * 规则遵守情况：
 *   ✅ 纯 UI + v-model
 *   ✅ 禁止接触 Socket / REST / $root
 *   ✅ 不持有业务逻辑（clamping 仅用于显示，实际 clamp 由父组件在 watcher 中执行）
 *   ✅ 通过 @interval-focus / @interval-blur 事件通知父组件处理确认逻辑
 *
 * 父组件（EditMonitor.vue）负责：
 *   - 监听 @interval-focus → lowIntervalConfirmation.editedValue = true
 *   - 监听 @interval-blur  → finishUpdateInterval()
 *   - 保留 monitor.interval / timeout 的 watcher 和 clampTimeout() 方法
 */

/** 仅这些类型需要显示 Timeout 字段 */
const TIMEOUT_TYPES = new Set([
    "http", "json-query", "keyword", "ping",
    "rabbitmq", "snmp", "websocket-upgrade",
]);

export default {
    name: "MonitorNetworkForm",

    props: {
        /** 完整的 monitor 对象（通过 v-model 传入） */
        modelValue: {
            type: Object,
            required: true,
        },
        /** MIN_INTERVAL_SECOND，来自父组件 data */
        minInterval: {
            type: Number,
            required: true,
        },
        /** MAX_INTERVAL_SECOND，来自父组件 data */
        maxInterval: {
            type: Number,
            required: true,
        },
    },

    emits: [
        "update:modelValue",
        /** interval / retryInterval 输入框 focus 时触发 — 父组件设置 lowIntervalConfirmation.editedValue */
        "interval-focus",
        /** 主 interval 输入框 blur 时触发 — 父组件调用 finishUpdateInterval() */
        "interval-blur",
    ],

    computed: {
        localMonitor: {
            get() {
                return this.modelValue;
            },
            set(value) {
                this.$emit("update:modelValue", value);
            },
        },

        showTimeout() {
            return TIMEOUT_TYPES.has(this.localMonitor.type);
        },

        timeoutStep() {
            return this.localMonitor.type === "ping" ? 1 : 0.1;
        },

        timeoutMin() {
            return this.localMonitor.type === "ping" ? 1 : 0;
        },

        timeoutMax() {
            return this.localMonitor.type === "ping" ? 60 : undefined;
        },

        /**
         * 纯展示用：label 里显示"限制在多少秒内"。
         * 实际的 clamping 副作用由父组件 watcher 执行。
         * 算法与 EditMonitor.clampTimeout() 一致。
         */
        clampedTimeout() {
            const maxTimeout = ~~(this.localMonitor.interval * 8) / 10;
            const clamped = Math.max(0, Math.min(this.localMonitor.timeout || 0, maxTimeout));
            return Number.isFinite(clamped) ? clamped : maxTimeout;
        },
    },
};
</script>
