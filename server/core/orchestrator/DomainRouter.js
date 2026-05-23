/**
 * DomainRouter.js
 * ============================================================
 * X-NET EMS — 领域路由总线
 *
 * 职责：
 *   - 消除 Orchestrator 之间的横向直接依赖，所有跨领域编排调用必须通过 DomainRouter 进行。
 *   - 作为 LifecycleOrchestrator Facade 之下的内部派发器。
 */

class DomainRouter {
    /**
     * 派发跨领域编排操作
     *
     * @param {string} domain - 目标领域 (e.g. 'monitor')
     * @param {string} action - 操作 (e.g. 'delete')
     * @param {object} params - 业务参数
     * @param {object} options - 控制参数 (如 traceId, deleteChildren)
     * @returns {Promise<any>}
     */
    static async dispatch(domain, action, params, options = {}) {
        if (domain === "monitor" && action === "delete") {
            const MonitorOrchestrator = require("./MonitorOrchestrator");
            return MonitorOrchestrator.deleteMonitorOrchestrated(params.monitorId, params.userId, options);
        }

        throw new Error(`[DomainRouter] No route defined for domain='${domain}' action='${action}'`);
    }
}

module.exports = DomainRouter;
