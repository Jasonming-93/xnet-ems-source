/**
 * RegionTagService.js
 * ============================================================
 * X-NET EMS — Region Auto-Tagging Domain Service
 *
 * Ensures every inventory asset (and its linked monitor, if deployed)
 * automatically carries a Tag matching its region name (e.g. Brookside,
 * ATHI RIVER, KAWANGWARE, TEST-NORTH, TEST-SOUTH):
 *   - On asset create / CSV import / discovery confirm / monitor deploy:
 *     auto-creates the region tag if needed and attaches it to asset & monitor.
 *   - On asset region change:
 *     removes the old auto-applied region tag and applies the new region tag
 *     without touching manual tags or TEST-DATA.
 *   - On startup backfill:
 *     syncs region tags onto all pre-existing assets & deployed monitors
 *     (e.g. real Brookside .41).
 *
 * Dependency isolation: only depends on redbean-node and util logger.
 */

const { R } = require("redbean-node");
const { log } = require("../../src/util");

const REGION_TAG_COLOR = "#2563EB";
const RESERVED_TAGS = new Set(["TEST-DATA", "PPPOE"]);

function safeParseJson(raw, fallback) {
    if (!raw) return fallback;
    if (typeof raw === "object") return raw;
    try {
        const parsed = JSON.parse(raw);
        return parsed ?? fallback;
    } catch {
        return fallback;
    }
}

function normalizeRegionName(raw) {
    if (raw === null || raw === undefined) return null;
    const trimmed = String(raw).trim();
    if (!trimmed || trimmed.toLowerCase() === "default") return null;
    return trimmed;
}

class RegionTagService {
    /**
     * Resolve the region name for an inventory asset row.
     * Priority: warehouse_location > custom_json.region > custom_json.discovery_region
     *           > custom_json.group_id (group monitor name) > monitor_assets.district.
     *
     * @param {object} asset
     * @returns {Promise<string|null>}
     */
    static async resolveAssetRegion(asset) {
        if (!asset || typeof asset !== "object") return null;
        const cfg = safeParseJson(asset.custom_json ?? asset.customJson, {});

        const direct = [
            asset.warehouse_location ?? asset.warehouseLocation,
            cfg.region,
            cfg.discovery_region,
        ];
        for (const c of direct) {
            const norm = normalizeRegionName(c);
            if (norm) return norm;
        }

        if (cfg.group_id) {
            const groupName = await R.getCell(
                "SELECT name FROM monitor WHERE id = ? AND type = 'group'",
                [cfg.group_id]
            );
            const norm = normalizeRegionName(groupName);
            if (norm) return norm;
        }

        const monitorId = asset.current_monitor_id ?? asset.currentMonitorId;
        if (monitorId) {
            const district = await R.getCell(
                "SELECT district FROM monitor_assets WHERE monitor_id = ?",
                [monitorId]
            );
            const norm = normalizeRegionName(district);
            if (norm) return norm;
        }

        return null;
    }

    /**
     * Find an existing tag by name (case-insensitive) or create it with REGION_TAG_COLOR.
     *
     * @param {string|null} regionName
     * @returns {Promise<{ id: number, name: string, color: string }|null>}
     */
    static async ensureRegionTag(regionName) {
        const normalized = normalizeRegionName(regionName);
        if (!normalized) return null;

        let row = await R.getRow("SELECT id, name, color FROM tag WHERE name = ?", [normalized]);
        if (!row) {
            row = await R.getRow(
                "SELECT id, name, color FROM tag WHERE LOWER(TRIM(name)) = LOWER(?)",
                [normalized]
            );
        }
        if (row) {
            return { id: Number(row.id), name: row.name, color: row.color };
        }

        const tagBean = R.dispense("tag");
        tagBean.name = normalized;
        tagBean.color = REGION_TAG_COLOR;
        await R.store(tagBean);
        log.info("RegionTagService", `Auto-created region tag '${normalized}' (id=${tagBean.id})`);
        return { id: Number(tagBean.id), name: tagBean.name, color: tagBean.color };
    }

    /**
     * Sync region auto-tag for a single inventory asset (and its linked monitor, if deployed).
     * When region changes, removes the previous auto-applied region tag and applies the new one.
     * Never removes manual tags or TEST-DATA.
     *
     * @param {number} assetId
     * @param {{ oldRegion?: string|null }} [options]
     * @returns {Promise<{ ok: boolean, changed: boolean, region: string|null, tagId: number|null, removedTagIds: number[] }>}
     */
    static async syncAssetRegionTag(assetId, options = {}) {
        const numericAssetId = Number(assetId);
        if (!numericAssetId) {
            return { ok: false, changed: false, region: null, tagId: null, removedTagIds: [] };
        }

        const asset = await R.getRow("SELECT * FROM inventory_assets WHERE id = ?", [numericAssetId]);
        if (!asset) {
            return { ok: false, changed: false, region: null, tagId: null, removedTagIds: [] };
        }

        const cfg = safeParseJson(asset.custom_json, {});
        const rawTags = safeParseJson(asset.tags_json, []);
        const currentTagNames = Array.isArray(rawTags) ? [...rawTags] : [];
        const currentTagIds = Array.isArray(cfg.tag_ids)
            ? cfg.tag_ids.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0)
            : [];

        const newRegion = await RegionTagService.resolveAssetRegion(asset);
        const newTag = newRegion ? await RegionTagService.ensureRegionTag(newRegion) : null;

        // Collect candidate old region tag IDs/names to remove when region changed
        const oldRegionCandidates = new Set();
        const optOld = normalizeRegionName(options.oldRegion);
        const trackedOldName = normalizeRegionName(cfg.auto_region_tag_name);
        if (optOld && (!newRegion || optOld.toLowerCase() !== newRegion.toLowerCase())) {
            oldRegionCandidates.add(optOld);
        }
        if (trackedOldName && (!newRegion || trackedOldName.toLowerCase() !== newRegion.toLowerCase())) {
            oldRegionCandidates.add(trackedOldName);
        }

        const oldTagIdsToRemove = new Set();
        if (cfg.auto_region_tag_id && (!newTag || Number(cfg.auto_region_tag_id) !== newTag.id)) {
            oldTagIdsToRemove.add(Number(cfg.auto_region_tag_id));
        }
        for (const oldName of oldRegionCandidates) {
            if (RESERVED_TAGS.has(oldName.toUpperCase())) continue;
            const oldTagRow = await R.getRow(
                "SELECT id, name FROM tag WHERE LOWER(TRIM(name)) = LOWER(?)",
                [oldName]
            );
            if (oldTagRow && (!newTag || Number(oldTagRow.id) !== newTag.id)) {
                oldTagIdsToRemove.add(Number(oldTagRow.id));
            }
        }

        // Update tag_ids array
        let nextTagIds = currentTagIds.filter((id) => !oldTagIdsToRemove.has(id));
        if (newTag && !nextTagIds.includes(newTag.id)) {
            nextTagIds = [newTag.id, ...nextTagIds];
        }
        // Deduplicate preserving order
        nextTagIds = [...new Set(nextTagIds)];

        // Update tags_json array
        const oldNamesLower = new Set([...oldRegionCandidates].map((n) => n.toLowerCase()));
        let nextTagNames = currentTagNames.filter((name) => {
            const norm = String(name || "").trim();
            if (!norm) return false;
            if (RESERVED_TAGS.has(norm.toUpperCase())) return true;
            return !oldNamesLower.has(norm.toLowerCase());
        });
        if (newTag && !nextTagNames.some((n) => String(n).trim().toLowerCase() === newTag.name.toLowerCase())) {
            nextTagNames = [newTag.name, ...nextTagNames];
        }

        const nextCfg = {
            ...cfg,
            tag_ids: nextTagIds,
        };
        if (newTag) {
            nextCfg.auto_region_tag_id = newTag.id;
            nextCfg.auto_region_tag_name = newTag.name;
        } else {
            delete nextCfg.auto_region_tag_id;
            delete nextCfg.auto_region_tag_name;
        }

        const nextCustomStr = JSON.stringify(nextCfg);
        const nextTagsStr = nextTagNames.length > 0 ? JSON.stringify(nextTagNames) : null;
        let changed = false;

        if (nextCustomStr !== (asset.custom_json || "") || nextTagsStr !== (asset.tags_json ?? null)) {
            await R.exec(
                "UPDATE inventory_assets SET custom_json = ?, tags_json = ? WHERE id = ?",
                [nextCustomStr, nextTagsStr, numericAssetId]
            );
            changed = true;
        }

        // Sync monitor_tag for deployed monitor
        const monitorId = asset.current_monitor_id ? Number(asset.current_monitor_id) : null;
        if (monitorId) {
            const monitorExists = await R.getCell("SELECT id FROM monitor WHERE id = ?", [monitorId]);
            if (monitorExists) {
                for (const oldTagId of oldTagIdsToRemove) {
                    const existed = await R.getCell(
                        "SELECT 1 FROM monitor_tag WHERE monitor_id = ? AND tag_id = ?",
                        [monitorId, oldTagId]
                    );
                    if (existed) {
                        await R.exec(
                            "DELETE FROM monitor_tag WHERE monitor_id = ? AND tag_id = ?",
                            [monitorId, oldTagId]
                        );
                        changed = true;
                    }
                }
                if (newTag) {
                    const alreadyTagged = await R.getCell(
                        "SELECT 1 FROM monitor_tag WHERE monitor_id = ? AND tag_id = ?",
                        [monitorId, newTag.id]
                    );
                    if (!alreadyTagged) {
                        await R.exec(
                            "INSERT INTO monitor_tag (tag_id, monitor_id, value) VALUES (?, ?, ?)",
                            [newTag.id, monitorId, null]
                        );
                        changed = true;
                    }
                }
            }
        }

        return {
            ok: true,
            changed,
            region: newRegion,
            tagId: newTag ? newTag.id : null,
            removedTagIds: [...oldTagIdsToRemove],
        };
    }

    /**
     * Startup / backfill sync: ensures all existing inventory assets (and their
     * deployed monitors, e.g. real Brookside .41) carry their region auto-tag.
     *
     * @returns {Promise<{ scanned: number, updated: number }>}
     */
    static async syncAllExistingAssetRegionTags() {
        const assets = await R.getAll("SELECT id FROM inventory_assets ORDER BY id ASC");
        let updated = 0;
        for (const row of assets) {
            try {
                const res = await RegionTagService.syncAssetRegionTag(row.id);
                if (res.changed) {
                    updated++;
                }
            } catch (e) {
                log.warn("RegionTagService", `Backfill failed for asset ${row.id}: ${e.message}`);
            }
        }
        return { scanned: assets.length, updated };
    }
}

RegionTagService.REGION_TAG_COLOR = REGION_TAG_COLOR;
RegionTagService.normalizeRegionName = normalizeRegionName;

module.exports = RegionTagService;
