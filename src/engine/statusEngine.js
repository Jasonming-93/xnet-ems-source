/**
 * X-NET EMS — Status Engine (状态逻辑计算引擎)
 * ============================================================
 * 职责：专职负责核心状态数值推演与语义状态计算。
 *
 * 核心逻辑：
 * 1. 接收原始数据中的状态码（例如 Kuma 的 0/1/2/3 等）。
 * 2. 计算并输出纯净的语义状态 (up/down/warning/degraded 等)。
 *
 * 绝对禁令：不得包含任何与视觉 UI 表现相关（如 颜色、level 等级、动画）
 * 的逻辑，确保状态引擎可以在非视觉终端 (如报警推送服务器) 直接安全运行。
 * @module engine/statusEngine
 */

/**
 * 内部核心算子：将原始状态码解析为全局统一的业务语义状态
 * @param {number} code - 经过数字化的原始状态码
 * @returns {string} 语义状态
 */
function resolveSemantic(code) {
    if (code === 1)  return "up";
    if (code === 0)  return "down";
    if (code === 2)  return "maintenance";
    if (code === 3)  return "pending";
    if (code === -1) return "paused";
    return "warning";
}

/**
 * 【全局入口】获取标准节点的确定性状态
 * @param {object|number|string} nodeOrStatus - 标准设备模型对象，或者单纯的原始状态码
 * @returns {object} 包含 raw（原始）和 semantic（语义）的对象
 */
export function getStatus(nodeOrStatus) {
    // 兼容对象透传与单值透传
    const rawStatus = (nodeOrStatus && typeof nodeOrStatus === 'object') 
        ? nodeOrStatus.status 
        : nodeOrStatus;

    const code = Number(rawStatus);
    const semantic = resolveSemantic(code);

    return {
        raw: rawStatus,
        semantic: semantic
    };
}
