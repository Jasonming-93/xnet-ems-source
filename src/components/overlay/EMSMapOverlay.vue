<template>
    <div class="ems-map-overlay" v-if="visible">
        <!-- SVG Canvas for drawing topology edges smoothly -->
        <svg class="ems-topology-canvas" ref="svgCanvas">
            <!-- Edges will be drawn here -->
        </svg>

        <!-- HTML Layer for floating elements like heatmaps or dynamic pulses -->
        <div class="ems-html-layer">
            <slot></slot>
        </div>
    </div>
</template>

<script>
import { ref, onMounted, onBeforeUnmount } from "vue";
import { RealtimeStateAdapter, XNET_EVENTS } from "../../realtime-state/RealtimeStateAdapter";

/**
 * EMSMapOverlay
 * 
 * Non-intrusive UI overlay component. 
 * Mounted on top of existing Kuma elements (like Leaflet Maps) to provide
 * EMS-specific visualizations (like realtime topology edges, heatmaps) 
 * without modifying the core components.
 */
export default {
    name: "EMSMapOverlay",
    props: {
        visible: {
            type: Boolean,
            default: true,
        }
    },
    setup() {
        const svgCanvas = ref(null);
        
        // Listen to realtime adapter events directly, bypassing Vue Reactivity
        // to ensure zero layout shift.
        const onPathDelta = (e) => {
            const { monitorId, cablePath } = e.detail;
            if (!svgCanvas.value) return;
            
            // Logic to visually patch the topology edge in the SVG DOM natively.
            // This guarantees high performance since it doesn't trigger Vue renders.
            // (Implementation stubbed for Phase 10)
        };

        onMounted(() => {
            window.addEventListener("xnet:path-delta", onPathDelta);
        });

        onBeforeUnmount(() => {
            window.removeEventListener("xnet:path-delta", onPathDelta);
        });

        return {
            svgCanvas
        };
    }
};
</script>

<style scoped>
.ems-map-overlay {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    pointer-events: none; /* Let clicks pass through to the map below */
    z-index: var(--ems-z-map-overlay, 20);
}

.ems-topology-canvas {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
}

.ems-html-layer {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
}
</style>
