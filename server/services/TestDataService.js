/**
 * TestDataService.js
 * ============================================================
 * X-NET EMS — One-Click Test Data Generator & Cleaner
 *
 * Generates 8 idempotent demo assets across 3 Nairobi-area regions
 * (Brookside, ATHI RIVER, KAWANGWARE), tagged with `TEST-DATA`, and
 * auto-deploys them as Ping monitors using the existing InventoryDeployPreset
 * rules so GeoMap multi-markers and Status Page multi-region groups are
 * immediately visible.
 *
 * Clearing deletes ONLY assets and monitors tagged with `TEST-DATA` plus
 * any resulting empty status-page groups, leaving all real assets untouched.
 */

const { R } = require("redbean-node");
const { log } = require("../../src/util");
const apicache = require("../modules/apicache");
const InventoryAssetService = require("./InventoryAssetService");
const StatusPageService = require("./StatusPageService");
const MonitorOrchestrator = require("../core/orchestrator/MonitorOrchestrator");
const {
    extractPhysicalAssetData,
    insertMonitorAsset,
} = require("../service/MonitorAssetsService");

const TEST_DATA_TAG = "TEST-DATA";
const TEST_DATA_TAG_COLOR = "#F59E0B";

const TEST_FIXTURES = Object.freeze([
    // Brookside (Westlands / Brookside Drive, Nairobi) — intentionally avoids .41 real device
    {
        region: "Brookside",
        ip: "172.16.11.37",
        mac: "AA:BB:CC:11:00:37",
        latitude: -1.2618,
        longitude: 36.7982,
        device_type: "standard",
        device_model: "HG8310M-TEST",
    },
    {
        region: "Brookside",
        ip: "172.16.11.42",
        mac: "AA:BB:CC:11:00:42",
        latitude: -1.2634,
        longitude: 36.8011,
        device_type: "standard",
        device_model: "HG8310M-TEST",
    },
    {
        region: "Brookside",
        ip: "172.16.11.100",
        mac: "AA:BB:CC:11:01:00",
        latitude: -1.2597,
        longitude: 36.7955,
        device_type: "standard",
        device_model: "HG8310M-TEST",
    },
    // ATHI RIVER (Mavoko / Athi River, SE of Nairobi)
    {
        region: "ATHI RIVER",
        ip: "172.16.10.3",
        mac: "AA:BB:CC:10:00:03",
        latitude: -1.4563,
        longitude: 36.9782,
        device_type: "standard",
        device_model: "HG8310M-TEST",
    },
    {
        region: "ATHI RIVER",
        ip: "172.16.10.4",
        mac: "AA:BB:CC:10:00:04",
        latitude: -1.4531,
        longitude: 36.9825,
        device_type: "standard",
        device_model: "HG8310M-TEST",
    },
    {
        region: "ATHI RIVER",
        ip: "172.16.10.5",
        mac: "AA:BB:CC:10:00:05",
        latitude: -1.4602,
        longitude: 36.9746,
        device_type: "standard",
        device_model: "HG8310M-TEST",
    },
    // KAWANGWARE (Western Nairobi)
    {
        region: "KAWANGWARE",
        ip: "172.16.12.10",
        mac: "AA:BB:CC:12:00:10",
        latitude: -1.2839,
        longitude: 36.7428,
        device_type: "standard",
        device_model: "HG8310M-TEST",
    },
    {
        region: "KAWANGWARE",
        ip: "172.16.12.11",
        mac: "AA:BB:CC:12:00:11",
        latitude: -1.2867,
        longitude: 36.7469,
        device_type: "standard",
        device_model: "HG8310M-TEST",
    },
]);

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

function isTestDataAsset(asset, testTagId = null) {
    if (!asset || typeof asset !== "object") return false;

    const tags = safeParseJson(asset.tags_json, []);
    if (Array.isArray(tags) && tags.some((t) => String(t).trim().toUpperCase() === TEST_DATA_TAG)) {
        return true;
    }

    const cfg = safeParseJson(asset.custom_json, {});
    if (cfg && typeof cfg === "object") {
        if (String(cfg.test_data_tag || "").trim().toUpperCase() === TEST_DATA_TAG) {
            return true;
        }
        if (testTagId && Array.isArray(cfg.tag_ids) && cfg.tag_ids.some((id) => Number(id) === Number(testTagId))) {
            return true;
        }
    }

    return false;
}

async function ensureTestDataTag() {
    let tag = await R.findOne("tag", " name = ? ", [TEST_DATA_TAG]);
    if (!tag) {
        tag = R.dispense("tag");
        tag.name = TEST_DATA_TAG;
        tag.color = TEST_DATA_TAG_COLOR;
        await R.store(tag);
    }
    return tag;
}

async function attachMonitorTag(tagId, monitorId) {
    const exists = await R.getCell(
        "SELECT 1 FROM monitor_tag WHERE tag_id = ? AND monitor_id = ?",
        [tagId, monitorId]
    );
    if (!exists) {
        await R.exec(
            "INSERT INTO monitor_tag (tag_id, monitor_id, value) VALUES (?, ?, ?)",
            [tagId, monitorId, null]
        );
    }
}

class TestDataService {
    /**
     * Idempotently generate 8 test assets across 3 regions (Brookside, ATHI RIVER, KAWANGWARE),
     * tag them with TEST-DATA, and auto-deploy them via InventoryDeployPreset so GeoMap and
     * Status Page (`xnet`) immediately display multi-point / multi-region data.
     *
     * @param {number} userId
     * @param {{ startMonitor?: Function }} [options]
     * @returns {Promise<object>}
     */
    static async generateTestData(userId, options = {}) {
        if (!userId) {
            throw new Error("userId is required to generate test data.");
        }

        const { buildInventoryDeployPreset } = await import("../../src/services/InventoryDeployPreset.js");
        const tag = await ensureTestDataTag();
        const groupList = await R.getAll(
            "SELECT id, name FROM monitor WHERE type = 'group' AND user_id = ?",
            [userId]
        );

        let createdAssets = 0;
        let deployedMonitors = 0;
        let skippedCount = 0;
        const monitorIds = [];
        const assetIds = [];

        for (const spec of TEST_FIXTURES) {
            let assetBean = await R.findOne("inventory_assets", " mac_address = ? ", [spec.mac]);
            let assetObj;

            if (!assetBean) {
                const created = await InventoryAssetService.createAsset(
                    {
                        asset_code: spec.ip,
                        mac_address: spec.mac,
                        vendor: "X-NET Demo",
                        device_model: spec.device_model,
                        device_type: spec.device_type,
                        warehouse_location: spec.region,
                        latitude: spec.latitude,
                        longitude: spec.longitude,
                        lifecycle_state: "staging",
                        notes: "Auto-generated test fixture (TEST-DATA)",
                        tags_json: [TEST_DATA_TAG],
                        custom_json: {
                            monitor_type: "ping",
                            hostname: spec.ip,
                            last_known_ip: spec.ip,
                            region: spec.region,
                            tag_ids: [tag.id],
                            test_data_tag: TEST_DATA_TAG,
                            notes: "Auto-generated test fixture (TEST-DATA)",
                        },
                    },
                    String(userId)
                );
                createdAssets++;
                assetObj = await InventoryAssetService.getAsset(created.id);
            } else {
                assetObj = assetBean.export(false);
                // Ensure existing fixture carries the TEST-DATA tag & coordinates (idempotent repair)
                const existingCfg = safeParseJson(assetObj.custom_json, {});
                const existingTags = safeParseJson(assetObj.tags_json, []);
                const nextTags = Array.isArray(existingTags) ? [...existingTags] : [];
                if (!nextTags.some((t) => String(t).trim().toUpperCase() === TEST_DATA_TAG)) {
                    nextTags.push(TEST_DATA_TAG);
                }
                const nextTagIds = Array.isArray(existingCfg.tag_ids) ? [...existingCfg.tag_ids] : [];
                if (!nextTagIds.some((id) => Number(id) === Number(tag.id))) {
                    nextTagIds.push(tag.id);
                }
                const needsUpdate =
                    !isTestDataAsset(assetObj, tag.id) ||
                    assetObj.latitude == null ||
                    assetObj.longitude == null ||
                    !assetObj.warehouse_location;
                if (needsUpdate) {
                    await InventoryAssetService.updateAsset(
                        assetObj.id,
                        {
                            warehouse_location: assetObj.warehouse_location || spec.region,
                            latitude: assetObj.latitude ?? spec.latitude,
                            longitude: assetObj.longitude ?? spec.longitude,
                            tags_json: nextTags,
                            custom_json: {
                                ...existingCfg,
                                region: existingCfg.region || spec.region,
                                last_known_ip: existingCfg.last_known_ip || spec.ip,
                                hostname: existingCfg.hostname || spec.ip,
                                tag_ids: nextTagIds,
                                test_data_tag: TEST_DATA_TAG,
                            },
                        },
                        String(userId)
                    );
                    assetObj = await InventoryAssetService.getAsset(assetObj.id);
                }
            }

            assetIds.push(assetObj.id);

            // Check if already deployed with an existing monitor
            let existingMonitorId = null;
            if (assetObj.current_monitor_id) {
                const existsMonitor = await R.getCell(
                    "SELECT id FROM monitor WHERE id = ? AND user_id = ?",
                    [assetObj.current_monitor_id, userId]
                );
                if (existsMonitor) {
                    existingMonitorId = Number(existsMonitor);
                }
            }

            if (existingMonitorId) {
                await attachMonitorTag(tag.id, existingMonitorId);
                await StatusPageService.syncDeployedMonitorToDefaultStatusPage(existingMonitorId, assetObj);
                monitorIds.push(existingMonitorId);
                skippedCount++;
                continue;
            }

            // Deploy monitor using the exact same InventoryDeployPreset logic as UI /add?inventoryAssetId=
            const preset = buildInventoryDeployPreset(assetObj, groupList);

            const monitorBean = R.dispense("monitor");
            monitorBean.user_id = userId;
            monitorBean.type = preset.type;
            monitorBean.name = preset.name || spec.ip;
            monitorBean.hostname = preset.hostname || spec.ip;
            monitorBean.url = preset.url || `http://${spec.ip}`;
            monitorBean.interval = preset.interval;
            monitorBean.retryInterval = preset.interval;
            monitorBean.maxretries = preset.maxretries;
            monitorBean.timeout = preset.timeout;
            monitorBean.resendInterval = preset.resendInterval;
            monitorBean.parent = preset.parent || null;
            monitorBean.accepted_statuscodes_json = JSON.stringify(["200-299"]);
            monitorBean.ping_count = 3;
            monitorBean.ping_numeric = true;
            monitorBean.packetSize = 56;
            monitorBean.ping_per_request_timeout = 2;
            monitorBean.active = 1;
            monitorBean.validate();
            await R.store(monitorBean);

            const physicalData = extractPhysicalAssetData({
                latitude: preset.latitude,
                longitude: preset.longitude,
                macAddress: preset.macAddress,
                district: preset.district,
                device_role: preset.device_role || "standard",
            });
            await insertMonitorAsset(monitorBean.id, physicalData);
            await attachMonitorTag(tag.id, monitorBean.id);

            await InventoryAssetService.bindMonitor(assetObj.id, monitorBean.id, String(userId));
            await StatusPageService.syncDeployedMonitorToDefaultStatusPage(monitorBean.id);

            if (typeof options.startMonitor === "function") {
                try {
                    await options.startMonitor(userId, monitorBean.id);
                } catch (startErr) {
                    log.warn("test-data", `Non-blocking startMonitor failed for monitor ${monitorBean.id}: ${startErr.message}`);
                }
            }

            monitorIds.push(monitorBean.id);
            deployedMonitors++;
        }

        apicache.clear();
        log.info(
            "test-data",
            `Generated test data: fixtures=${TEST_FIXTURES.length}, createdAssets=${createdAssets}, deployedMonitors=${deployedMonitors}, skipped=${skippedCount}`
        );

        return {
            tag: TEST_DATA_TAG,
            tagId: tag.id,
            totalFixtures: TEST_FIXTURES.length,
            createdAssets,
            deployedMonitors,
            skippedCount,
            assetIds,
            monitorIds,
        };
    }

    /**
     * Delete ONLY assets and monitors tagged with `TEST-DATA` plus any empty
     * groups left on the default status page (`xnet`). Never touches real assets.
     *
     * @param {number} userId
     * @returns {Promise<{ deletedAssets: number, deletedMonitors: number, deletedMonitorIds: number[], deletedEmptyGroups: number }>}
     */
    static async clearTestData(userId) {
        if (!userId) {
            throw new Error("userId is required to clear test data.");
        }

        const tagRow = await R.getRow("SELECT id FROM tag WHERE name = ?", [TEST_DATA_TAG]);
        const testTagId = tagRow ? Number(tagRow.id) : null;

        const allAssets = await R.getAll("SELECT * FROM inventory_assets");
        const testAssets = allAssets.filter((a) => isTestDataAsset(a, testTagId));

        const monitorIdSet = new Set();
        for (const a of testAssets) {
            if (a.current_monitor_id) {
                monitorIdSet.add(Number(a.current_monitor_id));
            }
        }

        if (testTagId) {
            const taggedMonitors = await R.getCol(
                `SELECT mt.monitor_id
                 FROM monitor_tag mt
                 JOIN monitor m ON m.id = mt.monitor_id
                 WHERE mt.tag_id = ? AND m.user_id = ?`,
                [testTagId, userId]
            );
            for (const mId of taggedMonitors) {
                monitorIdSet.add(Number(mId));
            }
        }

        // 1. Delete matched TEST-DATA inventory assets (strictly scoped to tagged test rows)
        let deletedAssets = 0;
        for (const asset of testAssets) {
            await R.exec("DELETE FROM inventory_assets WHERE id = ?", [asset.id]);
            await R.exec(
                "INSERT INTO inventory_asset_audit_log (inventory_asset_id, action, before, after, operator, ip) VALUES (?, ?, ?, ?, ?, ?)",
                [asset.id, "clear_test_data", JSON.stringify(asset), null, String(userId), null]
            );
            deletedAssets++;
        }

        // 2. Delete linked & TEST-DATA-tagged monitors through MonitorOrchestrator
        //    (stops monitors, deletes monitor_assets, removes from xnet status page & prunes empty groups)
        const deletedMonitorIds = [];
        for (const monitorId of monitorIdSet) {
            const exists = await R.getCell(
                "SELECT id FROM monitor WHERE id = ? AND user_id = ?",
                [monitorId, userId]
            );
            if (!exists) continue;

            try {
                await MonitorOrchestrator.deleteMonitorOrchestrated(monitorId, userId, { deleteChildren: false });
                deletedMonitorIds.push(monitorId);
            } catch (err) {
                log.warn("test-data", `Failed to delete test monitor ${monitorId}: ${err.message}`);
            }
        }

        // 3. Ensure any empty groups left on default status page (`xnet`) are cleaned up
        let deletedEmptyGroups = 0;
        const xnetSp = await R.findOne("status_page", " slug = ? ", [StatusPageService.DEFAULT_STATUS_PAGE_SLUG]);
        if (xnetSp) {
            const cleanup = await StatusPageService.cleanupEmptyGroupsOnStatusPage(xnetSp.id, { deleteAllEmpty: true });
            deletedEmptyGroups = cleanup.deletedGroups;
        }

        // 4. Remove the TEST-DATA tag itself if no monitors remain tagged with it
        if (testTagId) {
            const remainingTagRefs = await R.getCell(
                "SELECT COUNT(*) FROM monitor_tag WHERE tag_id = ?",
                [testTagId]
            );
            if (Number(remainingTagRefs) === 0) {
                await R.exec("DELETE FROM tag WHERE id = ?", [testTagId]);
            }
        }

        apicache.clear();
        log.info(
            "test-data",
            `Cleared test data: deletedAssets=${deletedAssets}, deletedMonitors=${deletedMonitorIds.length}, deletedEmptyGroups=${deletedEmptyGroups}`
        );

        return {
            deletedAssets,
            deletedMonitors: deletedMonitorIds.length,
            deletedMonitorIds,
            deletedEmptyGroups,
        };
    }
}

TestDataService.TEST_DATA_TAG = TEST_DATA_TAG;
TestDataService.TEST_FIXTURES = TEST_FIXTURES;
TestDataService.isTestDataAsset = isTestDataAsset;

module.exports = TestDataService;
