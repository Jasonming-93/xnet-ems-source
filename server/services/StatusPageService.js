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
const apicache = require("../modules/apicache");

// ─── 自动生成资源的指纹常量 ──────────────────────────────────────────
// 用于 safe-delete：只删除含此标记的 StatusPage 和此颜色的 Tag。
const AUTO_GEN_MARKER    = "__xnet_auto_generated__";
const AUTO_GEN_TAG_COLOR = "#2563EB";

// ─── X-NET 默认状态页常量（自动按资产区域聚合已部署监控）──────────────
const DEFAULT_STATUS_PAGE_SLUG  = "xnet";
const DEFAULT_STATUS_PAGE_TITLE = "X NET";
const DEFAULT_FALLBACK_REGION   = "Default";
const IPV4_EXACT_REGEX = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const IPV4_EMBEDDED_REGEX = /\b((?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3})\b/;

function extractIpv4(value) {
    if (!value || typeof value !== "string") return "";
    const trimmed = value.trim();
    if (!trimmed) return "";
    if (IPV4_EXACT_REGEX.test(trimmed)) return trimmed;
    const noScheme = trimmed.replace(/^https?:\/\//i, "").replace(/\/.*$/, "").replace(/:\d{1,5}$/, "");
    if (IPV4_EXACT_REGEX.test(noScheme)) return noScheme;
    const match = trimmed.match(IPV4_EMBEDDED_REGEX);
    return match ? match[1] : "";
}

// 防止并发首次访问 / 启动同步产生重复分组
let _defaultSyncInFlight = null;

function parseCustomJsonSafe(raw) {
    if (!raw) return {};
    if (typeof raw === "object") return raw;
    try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
        return {};
    }
}

function normalizeRegionCandidate(val) {
    if (val === null || val === undefined) return "";
    const trimmed = String(val).trim();
    if (!trimmed || trimmed.toLowerCase() === "default") return "";
    return trimmed;
}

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
     * 确保 Group Monitor 拥有对应的区域 Tag（不再为每个区域创建独立 StatusPage；
     * 全系统统一使用默认总状态页 X NET / slug: xnet，各区域作为其内部分组）。
     * 若 Tag 已存在则跳过（幂等）。
     *
     * @param {object} bean - RedBean monitor 对象
     * @returns {Promise<null>} 始终返回 null（不创建独立状态页）
     */
    static async ensureGroupStatusPageAndTag(bean) {
        if (bean.type !== "group" || !bean.name) return null;

        // ── 自动创建区域 Tag（保留区域标签能力，不再按区域创建独立 StatusPage）──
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

        return null;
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

    // ─────────────────────────────────────────────────────────
    // X-NET 默认状态页（标题 X NET / slug xnet）自动维护
    // ─────────────────────────────────────────────────────────

    /**
     * 确保默认状态页（标题 X NET，slug xnet）存在；若不存在则自动创建。
     * 幂等，并发安全。
     *
     * @returns {Promise<{ statusPage: object, created: boolean }>}
     */
    static async ensureDefaultStatusPage() {
        let statusPage = await R.findOne("status_page", " slug = ? ", [DEFAULT_STATUS_PAGE_SLUG]);
        if (statusPage) {
            return { statusPage, created: false };
        }

        try {
            statusPage = R.dispense("status_page");
            statusPage.slug = DEFAULT_STATUS_PAGE_SLUG;
            statusPage.title = DEFAULT_STATUS_PAGE_TITLE;
            statusPage.description = "";
            statusPage.theme = "auto";
            statusPage.icon = "";
            statusPage.published = true;
            statusPage.autoRefreshInterval = 300;
            await R.store(statusPage);
            apicache.clear();
            log.info("StatusPageService", `Auto-created default StatusPage '${DEFAULT_STATUS_PAGE_TITLE}' (slug='${DEFAULT_STATUS_PAGE_SLUG}')`);
            return { statusPage, created: true };
        } catch (e) {
            // 并发场景下 UNIQUE(slug) 冲突时回查
            const existing = await R.findOne("status_page", " slug = ? ", [DEFAULT_STATUS_PAGE_SLUG]);
            if (existing) {
                return { statusPage: existing, created: false };
            }
            throw e;
        }
    }

    /**
     * 解析库存资产对应的区域分组名（优先级：warehouse_location > custom_json.region >
     * custom_json.discovery_region > custom_json.group_id > monitor_assets.district > monitor.parent > Default）。
     *
     * @param {object|null} asset
     * @param {number|null} monitorId
     * @returns {Promise<string>}
     */
    static async resolveAssetRegion(asset, monitorId = null) {
        const cfg = parseCustomJsonSafe(asset?.custom_json ?? asset?.customJson);

        const directCandidates = [
            asset?.warehouse_location ?? asset?.warehouseLocation,
            cfg.region,
            cfg.discovery_region,
        ];
        for (const candidate of directCandidates) {
            const normalized = normalizeRegionCandidate(candidate);
            if (normalized) {
                return normalized;
            }
        }

        if (cfg.group_id) {
            const groupName = await R.getCell(
                "SELECT name FROM monitor WHERE id = ? AND type = 'group'",
                [cfg.group_id]
            );
            const normalized = normalizeRegionCandidate(groupName);
            if (normalized) {
                return normalized;
            }
        }

        if (monitorId) {
            const district = await R.getCell(
                "SELECT district FROM monitor_assets WHERE monitor_id = ?",
                [monitorId]
            );
            const normalizedDistrict = normalizeRegionCandidate(district);
            if (normalizedDistrict) {
                return normalizedDistrict;
            }

            const parentName = await R.getCell(
                "SELECT p.name FROM monitor m JOIN monitor p ON m.parent = p.id WHERE m.id = ? AND p.type = 'group'",
                [monitorId]
            );
            const normalizedParent = normalizeRegionCandidate(parentName);
            if (normalizedParent) {
                return normalizedParent;
            }
        }

        return DEFAULT_FALLBACK_REGION;
    }

    /**
     * 清理指定状态页下的失效 monitor_group 引用与空分组。
     * 仅作用于传入的 statusPageId，不影响其他状态页。
     *
     * @param {number} statusPageId
     * @param {{ deleteAllEmpty?: boolean }} [options]
     * @returns {Promise<{ prunedOrphans: number, deletedGroups: number }>}
     */
    static async cleanupEmptyGroupsOnStatusPage(statusPageId, options = {}) {
        const { deleteAllEmpty = true } = options;
        if (!statusPageId) {
            return { prunedOrphans: 0, deletedGroups: 0 };
        }

        // 1. 清理指向已不存在监控项的残留 monitor_group 行
        const orphanRows = await R.getAll(
            `SELECT mg.id
             FROM monitor_group mg
             JOIN \`group\` g ON mg.group_id = g.id
             LEFT JOIN monitor m ON m.id = mg.monitor_id
             WHERE g.status_page_id = ? AND m.id IS NULL`,
            [statusPageId]
        );
        for (const row of orphanRows) {
            await R.exec("DELETE FROM monitor_group WHERE id = ?", [row.id]);
        }

        let deletedGroups = 0;
        if (deleteAllEmpty || orphanRows.length > 0) {
            // Never delete a region group that has an active Regional MikroTik Root (even with 0 ONUs)
            const mikrotikRegionSet = new Set();
            try {
                const mkRows = await R.getAll("SELECT region FROM regional_mikrotik_roots");
                for (const r of mkRows) {
                    const norm = normalizeRegionCandidate(r.region);
                    if (norm) mikrotikRegionSet.add(norm.toLowerCase());
                }
            } catch {
                // Table may not exist yet on fresh DB
            }

            const emptyGroups = await R.getAll(
                `SELECT g.id, g.name
                 FROM \`group\` g
                 WHERE g.status_page_id = ?
                   AND NOT EXISTS (
                       SELECT 1 FROM monitor_group mg WHERE mg.group_id = g.id
                   )`,
                [statusPageId]
            );
            for (const g of emptyGroups) {
                if (mikrotikRegionSet.has(String(g.name || "").trim().toLowerCase())) {
                    continue;
                }
                await R.exec("DELETE FROM \`group\` WHERE id = ?", [g.id]);
                deletedGroups++;
                log.info("StatusPageService", `Deleted empty status page group '${g.name}' (id=${g.id}) on status_page_id=${statusPageId}`);
            }
        }

        return {
            prunedOrphans: orphanRows.length,
            deletedGroups,
        };
    }

    /**
     * 将已部署的库存监控项同步加入默认状态页（slug=xnet），按资产区域名分组。
     * 同区域监控进入同一个分组；若监控之前在旧区域分组，则迁移并清理空分组。
     * 幂等操作，不会产生重复分组或重复监控项。
     *
     * @param {number} monitorId
     * @param {object|null} [asset=null]
     * @returns {Promise<{ ok: boolean, changed: boolean, createdStatusPage: boolean, groupId?: number, groupName?: string }>}
     */
    static async syncDeployedMonitorToDefaultStatusPage(monitorId, asset = null) {
        const numericMonitorId = Number(monitorId);
        if (!numericMonitorId) {
            return { ok: false, changed: false, createdStatusPage: false };
        }

        const monitorRow = await R.getRow("SELECT id, type FROM monitor WHERE id = ?", [numericMonitorId]);
        if (!monitorRow || monitorRow.type === "group") {
            return { ok: false, changed: false, createdStatusPage: false };
        }

        let assetData = asset;
        if (!assetData) {
            const assetBean = await R.findOne("inventory_assets", " current_monitor_id = ? ", [numericMonitorId]);
            assetData = assetBean ? assetBean.export(false) : null;
        }

        if (!assetData || assetData.lifecycle_state !== "deployed") {
            return { ok: false, changed: false, createdStatusPage: false };
        }

        const { statusPage, created: createdStatusPage } = await StatusPageService.ensureDefaultStatusPage();
        const regionName = await StatusPageService.resolveAssetRegion(assetData, numericMonitorId);
        const targetLower = regionName.toLowerCase();

        const groups = await R.getAll(
            "SELECT id, name, weight FROM \`group\` WHERE status_page_id = ? AND public = 1 ORDER BY weight ASC, id ASC",
            [statusPage.id]
        );
        let targetGroup = groups.find(
            (g) => g && g.name && String(g.name).trim().toLowerCase() === targetLower
        ) || null;

        const existingLinks = await R.getAll(
            `SELECT mg.id, mg.group_id
             FROM monitor_group mg
             JOIN \`group\` g ON mg.group_id = g.id
             WHERE mg.monitor_id = ? AND g.status_page_id = ?`,
            [numericMonitorId, statusPage.id]
        );

        // 已在目标分组且无重复/跨组残留，直接返回
        if (targetGroup && existingLinks.length === 1 && Number(existingLinks[0].group_id) === Number(targetGroup.id)) {
            return {
                ok: true,
                changed: false,
                createdStatusPage,
                groupId: targetGroup.id,
                groupName: targetGroup.name,
            };
        }

        // 不存在区域分组时新建
        if (!targetGroup) {
            let maxWeight = 0;
            for (const g of groups) {
                const w = Number(g.weight) || 0;
                if (w > maxWeight) maxWeight = w;
            }
            const groupBean = R.dispense("group");
            groupBean.status_page_id = statusPage.id;
            groupBean.name = regionName;
            groupBean.public = true;
            groupBean.weight = maxWeight + 1;
            await R.store(groupBean);
            targetGroup = { id: groupBean.id, name: groupBean.name, weight: groupBean.weight };
        }

        // 移除其他分组（或重复行）中的旧关联
        let keptOneInTarget = false;
        let removedFromOtherGroup = false;
        for (const link of existingLinks) {
            if (Number(link.group_id) === Number(targetGroup.id) && !keptOneInTarget) {
                keptOneInTarget = true;
            } else {
                await R.exec("DELETE FROM monitor_group WHERE id = ?", [link.id]);
                if (Number(link.group_id) !== Number(targetGroup.id)) {
                    removedFromOtherGroup = true;
                }
            }
        }

        if (!keptOneInTarget) {
            const maxMonitorWeight = await R.getCell(
                "SELECT COALESCE(MAX(weight), 0) FROM monitor_group WHERE group_id = ?",
                [targetGroup.id]
            );
            const relationBean = R.dispense("monitor_group");
            relationBean.group_id = targetGroup.id;
            relationBean.monitor_id = numericMonitorId;
            relationBean.weight = (Number(maxMonitorWeight) || 0) + 1;
            await R.store(relationBean);
        }

        if (removedFromOtherGroup) {
            await StatusPageService.cleanupEmptyGroupsOnStatusPage(statusPage.id, { deleteAllEmpty: true });
        }

        apicache.clear();
        log.info(
            "StatusPageService",
            `Synced monitor=${numericMonitorId} into default status page '${DEFAULT_STATUS_PAGE_SLUG}' group '${targetGroup.name}'`
        );

        return {
            ok: true,
            changed: true,
            createdStatusPage,
            groupId: targetGroup.id,
            groupName: targetGroup.name,
        };
    }

    /**
     * 解绑或删除监控时，从默认状态页（slug=xnet）移除该监控并自动删除空分组。
     *
     * @param {number} monitorId
     * @returns {Promise<{ ok: boolean, changed: boolean, removedCount: number, deletedGroups: number }>}
     */
    static async removeMonitorFromDefaultStatusPage(monitorId) {
        const numericMonitorId = Number(monitorId);
        if (!numericMonitorId) {
            return { ok: true, changed: false, removedCount: 0, deletedGroups: 0 };
        }

        const statusPage = await R.findOne("status_page", " slug = ? ", [DEFAULT_STATUS_PAGE_SLUG]);
        if (!statusPage) {
            return { ok: true, changed: false, removedCount: 0, deletedGroups: 0 };
        }

        const links = await R.getAll(
            `SELECT mg.id
             FROM monitor_group mg
             JOIN \`group\` g ON mg.group_id = g.id
             WHERE mg.monitor_id = ? AND g.status_page_id = ?`,
            [numericMonitorId, statusPage.id]
        );

        for (const link of links) {
            await R.exec("DELETE FROM monitor_group WHERE id = ?", [link.id]);
        }

        const { prunedOrphans, deletedGroups } = await StatusPageService.cleanupEmptyGroupsOnStatusPage(
            statusPage.id,
            { deleteAllEmpty: true }
        );

        const changed = links.length > 0 || prunedOrphans > 0 || deletedGroups > 0;
        if (changed) {
            apicache.clear();
            log.info(
                "StatusPageService",
                `Removed monitor=${numericMonitorId} from default status page '${DEFAULT_STATUS_PAGE_SLUG}' (removed=${links.length}, deletedGroups=${deletedGroups})`
            );
        }

        return {
            ok: true,
            changed,
            removedCount: links.length,
            deletedGroups,
        };
    }

    /**
     * 确保默认状态页（slug=xnet）上存在指定区域的分组（即使该区域目前 0 台 ONU，例如仅有 MikroTik 根节点）。
     * 幂等操作，不会重复创建，也不会把 MikroTik 根节点写入 monitor_group。
     *
     * @param {string} regionName
     * @returns {Promise<{ ok: boolean, created: boolean, groupId: number|null, groupName: string|null }>}
     */
    static async ensureRegionGroupOnDefaultStatusPage(regionName) {
        const cleanRegion = normalizeRegionCandidate(regionName);
        if (!cleanRegion) {
            return { ok: false, created: false, groupId: null, groupName: null };
        }
        const { statusPage } = await StatusPageService.ensureDefaultStatusPage();
        const groups = await R.getAll(
            "SELECT id, name, weight FROM `group` WHERE status_page_id = ? ORDER BY weight ASC, id ASC",
            [statusPage.id]
        );
        const existing = groups.find(
            (g) => String(g.name || "").trim().toLowerCase() === cleanRegion.toLowerCase()
        );
        if (existing) {
            return { ok: true, created: false, groupId: existing.id, groupName: existing.name };
        }
        let maxWeight = 0;
        for (const g of groups) {
            const w = Number(g.weight) || 0;
            if (w > maxWeight) maxWeight = w;
        }
        const groupBean = R.dispense("group");
        groupBean.status_page_id = statusPage.id;
        groupBean.name = cleanRegion;
        groupBean.public = true;
        groupBean.weight = maxWeight + 1;
        await R.store(groupBean);
        apicache.clear();
        log.info("StatusPageService", `Ensured region group '${cleanRegion}' on default status page '${DEFAULT_STATUS_PAGE_SLUG}'`);
        return { ok: true, created: true, groupId: groupBean.id, groupName: groupBean.name };
    }

    /**
     * 启动时或首次访问默认状态页时调用：
     * 1) 确保默认状态页（标题 X NET，slug xnet）存在；
     * 2) 补齐所有已部署但尚未加入该状态页的存量库存监控；
     * 3) 为每个已配置的区域 MikroTik 根节点确保对应区域分组（即使 0 台 ONU）；
     * 4) 清理指向已删除监控的孤立引用及其造成的空分组。
     *
     * @returns {Promise<{ statusPage: object, created: boolean, syncedCount: number, deletedGroups: number }>}
     */
    static async ensureDefaultStatusPageAndSyncDeployed() {
        if (_defaultSyncInFlight) {
            return await _defaultSyncInFlight;
        }

        _defaultSyncInFlight = (async () => {
            const { statusPage, created } = await StatusPageService.ensureDefaultStatusPage();

            const deployedAssets = await R.getAll(
                `SELECT ia.*
                 FROM inventory_assets ia
                 JOIN monitor m ON m.id = ia.current_monitor_id
                 WHERE ia.lifecycle_state = 'deployed'
                   AND ia.current_monitor_id IS NOT NULL
                   AND m.type != 'group'
                 ORDER BY ia.id ASC`
            );

            let syncedCount = 0;
            for (const asset of deployedAssets) {
                const res = await StatusPageService.syncDeployedMonitorToDefaultStatusPage(
                    asset.current_monitor_id,
                    asset
                );
                if (res.changed) {
                    syncedCount++;
                }
            }

            // 确保每个区域 MikroTik 根节点对应的区域分组存在（即使该区 0 台 ONU）
            let ensuredMikrotikGroups = 0;
            try {
                const mkRows = await R.getAll("SELECT region FROM regional_mikrotik_roots ORDER BY region ASC");
                for (const row of mkRows) {
                    const gRes = await StatusPageService.ensureRegionGroupOnDefaultStatusPage(row.region);
                    if (gRes.created) {
                        ensuredMikrotikGroups++;
                    }
                }
            } catch {
                // regional_mikrotik_roots may not exist on minimal test DBs
            }

            // 仅在清理出已删监控残留时删除因此变空的分组，避免误删用户手动新建的空分组
            const { prunedOrphans, deletedGroups } = await StatusPageService.cleanupEmptyGroupsOnStatusPage(
                statusPage.id,
                { deleteAllEmpty: false }
            );

            if (created || syncedCount > 0 || ensuredMikrotikGroups > 0 || prunedOrphans > 0 || deletedGroups > 0) {
                apicache.clear();
            }

            return {
                statusPage,
                created,
                syncedCount,
                deletedGroups,
            };
        })();

        try {
            return await _defaultSyncInFlight;
        } finally {
            _defaultSyncInFlight = null;
        }
    }

    /**
     * 存量回填：将所有已部署且关联到库存资产（inventory_assets.current_monitor_id）的监控名
     * 规范化为纯 IP（如 "Brookside 172.16.11.41" -> "172.16.11.41"）。
     * 严格只处理库存关联监控，绝不修改用户手动创建的非库存监控名。
     *
     * @returns {Promise<{ scanned: number, renamed: number }>}
     */
    static async normalizeDeployedInventoryMonitorNames() {
        const rows = await R.getAll(
            `SELECT ia.id AS asset_id, ia.asset_code, ia.device_type, ia.warehouse_location, ia.custom_json,
                    m.id AS monitor_id, m.name AS monitor_name, m.hostname AS monitor_hostname, m.url AS monitor_url
             FROM inventory_assets ia
             JOIN monitor m ON m.id = ia.current_monitor_id
             WHERE ia.current_monitor_id IS NOT NULL
               AND m.type != 'group'
             ORDER BY m.id ASC`
        );

        let renamed = 0;
        for (const row of rows) {
            // PPPoE customers display their PPPoE username, never overwrite with IP
            if (row.device_type === "pppoe_customer") {
                continue;
            }
            const cfg = parseCustomJsonSafe(row.custom_json);
            const candidates = [
                row.monitor_hostname,
                cfg.last_known_ip,
                row.asset_code,
                cfg.hostname,
                row.monitor_url,
                row.monitor_name,
            ];
            let bareIp = "";
            for (const c of candidates) {
                const extracted = extractIpv4(c);
                if (extracted) {
                    bareIp = extracted;
                    break;
                }
            }
            if (!bareIp) continue;

            if (String(row.monitor_name || "").trim() !== bareIp) {
                await R.exec("UPDATE monitor SET name = ? WHERE id = ?", [bareIp, row.monitor_id]);
                renamed++;
            }

            // 若 asset_code 曾被 syncFromMonitor 覆盖为 "<区域> <IP>"，同步清理冗余前缀为纯 IP
            const codeTrimmed = String(row.asset_code || "").trim();
            if (codeTrimmed && codeTrimmed !== bareIp && codeTrimmed.endsWith(" " + bareIp)) {
                await R.exec("UPDATE inventory_assets SET asset_code = ? WHERE id = ?", [bareIp, row.asset_id]);
            }
        }

        if (renamed > 0) {
            apicache.clear();
            log.info("StatusPageService", `Normalized ${renamed} inventory-linked monitor name(s) to IP-only`);
        }

        return { scanned: rows.length, renamed };
    }
}

StatusPageService.DEFAULT_STATUS_PAGE_SLUG = DEFAULT_STATUS_PAGE_SLUG;
StatusPageService.DEFAULT_STATUS_PAGE_TITLE = DEFAULT_STATUS_PAGE_TITLE;
StatusPageService.DEFAULT_FALLBACK_REGION = DEFAULT_FALLBACK_REGION;

module.exports = StatusPageService;
