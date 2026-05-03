<template>
    <div>
        <div v-if="editMode" class="mb-4">
            <div>
                <button class="btn btn-primary btn-add-group me-2" data-testid="add-group-button" @click="$emit('add-group')">
                    <font-awesome-icon icon="plus" />
                    {{ $t("Add Group") }}
                </button>
            </div>

            <div class="mt-3">
                <div v-if="sortedMonitorList.length > 0 && loadedData">
                    <label>{{ $t("Add a monitor") }}:</label>
                    <VueMultiselect
                        :modelValue="selectedMonitor"
                        :options="sortedMonitorList"
                        :multiple="false"
                        :searchable="true"
                        :placeholder="$t('Add a monitor')"
                        label="name"
                        trackBy="name"
                        class="mt-3"
                        data-testid="monitor-select"
                        @update:modelValue="$emit('update:selected-monitor', $event)"
                    >
                        <template #option="{ option }">
                            <div class="d-inline-flex">
                                <span>
                                    {{ option.pathName }}
                                    <Tag v-for="tag in option.tags" :key="tag" :item="tag" :size="'sm'" />
                                </span>
                            </div>
                        </template>
                    </VueMultiselect>
                </div>
                <div v-else class="text-center">
                    {{ $t("No monitors available.") }}
                    <router-link to="/add">{{ $t("Add one") }}</router-link>
                </div>
            </div>
        </div>

        <div class="mb-4">
            <div v-if="$root.publicGroupList.length === 0 && loadedData" class="text-center">
                👀 {{ $t("statusPageNothing") }}
            </div>
            <PublicGroupList
                :edit-mode="enableEditMode"
                :show-tags="config.showTags"
                :show-certificate-expiry="config.showCertificateExpiry"
                :show-only-last-heartbeat="config.showOnlyLastHeartbeat"
            />
        </div>
    </div>
</template>

<script>
import PublicGroupList from "../components/PublicGroupList.vue";
import VueMultiselect from "vue-multiselect";
import Tag from "../components/Tag.vue";

export default {
    components: {
        PublicGroupList,
        VueMultiselect,
        Tag
    },
    props: {
        editMode: Boolean,
        enableEditMode: Boolean,
        config: Object,
        sortedMonitorList: Array,
        loadedData: Boolean,
        selectedMonitor: Object,
        allMonitors: Array
    },
    emits: ["add-group", "update:selected-monitor"]
};
</script>
