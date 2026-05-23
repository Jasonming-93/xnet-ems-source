/**
 * DomainLogger.js
 * ============================================================
 * X-NET EMS — 领域统一日志系统 (Domain Unified Logger)
 *
 * 职责：
 *   - 为各领域提供统一格式的日志输出
 *   - 支持 Domain / Action / Entity / TraceId / Sequence 五要素
 *   - 收口所有监控、资产、拓扑、实时通道的结构化审计日志
 *
 * 日志格式:
 *   [Domain][Action] Entity=xxx TraceId=xxx Seq=xxx | message
 */

const { log } = require("../../src/util");

/**
 * 领域名称枚举
 */
const DOMAIN = {
    MONITOR:    "Monitor",
    INVENTORY:  "Inventory",
    TOPOLOGY:   "Topology",
    GIS:        "GIS",
    REALTIME:   "Realtime",
    STATUS_PAGE:"StatusPage",
    ORCHESTRATOR: "Orchestrator",
    EVENT_BUS:  "EventBus",
};

/**
 * 操作名称枚举
 */
const ACTION = {
    CREATE:     "Create",
    UPDATE:     "Update",
    DELETE:     "Delete",
    BIND:       "Bind",
    UNBIND:     "Unbind",
    RENAME:     "Rename",
    RECONCILE:  "Reconcile",
    BROADCAST:  "Broadcast",
    SEVER:      "Sever",   // 拓扑断开
    GC:         "GC",
};

class DomainLogger {
    /**
     * 输出结构化领域日志 (INFO 级别)
     *
     * @param {string} domain    - 领域名称, 来自 DOMAIN 枚举
     * @param {string} action    - 操作名称, 来自 ACTION 枚举
     * @param {string|number} entity - 实体标识（如 monitorId, assetId）
     * @param {string} message   - 可读消息
     * @param {object} [ctx]     - 上下文 { traceId, seq }
     */
    static info(domain, action, entity, message, ctx = {}) {
        const prefix = DomainLogger._prefix(domain, action, entity, ctx);
        log.info(domain, `${prefix} ${message}`);
    }

    /**
     * 输出结构化领域日志 (WARN 级别)
     */
    static warn(domain, action, entity, message, ctx = {}) {
        const prefix = DomainLogger._prefix(domain, action, entity, ctx);
        log.warn(domain, `${prefix} ${message}`);
    }

    /**
     * 输出结构化领域日志 (ERROR 级别)
     */
    static error(domain, action, entity, message, ctx = {}) {
        const prefix = DomainLogger._prefix(domain, action, entity, ctx);
        log.error(domain, `${prefix} ${message}`);
    }

    /**
     * 输出结构化领域日志 (DEBUG 级别)
     */
    static debug(domain, action, entity, message, ctx = {}) {
        const prefix = DomainLogger._prefix(domain, action, entity, ctx);
        log.debug(domain, `${prefix} ${message}`);
    }

    /**
     * 构建统一日志前缀
     * 格式: [Domain][Action] Entity=xxx TraceId=xxx Seq=xxx
     * @private
     */
    static _prefix(domain, action, entity, ctx) {
        const traceId = ctx?.traceId || ctx?._traceId || "-";
        const seq     = ctx?.seq     || ctx?._seq     || "-";
        return `[${domain}][${action}] Entity=${entity} TraceId=${traceId} Seq=${seq} |`;
    }
}

module.exports = { DomainLogger, DOMAIN, ACTION };
