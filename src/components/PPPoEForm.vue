<template>
    <!-- 已合并至 PhysicalAssetForm.vue 内部同行展示 -->
</template>

<script>
export default {
    name: "PPPoEForm",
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
