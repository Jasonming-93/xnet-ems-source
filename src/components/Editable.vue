<template>
    <component
        :is="tag"
        ref="el"
        :contenteditable="contenteditable"
        @input="onInput"
        @keydown="onKeydown"
        @blur="onBlur"
    />
</template>

<script>
/**
 * Editable – a thin contenteditable wrapper with v-model support.
 * Props:
 *   modelValue   – bound text value (v-model)
 *   tag          – root HTML tag, default "div"
 *   contenteditable – whether the element is editable, default false
 *   noNL         – disallow newlines (useful for single-line fields), default false
 */
export default {
    name: "Editable",

    props: {
        modelValue: {
            type: String,
            default: "",
        },
        tag: {
            type: String,
            default: "div",
        },
        contenteditable: {
            type: Boolean,
            default: false,
        },
        noNL: {
            type: Boolean,
            default: false,
        },
    },

    emits: [ "update:modelValue" ],

    watch: {
        modelValue(newVal) {
            // Only update the DOM if it changed externally (avoid cursor jump)
            if (this.$refs.el && this.$refs.el.innerText !== newVal) {
                this.$refs.el.innerText = newVal ?? "";
            }
        },
        contenteditable(val) {
            if (this.$refs.el) {
                this.$refs.el.contentEditable = val ? "true" : "false";
            }
        },
    },

    mounted() {
        if (this.$refs.el) {
            this.$refs.el.innerText = this.modelValue ?? "";
        }
    },

    methods: {
        onInput(e) {
            this.$emit("update:modelValue", e.target.innerText);
        },

        onKeydown(e) {
            if (this.noNL && (e.key === "Enter")) {
                e.preventDefault();
            }
        },

        onBlur(e) {
            this.$emit("update:modelValue", e.target.innerText);
        },
    },
};
</script>
