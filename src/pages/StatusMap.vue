<template>
    <div>
        <div v-if="!editMode" class="mb-5">
            <div class="bg-white overflow-hidden" style="min-height: 500px; border: 1px solid #dee2e6; border-radius: 10px; box-shadow: 0 .125rem .25rem rgba(0,0,0,.075);">
                <GeoMap :monitors="allMonitors" />
            </div>
        </div>
        <div v-else class="text-center mb-5">
            <div class="alert alert-info">
                {{ $t("Map editing is not supported. Please switch to Dashboard to edit layout.") }}
            </div>
        </div>
    </div>
</template>

<script>
import GeoMap from "../components/GeoMap.vue";

export default {
    components: {
        GeoMap
    },
    props: {
        editMode: Boolean,
        allMonitors: Array
    }
};
</script>
