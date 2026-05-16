<template>
    <div class="row g-3 xnet-topology-form">
        <!-- 上游数据节点 -->
        <div class="col-md-6 mt-3">
            <label class="form-label w-100 text-center">{{ $t('upstream_data_node') }}</label>
            <select v-model="localMonitor.upstream_data_id" class="form-select">
                <option :value="null">-- {{ $t('no_upstream_node') || '无上游 / 顶级节点' }} --</option>
                <template v-for="(monitors, groupName) in groupedUpstreamMonitors" :key="groupName">
                    <optgroup :label="groupName">
                        <option v-for="m in monitors" :key="m.id" :value="m.id">
                            {{ m.name }}
                        </option>
                    </optgroup>
                </template>
            </select>
        </div>

        <!-- 数据线缆规格 -->
        <div class="col-md-6 mt-3">
            <label class="form-label w-100 text-center">{{ $t('data_cable_spec') }}</label>
            <select v-model="localMonitor.data_cable_type" class="form-select">
                <option :value="null">-- {{ $t('not_configured') || '未配置' }} --</option>
                <option v-for="key in DATA_CABLE_TYPES" :key="key" :value="key">
                    {{ $t(key) }}
                </option>
            </select>
        </div>

        <!-- 外接供电节点 -->
        <div class="col-md-6 mt-3">
            <label class="form-label w-100 text-center">{{ $t('upstream_power_node') }}</label>
            <select v-model="localMonitor.upstream_power_id" class="form-select">
                <option :value="null">-- {{ $t('no_upstream_power') || '独立市电 / 本机供电' }} --</option>
                <template v-for="(monitors, groupName) in groupedUpstreamMonitors" :key="groupName">
                    <optgroup :label="groupName">
                        <option v-for="m in monitors" :key="m.id" :value="m.id">
                            {{ m.name }}
                        </option>
                    </optgroup>
                </template>
            </select>
        </div>

        <!-- 电源线缆规格 -->
        <div class="col-md-6 mt-3">
            <label class="form-label w-100 text-center">{{ $t('power_cable_spec') }}</label>
            <select v-model="localMonitor.power_cable_type" class="form-select">
                <option :value="null">-- {{ $t('not_configured') || '未配置' }} --</option>
                <option v-for="key in POWER_CABLE_TYPES" :key="key" :value="key">
                    {{ $t(key) }}
                </option>
            </select>
        </div>
    </div>
</template>

<script>
import { DATA_CABLE_TYPES, POWER_CABLE_TYPES } from "../constants/cableTypes.js";

export default {
    name: "TopologyRelationForm",
    props: {
        modelValue: {
            type: Object,
            required: true,
        },
        monitorList: {
            type: Object,
            required: true,
            default: () => ({}),
        },
    },
    emits: ["update:modelValue"],
    data() {
        return {
            DATA_CABLE_TYPES,
            POWER_CABLE_TYPES,
        };
    },
    computed: {
        localMonitor: {
            get() {
                return this.modelValue;
            },
            set(value) {
                this.$emit("update:modelValue", value);
            },
        },
        groupedUpstreamMonitors() {
            const groups = {};
            const UNGROUPED = this.$t('Ungrouped') || "未分组 (Ungrouped)";

            Object.values(this.monitorList).forEach(m => {
                // 不把当前正在编辑的设备作为自身的上游选项
                if (m.id === this.localMonitor.id) return;
                
                // 排除组类型节点本身，它们只是逻辑容器，不能作为物理上游节点
                if (m.type === 'group') return;

                let groupName = UNGROUPED;

                // 如果该设备有 parent 属性，则说明它属于某个分组
                if (m.parent) {
                    const parentMonitor = this.monitorList[m.parent];
                    if (parentMonitor) {
                        groupName = parentMonitor.name;
                    }
                } 

                if (!groups[groupName]) {
                    groups[groupName] = [];
                }
                groups[groupName].push(m);
            });

            // 排序逻辑：将"未分组"排在最后，其他组按字母顺序排序
            const sortedGroups = {};
            const keys = Object.keys(groups).sort((a, b) => {
                if (a === UNGROUPED) return 1;
                if (b === UNGROUPED) return -1;
                return a.localeCompare(b);
            });

            for (const key of keys) {
                // 对组内的设备也按照名称排序
                sortedGroups[key] = groups[key].sort((a, b) => a.name.localeCompare(b.name));
            }

            return sortedGroups;
        },
    },
};
</script>
