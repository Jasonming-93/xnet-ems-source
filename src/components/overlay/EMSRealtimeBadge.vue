<template>
    <div 
        class="ems-realtime-badge"
        :class="{ 'ems-animate-pulse': isPulsing, [`status-${status}`]: true }"
    >
        <span class="badge-dot"></span>
        <span class="badge-label" v-if="showLabel">{{ label }}</span>
    </div>
</template>

<script>
/**
 * EMSRealtimeBadge
 * 
 * A lightweight badge that pulses cleanly using opacity.
 * Does not force layout recalculations (box-shadow or transform on heavy elements).
 * Can be injected into existing Uptime Kuma components natively.
 */
export default {
    name: "EMSRealtimeBadge",
    props: {
        status: {
            type: Number,
            required: true,
            // 0: DOWN, 1: UP, 2: PENDING, 3: MAINTENANCE
        },
        isPulsing: {
            type: Boolean,
            default: true,
        },
        showLabel: {
            type: Boolean,
            default: false,
        },
        label: {
            type: String,
            default: "",
        }
    }
};
</script>

<style scoped>
/* 
 * The badge layout uses Flexbox, but animations are strictly 
 * limited to opacity to avoid layout thrashing. 
 */
.ems-realtime-badge {
    display: inline-flex;
    align-items: center;
    gap: var(--ems-spacing-1, 0.25rem);
    padding: var(--ems-spacing-1, 0.25rem) var(--ems-spacing-2, 0.5rem);
    border-radius: var(--ems-border-radius-sm, 4px);
    will-change: opacity;
}

.badge-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background-color: currentColor;
}

.badge-label {
    font-size: var(--ems-font-size-xs, 0.75rem);
    font-weight: 600;
}

/* Status Colors Mapping */
.status-0 {
    color: var(--ems-color-down, #dc3545);
}
.status-1 {
    color: var(--ems-color-healthy, #5cdd8b);
}
.status-2 {
    color: var(--ems-color-pending, #8b8e92);
}
.status-3 {
    color: var(--ems-color-maintenance, #1747f5);
}
</style>
