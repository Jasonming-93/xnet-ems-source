/**
 * StatusPageService.js
 * ============================================================
 * X-NET EMS — StatusPage 领域服务
 *
 * 职责：
 *   - 管理自动生成的 StatusPage（与 Group Monitor 生命周期绑定）
 *   - 管理自动生成的 Tag（与 Group Monitor 生命周期绑定）
 *   - 负责 Group Monitor 重命名时同步 Tag + StatusPage 名称
 *
 * 从 monitor-socket-handler.js 迁移而来（PHASE 3 TASK 1）。
 *
 * 依赖关系（符合领域隔离规则）：
 *   StatusPageService (Domain Service) → redbean-node (DB) + DomainLogger
 *   不得 require Orchestrator / Socket Handler / ACL。
 */

const { R } = require("redbean-node");
const { log } = require("../../src/util");

// ─── 自动生成资源的指纹常量 ──────────────────────────────────────────
// 用于 safe-delete：只删除含此标记的 StatusPage 和此颜色的 Tag。
const AUTO_GEN_MARKER    = "__xnet_auto_generated__";
const AUTO_GEN_TAG_COLOR = "#2563EB";

// ── 公共工具：将名称转换为合法 slug ────────────────────────────────
function toSlug(name) {
    return (name || "")
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "");
}

class StatusPageService {

    // ─────────────────────────────────────────────────────────
    // GROUP MONITOR → STATUS PAGE + TAG  自动创建
    // ─────────────────────────────────────────────────────────

    /**
     * 确保 Group Monitor 拥有对应的自动 StatusPage 和 Tag。
     * 若已存在则跳过（幂等）。
     *
     * BEFORE (monitor-socket-handler.js inline):
     *   async function ensureGroupStatusPageAndTag(bean) { ... 3 表写入 ... }
     *
     * AFTER (StatusPageService):
     *   await StatusPageService.ensureGroupStatusPageAndTag(bean)
     *
     * @param {object} bean - RedBean monitor 对象
     * @returns {Promise<string|null>} 新创建的 StatusPage slug，或 null（已存在/非 Group）
     */
    static async ensureGroupStatusPageAndTag(bean) {
        if (bean.type !== "group" || !bean.name) return null;

        const slug = toSlug(bean.name);
        if (!slug) return null;

        let autoCreatedStatusPageSlug = null;

        // ── 1. 自动创建 StatusPage ──────────────────────────────────
        try {
            const existing = await R.findOne("status_page", "slug = ?", [slug]);
            if (!existing) {
                let statusPage = R.dispense("status_page");
                statusPage.slug = slug;
                statusPage.title = bean.name;
                statusPage.description = AUTO_GEN_MARKER;
                statusPage.theme = "auto";
                statusPage.icon = "";
                statusPage.autoRefreshInterval = 300;
                await R.store(statusPage);

                let groupBean = R.dispense("group");
                groupBean.status_page_id = statusPage.id;
                groupBean.name = bean.name;
                groupBean.public = true;
                groupBean.weight = 1;
                await R.store(groupBean);

                let relationBean = R.dispense("monitor_group");
                relationBean.weight = 1;
                relationBean.group_id = groupBean.id;
                relationBean.monitor_id = bean.id;
                await R.store(relationBean);

                autoCreatedStatusPageSlug = slug;
                log.info("StatusPageService", `Auto-created StatusPage '${slug}' for Group Monitor '${bean.name}'`);
            }
        } catch (e) {
            log.error("StatusPageService", `ensureGroupStatusPageAndTag: StatusPage creation failed for '${bean.name}': ${e.message}`);
        }

        // ── 2. 自动创建 Tag ─────────────────────────────────────────
        try {
            const existingTag = await R.findOne("tag", "name = ?", [bean.name]);
            if (!existingTag) {
                let tagBean = R.dispense("tag");
                tagBean.name = bean.name;
                tagBean.color = AUTO_GEN_TAG_COLOR;
                await R.store(tagBean);
                log.info("StatusPageService", `Auto-created Tag '${bean.name}' for Group Monitor`);
            }
        } catch (e) {
            log.error("StatusPageService", `ensureGroupStatusPageAndTag: Tag creation failed for '${bean.name}': ${e.message}`);
        }

        return autoCreatedStatusPageSlug;
    }

    // ─────────────────────────────────────────────────────────
    // GROUP MONITOR 重命名 → 同步 STATUS PAGE + TAG
    // ─────────────────────────────────────────────────────────

    /**
     * 当 Group Monitor 被重命名时，同步其对应的 StatusPage 和 Tag。
     * 只操作自动生成的资源（指纹校验），不影响手动创建的页面/标签。
     *
     * BEFORE (monitor-socket-handler.js inline):
     *   async function renameGroupStatusPageAndTag(oldName, newName) { ... }
     *
     * AFTER:
     *   await StatusPageService.renameGroupStatusPageAndTag(oldName, newName)
     *
     * @param {string} oldName
     * @param {string} newName
     */
    static async renameGroupStatusPageAndTag(oldName, newName) {
        if (!oldName || !newName || oldName === newName) return;

        // ── 1. 重命名 Tag（仅限自动生成颜色的 Tag）──────────────────
        try {
            const tag = await R.findOne("tag", "name = ? AND color = ?", [oldName, AUTO_GEN_TAG_COLOR]);
            if (tag) {
                const conflict = await R.findOne("tag", "name = ?", [newName]);
                if (!conflict) {
                    await R.exec("UPDATE tag SET name = ? WHERE id = ?", [newName, tag.id]);
                    log.info("StatusPageService", `Renamed Tag '${oldName}' → '${newName}'`);
                }
            }
        } catch (e) {
            log.error("StatusPageService", `renameGroupStatusPageAndTag: Tag rename failed: ${e.message}`);
        }

        // ── 2. 重命名 StatusPage（仅限自动生成标记的页面）─────────────
        try {
            const oldSlug = toSlug(oldName);
            const newSlug = toSlug(newName);
            if (!oldSlug || !newSlug) return;

            const statusPage = await R.findOne("status_page", "slug = ? AND description = ?", [oldSlug, AUTO_GEN_MARKER]);
            if (statusPage) {
                const conflict = await R.findOne("status_page", "slug = ?", [newSlug]);
                if (!conflict) {
                    statusPage.slug  = newSlug;
                    statusPage.title = newName;
                    await R.store(statusPage);
                    await R.exec("UPDATE `group` SET name = ? WHERE status_page_id = ?", [newName, statusPage.id]);
                    log.info("StatusPageService", `Renamed StatusPage '${oldSlug}' → '${newSlug}'`);
                }
            }
        } catch (e) {
            log.error("StatusPageService", `renameGroupStatusPageAndTag: StatusPage rename failed: ${e.message}`);
        }
    }

    // ─────────────────────────────────────────────────────────
    // GROUP MONITOR 删除 → 回收 STATUS PAGE + TAG
    // ─────────────────────────────────────────────────────────

    /**
     * 删除 Group Monitor 对应的自动 StatusPage 和 Tag。
     * 严格指纹匹配（slug + AUTO_GEN_MARKER），不误删手动创建资源。
     *
     * BEFORE: 逻辑分散在 socket-handler + Orchestrator 两处私有函数
     *
     * AFTER:
     *   await StatusPageService.deleteGroupStatusPageAndTag(groupName)
     *
     * @param {string} groupName
     * @returns {Promise<boolean>} true 如果至少一个 StatusPage 被删除
     */
    static async deleteGroupStatusPageAndTag(groupName) {
        if (!groupName) return false;
        const slug = toSlug(groupName);
        let deleted = false;

        // ── 1. 删除 Tag ─────────────────────────────────────────────
        try {
            const tagRows = await R.getAll("SELECT id FROM tag WHERE name = ?", [groupName]);
            for (const tagRow of tagRows) {
                await R.exec("DELETE FROM monitor_tag WHERE tag_id = ?", [tagRow.id]);
                await R.exec("DELETE FROM tag WHERE id = ?", [tagRow.id]);
                log.info("StatusPageService", `Auto-deleted Tag '${groupName}' id=${tagRow.id}`);
            }
        } catch (e) {
            log.error("StatusPageService", `deleteGroupStatusPageAndTag: Tag deletion failed for '${groupName}': ${e.message}`);
        }

        // ── 2. 删除 StatusPage（严格指纹匹配）────────────────────────
        if (slug) {
            try {
                const spRows = await R.getAll(
                    "SELECT id, slug, title FROM status_page WHERE slug = ? AND description = ?",
                    [slug, AUTO_GEN_MARKER]
                );
                log.info("StatusPageService", `deleteGroupStatusPageAndTag: slug='${slug}', found ${spRows.length} status page(s)`);

                for (const sp of spRows) {
                    await R.exec(
                        "DELETE FROM monitor_group WHERE group_id IN (SELECT id FROM `group` WHERE status_page_id = ?)",
                        [sp.id]
                    );
                    await R.exec("DELETE FROM incident WHERE status_page_id = ?", [sp.id]);
                    await R.exec("DELETE FROM `group` WHERE status_page_id = ?", [sp.id]);
                    await R.exec("DELETE FROM status_page WHERE id = ?", [sp.id]);
                    log.info("StatusPageService", `Auto-deleted StatusPage slug='${sp.slug}' id=${sp.id}`);
                    deleted = true;
                }
            } catch (e) {
                log.error("StatusPageService", `deleteGroupStatusPageAndTag: StatusPage deletion failed for slug='${slug}': ${e.message}`);
            }
        }

        return deleted;
    }
}

module.exports = StatusPageService;
