<template>
    <div class="xnet-alert-policy-form">
        <!-- Section heading -->
        <h2 class="mb-2">{{ $t("Notifications") }}</h2>

        <!-- Empty state -->
        <p v-if="notificationList.length === 0">
            {{ $t("Not available, please setup.") }}
        </p>

        <!-- Notification toggle rows -->
        <div
            v-for="notification in notificationList"
            :key="notification.id"
            class="form-check form-switch my-3"
        >
            <input
                :id="'notification' + notification.id"
                v-model="localMonitor.notificationIDList[notification.id]"
                class="form-check-input"
                type="checkbox"
            />
            <label class="form-check-label" :for="'notification' + notification.id">
                {{ notification.name }}
                <a
                    href="#"
                    @click.prevent="$emit('request-edit-notification', notification.id)"
                >
                    {{ $t("Edit") }}
                </a>
            </label>
            <span v-if="notification.isDefault" class="badge bg-primary ms-2">
                {{ $t("Default") }}
            </span>
        </div>

        <!-- Add notification button — emits event upward, does NOT open dialog itself -->
        <button
            class="btn btn-primary me-2"
            type="button"
            @click="$emit('request-add-notification')"
        >
            {{ $t("Setup Notification") }}
        </button>
    </div>
</template>

<script>
/**
 * AlertPolicyForm.vue
 * ───────────────────────────────────────────────────────────
 * 止血式重构 P1 — 纯 UI 组件
 *
 * 规则遵守情况：
 *   ✅ 纯 UI + v-model
 *   ✅ 禁止接触 Socket / REST / $root
 *   ✅ 不打开 Dialog，只向上 emit 事件
 *   ✅ notificationList 来自 prop，不自己读 $root
 *
 * 父组件（EditMonitor.vue）负责：
 *   - 传入 :notification-list="$root.notificationList"
 *   - 监听 @request-edit-notification="id => $refs.notificationDialog.show(id)"
 *   - 监听 @request-add-notification="() => $refs.notificationDialog.show()"
 */
export default {
    name: "AlertPolicyForm",

    props: {
        /** 完整的 monitor 对象（通过 v-model 传入） */
        modelValue: {
            type: Object,
            required: true,
        },
        /** $root.notificationList 由父组件传入，子组件不自己读 $root */
        notificationList: {
            type: Array,
            required: true,
            default: () => [],
        },
    },

    emits: [
        "update:modelValue",
        /** 用户点击某条通知的 "Edit" 链接时触发，携带 notification.id */
        "request-edit-notification",
        /** 用户点击 "Setup Notification" 按钮时触发 */
        "request-add-notification",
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
    },
};
</script>
