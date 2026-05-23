<template>
    <div class="ems-virtual-list" ref="containerRef">
        <!-- Render a shell for each item. We use a fixed height if provided, or rely on min-height. -->
        <div
            v-for="(item, index) in items"
            :key="item[keyField]"
            class="ems-virtual-item"
            :data-index="index"
            :style="{ minHeight: itemHeight + 'px' }"
        >
            <slot v-if="visibleIndices.has(index)" :item="item" :index="index"></slot>
        </div>
    </div>
</template>

<script>
import { ref, onMounted, onBeforeUnmount, watch, nextTick } from "vue";

/**
 * EMSVirtualList
 * 
 * A lightweight virtualization component using IntersectionObserver.
 * Instead of complex scroll calculations, it renders empty shells for all items,
 * and only mounts the expensive Vue components (via slot) when they enter the viewport.
 */
export default {
    name: "EMSVirtualList",
    props: {
        items: {
            type: Array,
            required: true,
        },
        keyField: {
            type: String,
            default: "id",
        },
        itemHeight: {
            type: Number,
            default: 60, // Estimated item height to prevent layout shift before render
        },
        rootMargin: {
            type: String,
            default: "400px 0px 400px 0px", // Pre-render items 400px outside viewport
        },
    },
    setup(props) {
        const containerRef = ref(null);
        const visibleIndices = ref(new Set());
        let observer = null;
        let updateQueue = new Set();
        let rafId = null;

        // Process intersection changes efficiently via requestAnimationFrame
        const processUpdates = () => {
            if (updateQueue.size === 0) {
                rafId = null;
                return;
            }

            const newSet = new Set(visibleIndices.value);
            let changed = false;

            for (const { index, isIntersecting } of updateQueue) {
                if (isIntersecting) {
                    if (!newSet.has(index)) {
                        newSet.add(index);
                        changed = true;
                    }
                } else {
                    if (newSet.has(index)) {
                        newSet.delete(index);
                        changed = true;
                    }
                }
            }

            if (changed) {
                visibleIndices.value = newSet;
            }

            updateQueue.clear();
            rafId = null;
        };

        const handleIntersection = (entries) => {
            for (const entry of entries) {
                const index = parseInt(entry.target.dataset.index, 10);
                if (!isNaN(index)) {
                    updateQueue.add({ index, isIntersecting: entry.isIntersecting });
                }
            }
            if (!rafId) {
                rafId = requestAnimationFrame(processUpdates);
            }
        };

        const initObserver = () => {
            if (observer) {
                observer.disconnect();
            }

            observer = new IntersectionObserver(handleIntersection, {
                root: null, // viewport
                rootMargin: props.rootMargin,
                threshold: 0,
            });

            observeChildren();
        };

        const observeChildren = () => {
            if (!containerRef.value) return;
            const children = containerRef.value.children;
            for (let i = 0; i < children.length; i++) {
                observer.observe(children[i]);
            }
        };

        onMounted(() => {
            initObserver();
        });

        // Re-observe if items change substantially
        watch(() => props.items.length, async () => {
            await nextTick();
            if (observer) {
                observer.disconnect();
                observeChildren();
            }
        });

        onBeforeUnmount(() => {
            if (observer) {
                observer.disconnect();
                observer = null;
            }
            if (rafId) {
                cancelAnimationFrame(rafId);
            }
        });

        return {
            containerRef,
            visibleIndices,
        };
    },
};
</script>

<style scoped>
.ems-virtual-list {
    position: relative;
    width: 100%;
}
.ems-virtual-item {
    width: 100%;
    /* Keep shell stable */
    contain: strict; /* High performance optimization for DOM */
    contain: content;
}
</style>
