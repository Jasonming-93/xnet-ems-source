/**
 * DeploymentProfile.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — Phase 6: 部署配置基线
 * 提供预设的部署规模配置模板。
 */

export const DeploymentProfiles = {
    "local-dev": {
        wsLimits: { maxQueue: 500, burstThreshold: 50 },
        renderThresholds: { fallbackLimit: 100 },
        logging: { level: "debug", retain: 1 },
        featureFlags: { ENABLE_DEBUG_METRICS: true, ENABLE_INCREMENTAL_MAP_RENDER: true }
    },
    "small-office": {
        wsLimits: { maxQueue: 1000, burstThreshold: 100 },
        renderThresholds: { fallbackLimit: 200 },
        logging: { level: "info", retain: 7 },
        featureFlags: { ENABLE_DEBUG_METRICS: false, ENABLE_INCREMENTAL_MAP_RENDER: true }
    },
    "production-lite": {
        wsLimits: { maxQueue: 5000, burstThreshold: 300 },
        renderThresholds: { fallbackLimit: 500 },
        logging: { level: "warn", retain: 30 },
        featureFlags: { ENABLE_DEBUG_METRICS: false, ENABLE_INCREMENTAL_MAP_RENDER: true }
    },
    "production-heavy": {
        wsLimits: { maxQueue: 10000, burstThreshold: 800 },
        renderThresholds: { fallbackLimit: 1000 },
        logging: { level: "error", retain: 90 },
        featureFlags: { ENABLE_DEBUG_METRICS: false, ENABLE_INCREMENTAL_MAP_RENDER: true }
    }
};
