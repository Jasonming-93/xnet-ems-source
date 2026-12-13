/**
 * X-NET EMS — Cable Type Constants (线缆类型常量)
 * ============================================================
 * 统一线缆类型枚举值。
 *
 * 规则：
 * - 数据库 / Socket 中存储的是 KEY（英文枚举，如 "optics_2_core"）
 * - 界面展示时调用 $t(key) 进行翻译，不在数据库中存储中文
 *
 * 新增线缆类型时只需在此处添加，PhysicalAssetForm 和 MapPopup 均会自动同步。
 */

/** 默认线缆类型（4芯网线 / 4芯电源线） */
export const DEFAULT_DATA_CABLE_TYPE = "hybrid_4p_4e";
export const DEFAULT_POWER_CABLE_TYPE = "power_4_core";

/** 数据链路线缆类型列表（i18n key 数组） */
export const DATA_CABLE_TYPES = [
    "hybrid_4p_4e",      // 4芯网线
    "eth_8_core",        // 8芯网线
    "optics_2_core",
    "optics_4_core",
    "wireless",          // 无线传输 (点对点网桥)
    "wireless_multi",    // 无线传输 (点对多网桥)
];

/** 供电链路线缆类型列表（i18n key 数组） */
export const POWER_CABLE_TYPES = [
    "power_2_core",
    "power_4_core",
];
