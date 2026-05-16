/**
 * SystemConfigManager.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — Phase 6: 全局配置统一管理层
 *
 * 职责：
 * 1. 统一接管所有硬编码阈值
 * 2. 基于 DeploymentProfile 应用预设
 * 3. 允许运行时安全覆写 (Runtime Override)
 */

import { DeploymentProfiles } from "./DeploymentProfile.js";
import { FeatureFlags } from "./FeatureFlags.js";

function createSystemConfigManager() {
    let _activeProfile = "production-heavy"; // 默认按最大规模准备
    let _config = JSON.parse(JSON.stringify(DeploymentProfiles[_activeProfile]));

    return {
        init(profileName) {
            if (DeploymentProfiles[profileName]) {
                _activeProfile = profileName;
                _config = JSON.parse(JSON.stringify(DeploymentProfiles[profileName]));
                
                // 将部分标识同步到 FeatureFlags
                if (_config.featureFlags) {
                    Object.assign(FeatureFlags, _config.featureFlags);
                }
                console.info(`[SystemConfig] 初始化完成，挂载配置模板: ${profileName}`);
            } else {
                console.warn(`[SystemConfig] 未知配置模板: ${profileName}，降级到 ${_activeProfile}`);
            }
        },

        get(path) {
            const keys = path.split(".");
            let val = _config;
            for (let k of keys) {
                if (val === undefined || val === null) return undefined;
                val = val[k];
            }
            return val;
        },

        override(path, value) {
            console.warn(`[SystemConfig] ⚠️ 运行时配置被强制修改: ${path} = ${value}`);
            const keys = path.split(".");
            let obj = _config;
            for (let i = 0; i < keys.length - 1; i++) {
                if (!obj[keys[i]]) obj[keys[i]] = {};
                obj = obj[keys[i]];
            }
            obj[keys[keys.length - 1]] = value;
        },

        get profile() {
            return _activeProfile;
        },

        get fullConfig() {
            return { ..._config };
        }
    };
}

export const SystemConfigManager = createSystemConfigManager();
