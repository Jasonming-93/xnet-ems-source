/**
 * generateTraceId.js
 * ============================================================
 * X-NET EMS — 统一 TraceId 生成器（Unified TraceId Generator）
 *
 * 规范：
 *   - 使用 crypto.randomUUID()（Node >= 18 原生）生成强唯一 ID
 *   - 所有模块禁止自行拼接 Date.now().toString(36) 作为 traceId
 *   - 所有 traceId 必须：不可预测、强唯一、可 grep、带模块前缀
 *
 * 示例：
 *   orch-550e8400-e29b-41d4-a716-446655440000
 *   outbox-550e8400-e29b-41d4-a716-446655440000
 *   replay-550e8400-e29b-41d4-a716-446655440000
 *   xnet-550e8400-e29b-41d4-a716-446655440000
 *
 * @module generateTraceId
 * @version B0-1 — Distributed Hardening Preflight
 */

"use strict";

const crypto = require("crypto");

/**
 * 生成全局强唯一 traceId。
 *
 * 优先使用 crypto.randomUUID()（Node >= 14.17.0, 推荐 >= 18）。
 * 若 crypto.randomUUID 不可用（极旧版本兜底），使用
 * crypto.randomBytes(16) 格式化为 UUID v4 字符串。
 *
 * @param {string} [prefix="trx"] - 模块前缀，例如 "orch" | "outbox" | "replay" | "xnet"
 * @returns {string}  格式：`${prefix}-${uuid}`
 */
function generateTraceId(prefix = "trx") {
    let uuid;
    if (typeof crypto.randomUUID === "function") {
        uuid = crypto.randomUUID();
    } else {
        // Fallback for Node < 14.17.0 (极不常见)
        const bytes = crypto.randomBytes(16);
        bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
        bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant RFC4122
        uuid = [
            bytes.slice(0, 4).toString("hex"),
            bytes.slice(4, 6).toString("hex"),
            bytes.slice(6, 8).toString("hex"),
            bytes.slice(8, 10).toString("hex"),
            bytes.slice(10, 16).toString("hex"),
        ].join("-");
    }
    return `${prefix}-${uuid}`;
}

module.exports = { generateTraceId };
