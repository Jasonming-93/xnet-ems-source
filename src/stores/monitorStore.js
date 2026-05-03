/**
 * X-NET EMS — Monitor Store (Pinia)
 * ============================================================
 * 职责：
 * 1. 集中持有 monitorList / heartbeatList / uptimeList 等全局响应式状态
 * 2. 对外提供 setter action（socket.js 调用），与 Vue 组件彻底解耦
 * 3. 通过 Object.freeze() 对大对象进行"响应式脱水"，阻止 Vue 深度追踪
 * 每一个字段，显著降低大型网络下的内存和 CPU 开销
 * 4. 提供 allMonitors computed，集成 deviceAdapter 转换逻辑
 * @module stores/monitorStore
 */

import { defineStore } from "pinia";
import { markRaw } from "vue";
import { buildStandardDeviceList } from "../adapters/deviceAdapter.js";

export const useMonitorStore = defineStore("monitor", {
    state: () => ({
        /**
         * 原始 monitorList，key=monitorId，value=rawMonitor
         * 使用 Object.freeze 对已稳定的大对象进行脱水
         */
        monitorList: {},

        /**
         * 心跳列表，key=monitorId，value=heartbeatArray
         * 保留响应式以确保心跳流更新能触发视图
         */
        heartbeatList: {},

        /** 可用率列表，key=monitorId, value=number */
        uptimeList: {},

        /** 平均延迟列表 */
        avgPingList: {},

        /** TLS 证书信息 */
        tlsInfoList: {},

        /** 域名信息 */
        domainInfoList: {},
    }),

    getters: {
        /**
         * 标准化的设备模型列表，供 GeoMap 等 UI 直接消费
         * 通过 Pinia getter 缓存，避免在每个组件中重复调用 buildStandardDeviceList
         * @param {object} state - Pinia state
         * @returns {Array} 标准设备数组
         */
        allMonitors(state) {
            return buildStandardDeviceList(
                state.monitorList,
                state.heartbeatList,
                state.uptimeList,
                state.avgPingList
            );
        },
    },

    actions: {
        /**
         * 全量替换 monitorList（来自 socket "monitorList" 事件）
         * 对每个 monitor 对象执行 Object.freeze，禁止 Vue 深层代理，节省内存
         * @param {object} data - raw monitorList from socket
         */
        setMonitorList(data) {
            const frozen = {};
            for (const id in data) {
                frozen[id] = Object.freeze({ ...data[id] });
            }
            this.monitorList = frozen;
        },

        /**
         * 增量更新单个或多个 monitor（"updateMonitorIntoList" 事件）
         * @param {object} data - 变更的 monitor map
         */
        updateMonitors(data) {
            for (const id in data) {
                this.monitorList[id] = Object.freeze({ ...data[id] });
            }
        },

        /**
         * 删除指定 monitor（"deleteMonitorFromList" 事件）
         * @param {number|string} monitorId - 要删除的设备 ID
         */
        deleteMonitor(monitorId) {
            if (this.monitorList[monitorId]) {
                delete this.monitorList[monitorId];
            }
        },

        /**
         * 追加一条心跳记录（"heartbeat" 事件）
         * heartbeat 本身是频繁变化的，不做 freeze
         * @param {object} beat - 心跳数据对象
         */
        pushHeartbeat(beat) {
            const id = beat.monitorID;
            if (!this.heartbeatList[id]) {
                this.heartbeatList[id] = [];
            }
            this.heartbeatList[id].push(beat);
            // 控制每路心跳最多保留 150 条，防止内存膨胀
            if (this.heartbeatList[id].length > 150) {
                this.heartbeatList[id].shift();
            }
        },

        /**
         * 批量设置历史心跳（"heartbeatList" 事件）
         * @param {number|string} monitorId - 设备 ID
         * @param {Array} data - 心跳数组
         * @param {boolean} overwrite - 是否覆盖已有数据
         */
        setHeartbeatList(monitorId, data, overwrite = false) {
            if (!this.heartbeatList[monitorId] || overwrite) {
                // 历史数据用 markRaw 包裹整个数组，避免深层追踪
                this.heartbeatList[monitorId] = markRaw(data);
            } else {
                this.heartbeatList[monitorId] = data.concat(this.heartbeatList[monitorId]);
            }
        },

        /**
         * 更新可用率数据
         * @param {object} data - uptimeList map
         */
        setUptimeList(data) {
            this.uptimeList = data;
        },

        /**
         * 更新平均延迟数据
         * @param {object} data - avgPingList map
         */
        setAvgPingList(data) {
            this.avgPingList = data;
        },

        /**
         * 更新 TLS 证书信息
         * @param {object} data - tlsInfoList map
         */
        setTlsInfoList(data) {
            this.tlsInfoList = data;
        },
    },
});
