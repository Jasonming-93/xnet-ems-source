/**
 * TestDataService.js
 * ============================================================
 * X-NET EMS — One-Click Test Data Generator & Cleaner
 *
 * Generates 12 idempotent demo assets across 5 Nairobi-area regions
 * (Brookside, ATHI RIVER, KAWANGWARE, TEST-NORTH, TEST-SOUTH), tagged with
 * `TEST-DATA`, with distinct non-overlapping coordinates per device, and
 * auto-deploys them as Ping monitors using the existing InventoryDeployPreset
 * rules so GeoMap multi-markers and Status Page multi-region groups are
 * immediately visible.
 *
 * Also manages test-only Group Monitors for TEST-NORTH and TEST-SOUTH (tagged
 * with `TEST-DATA`), and deletes them along with all `TEST-DATA` assets,
 * monitors, and empty status-page groups on clear — leaving all real assets
 * and real region groups untouched.
 */

const { R } = require("redbean-node");
const { log } = require("../../src/util");
const apicache = require("../modules/apicache");
const InventoryAssetService = require("./InventoryAssetService");
const StatusPageService = require("./StatusPageService");
const RegionTagService = require("./RegionTagService");
const PppoeCustomerService = require("./PppoeCustomerService");
const MonitorOrchestrator = require("../core/orchestrator/MonitorOrchestrator");
const {
    extractPhysicalAssetData,
    insertMonitorAsset,
} = require("../service/MonitorAssetsService");

const TEST_DATA_TAG = "TEST-DATA";
const TEST_DATA_TAG_COLOR = "#F59E0B";
const TEST_ONLY_REGIONS = Object.freeze(["TEST-NORTH", "TEST-SOUTH"]);
const LEGACY_TEST_STATUS_PAGE_SLUGS = Object.freeze(["test-north", "test-south"]);

const TEST_FIXTURES = Object.freeze([
    // Brookside (Westlands / Brookside Drive, Nairobi) — intentionally avoids .41 real device; spaced ~400-600m apart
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
        latitude: -1.2646,
        longitude: 36.8035,
        device_type: "standard",
        device_model: "HG8310M-TEST",
    },
    {
        region: "Brookside",
        ip: "172.16.11.100",
        mac: "AA:BB:CC:11:01:00",
        latitude: -1.2585,
        longitude: 36.7931,
        device_type: "standard",
        device_model: "HG8310M-TEST",
    },
    // ATHI RIVER (Mavoko / Athi River, SE of Nairobi) — spaced ~500-700m apart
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
        latitude: -1.4518,
        longitude: 36.9841,
        device_type: "standard",
        device_model: "HG8310M-TEST",
    },
    {
        region: "ATHI RIVER",
        ip: "172.16.10.5",
        mac: "AA:BB:CC:10:00:05",
        latitude: -1.4615,
        longitude: 36.9729,
        device_type: "standard",
        device_model: "HG8310M-TEST",
    },
    // KAWANGWARE (Western Nairobi) — spaced ~700m apart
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
        latitude: -1.2882,
        longitude: 36.7484,
        device_type: "standard",
        device_model: "HG8310M-TEST",
    },
    // TEST-NORTH (Northern Nairobi — Kasarani / Roysambu / Kiambu Rd area, spaced ~900m apart)
    {
        region: "TEST-NORTH",
        ip: "172.16.21.10",
        mac: "AA:BB:CC:21:00:10",
        latitude: -1.2045,
        longitude: 36.8420,
        device_type: "standard",
        device_model: "HG8310M-TEST",
    },
    {
        region: "TEST-NORTH",
        ip: "172.16.21.11",
        mac: "AA:BB:CC:21:00:11",
        latitude: -1.1988,
        longitude: 36.8495,
        device_type: "standard",
        device_model: "HG8310M-TEST",
    },
    // TEST-SOUTH (Southern Nairobi — Lang'ata / Ongata Rongai area, spaced ~1km apart)
    {
        region: "TEST-SOUTH",
        ip: "172.16.22.10",
        mac: "AA:BB:CC:22:00:10",
        latitude: -1.3642,
        longitude: 36.7765,
        device_type: "standard",
        device_model: "HG8310M-TEST",
    },
    {
        region: "TEST-SOUTH",
        ip: "172.16.22.11",
        mac: "AA:BB:CC:22:00:11",
        latitude: -1.3708,
        longitude: 36.7838,
        device_type: "standard",
        device_model: "HG8310M-TEST",
    },
]);

// 15 PPPoE test customers (3 per region across all 5 regions), using PPPoE pool 192.168.185.x
// with offset host ranges and non-overlapping Nairobi-area coordinates distinct from ONU points.
const TEST_PPPOE_FIXTURES = Object.freeze([
    // Brookside (192.168.185.11 - .13)
    {
        region: "Brookside",
        username: "test-brookside-01",
        sn: "TESTSN-BROOKSIDE-01",
        ip: "192.168.185.11",
        mac: "AA:BB:CC:B1:01:01",
        profile: "20Mbps",
        service: "pppoe-brookside",
        uptime: "2d05:14:22",
        latitude: -1.2602,
        longitude: 36.8012,
    },
    {
        region: "Brookside",
        username: "test-brookside-02",
        sn: "TESTSN-BROOKSIDE-02",
        ip: "192.168.185.12",
        mac: "AA:BB:CC:B1:01:02",
        profile: "50Mbps",
        service: "pppoe-brookside",
        uptime: "18:40:09",
        latitude: -1.2634,
        longitude: 36.7958,
    },
    {
        region: "Brookside",
        username: "test-brookside-03",
        sn: "TESTSN-BROOKSIDE-03",
        ip: "192.168.185.13",
        mac: "AA:BB:CC:B1:01:03",
        profile: "100Mbps",
        service: "pppoe-brookside",
        uptime: "5d11:03:45",
        latitude: -1.2569,
        longitude: 36.7995,
    },
    // ATHI RIVER (192.168.185.41 - .43)
    {
        region: "ATHI RIVER",
        username: "test-athi-river-01",
        sn: "TESTSN-ATHI-RIVER-01",
        ip: "192.168.185.41",
        mac: "AA:BB:CC:B2:01:01",
        profile: "20Mbps",
        service: "pppoe-athi-river",
        uptime: "1d12:30:11",
        latitude: -1.4541,
        longitude: 36.9815,
    },
    {
        region: "ATHI RIVER",
        username: "test-athi-river-02",
        sn: "TESTSN-ATHI-RIVER-02",
        ip: "192.168.185.42",
        mac: "AA:BB:CC:B2:01:02",
        profile: "30Mbps",
        service: "pppoe-athi-river",
        uptime: "09:15:48",
        latitude: -1.4589,
        longitude: 36.9756,
    },
    {
        region: "ATHI RIVER",
        username: "test-athi-river-03",
        sn: "TESTSN-ATHI-RIVER-03",
        ip: "192.168.185.43",
        mac: "AA:BB:CC:B2:01:03",
        profile: "50Mbps",
        service: "pppoe-athi-river",
        uptime: "3d07:52:19",
        latitude: -1.4495,
        longitude: 36.9792,
    },
    // KAWANGWARE (192.168.185.71 - .73)
    {
        region: "KAWANGWARE",
        username: "test-kawangware-01",
        sn: "TESTSN-KAWANGWARE-01",
        ip: "192.168.185.71",
        mac: "AA:BB:CC:B3:01:01",
        profile: "15Mbps",
        service: "pppoe-kawangware",
        uptime: "4d02:19:03",
        latitude: -1.2814,
        longitude: 36.7462,
    },
    {
        region: "KAWANGWARE",
        username: "test-kawangware-02",
        sn: "TESTSN-KAWANGWARE-02",
        ip: "192.168.185.72",
        mac: "AA:BB:CC:B3:01:02",
        profile: "20Mbps",
        service: "pppoe-kawangware",
        uptime: "14:22:37",
        latitude: -1.2861,
        longitude: 36.7405,
    },
    {
        region: "KAWANGWARE",
        username: "test-kawangware-03",
        sn: "TESTSN-KAWANGWARE-03",
        ip: "192.168.185.73",
        mac: "AA:BB:CC:B3:01:03",
        profile: "50Mbps",
        service: "pppoe-kawangware",
        uptime: "6d00:41:50",
        latitude: -1.2904,
        longitude: 36.7449,
    },
    // TEST-NORTH (192.168.185.101 - .103)
    {
        region: "TEST-NORTH",
        username: "test-north-01",
        sn: "TESTSN-NORTH-01",
        ip: "192.168.185.101",
        mac: "AA:BB:CC:B4:01:01",
        profile: "20Mbps",
        service: "pppoe-test-north",
        uptime: "1d08:05:12",
        latitude: -1.2016,
        longitude: 36.8462,
    },
    {
        region: "TEST-NORTH",
        username: "test-north-02",
        sn: "TESTSN-NORTH-02",
        ip: "192.168.185.102",
        mac: "AA:BB:CC:B4:01:02",
        profile: "50Mbps",
        service: "pppoe-test-north",
        uptime: "22:11:30",
        latitude: -1.2072,
        longitude: 36.8384,
    },
    {
        region: "TEST-NORTH",
        username: "test-north-03",
        sn: "TESTSN-NORTH-03",
        ip: "192.168.185.103",
        mac: "AA:BB:CC:B4:01:03",
        profile: "100Mbps",
        service: "pppoe-test-north",
        uptime: "3d19:44:08",
        latitude: -1.1959,
        longitude: 36.8441,
    },
    // TEST-SOUTH (192.168.185.131 - .133)
    {
        region: "TEST-SOUTH",
        username: "test-south-01",
        sn: "TESTSN-SOUTH-01",
        ip: "192.168.185.131",
        mac: "AA:BB:CC:B5:01:01",
        profile: "20Mbps",
        service: "pppoe-test-south",
        uptime: "2d16:28:40",
        latitude: -1.3614,
        longitude: 36.7804,
    },
    {
        region: "TEST-SOUTH",
        username: "test-south-02",
        sn: "TESTSN-SOUTH-02",
        ip: "192.168.185.132",
        mac: "AA:BB:CC:B5:01:02",
        profile: "30Mbps",
        service: "pppoe-test-south",
        uptime: "11:09:55",
        latitude: -1.3676,
        longitude: 36.7732,
    },
    {
        region: "TEST-SOUTH",
        username: "test-south-03",
        sn: "TESTSN-SOUTH-03",
        ip: "192.168.185.133",
        mac: "AA:BB:CC:B5:01:03",
        profile: "50Mbps",
        service: "pppoe-test-south",
        uptime: "7d03:17:29",
        latitude: -1.3735,
        longitude: 36.7798,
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

async function deleteLegacyTestStatusPages() {
    let deletedCount = 0;
    for (const slug of LEGACY_TEST_STATUS_PAGE_SLUGS) {
        const spRows = await R.getAll(
            "SELECT id, slug FROM status_page WHERE LOWER(slug) = ?",
            [slug]
        );
        for (const sp of spRows) {
            await R.exec(
                "DELETE FROM monitor_group WHERE group_id IN (SELECT id FROM `group` WHERE status_page_id = ?)",
                [sp.id]
            );
            await R.exec("DELETE FROM incident WHERE status_page_id = ?", [sp.id]);
            await R.exec("DELETE FROM status_page_cname WHERE status_page_id = ?", [sp.id]);
            await R.exec("DELETE FROM `group` WHERE status_page_id = ?", [sp.id]);
            await R.exec("DELETE FROM status_page WHERE id = ?", [sp.id]);
            deletedCount++;
            log.info("test-data", `Deleted legacy standalone test StatusPage slug='${sp.slug}' (id=${sp.id})`);
        }
    }
    return deletedCount;
}

class TestDataService {
    /**
     * Idempotently generate 12 test assets across 5 regions (Brookside, ATHI RIVER,
     * KAWANGWARE, TEST-NORTH, TEST-SOUTH), tag them with their Region tag + TEST-DATA,
     * and auto-deploy them via InventoryDeployPreset so GeoMap and the single Status Page
     * (`X NET` / `xnet`) immediately display multi-point / 5-region data.
     *
     * Never creates standalone per-region status pages or test-only Group Monitors.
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
            const regionTag = await RegionTagService.ensureRegionTag(spec.region);
            const expectedTagIds = regionTag ? [regionTag.id, tag.id] : [tag.id];
            const expectedTagNames = regionTag ? [regionTag.name, TEST_DATA_TAG] : [TEST_DATA_TAG];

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
                        tags_json: expectedTagNames,
                        custom_json: {
                            monitor_type: "ping",
                            hostname: spec.ip,
                            last_known_ip: spec.ip,
                            region: spec.region,
                            tag_ids: expectedTagIds,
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
                // Ensure existing fixture carries both Region tag + TEST-DATA tag & coordinates (idempotent repair)
                const existingCfg = safeParseJson(assetObj.custom_json, {});
                const existingTags = safeParseJson(assetObj.tags_json, []);
                const nextTags = Array.isArray(existingTags) ? [...existingTags] : [];
                for (const tName of expectedTagNames) {
                    if (!nextTags.some((t) => String(t).trim().toLowerCase() === tName.toLowerCase())) {
                        nextTags.push(tName);
                    }
                }
                const nextTagIds = Array.isArray(existingCfg.tag_ids) ? [...existingCfg.tag_ids] : [];
                for (const tId of expectedTagIds) {
                    if (!nextTagIds.some((id) => Number(id) === Number(tId))) {
                        nextTagIds.push(tId);
                    }
                }
                const needsUpdate =
                    !isTestDataAsset(assetObj, tag.id) ||
                    (regionTag && !nextTagIds.some((id) => Number(id) === Number(regionTag.id))) ||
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
                } else {
                    await RegionTagService.syncAssetRegionTag(assetObj.id);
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
                await R.exec("UPDATE monitor SET name = ? WHERE id = ? AND name != ?", [spec.ip, existingMonitorId, spec.ip]);
                await attachMonitorTag(tag.id, existingMonitorId);
                if (regionTag) {
                    await attachMonitorTag(regionTag.id, existingMonitorId);
                }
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
            if (regionTag) {
                await attachMonitorTag(regionTag.id, monitorBean.id);
            }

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

        // Generate 15 test PPPoE customers (3 per region across all 5 regions),
        // tagged with TEST-DATA + PPPoE + Region, with initial UP heartbeat and coordinates.
        let pppoeCreated = 0;
        for (const pSpec of TEST_PPPOE_FIXTURES) {
            const res = await PppoeCustomerService.upsertPppoeCustomer(
                {
                    region: pSpec.region,
                    username: pSpec.username,
                    sn: pSpec.sn,
                    ip: pSpec.ip,
                    mac: pSpec.mac,
                    profile: pSpec.profile,
                    service: pSpec.service,
                    uptime: pSpec.uptime,
                    latitude: pSpec.latitude,
                    longitude: pSpec.longitude,
                    online: true,
                    notes: "Auto-generated PPPoE test fixture (TEST-DATA)",
                },
                {
                    userId,
                    io: options.io || null,
                    startMonitor: options.startMonitor || null,
                    extraTagNames: [TEST_DATA_TAG],
                    extraTagIds: [tag.id],
                    testDataTag: TEST_DATA_TAG,
                    vendor: "X-NET Demo",
                }
            );
            assetIds.push(res.assetId);
            if (res.monitorId) {
                monitorIds.push(res.monitorId);
            }
            if (res.created) {
                createdAssets++;
                pppoeCreated++;
            }
            if (res.monitorCreated) {
                deployedMonitors++;
            } else {
                skippedCount++;
            }
        }

        const totalFixtures = TEST_FIXTURES.length + TEST_PPPOE_FIXTURES.length;
        apicache.clear();
        log.info(
            "test-data",
            `Generated test data: fixtures=${totalFixtures} (onu=${TEST_FIXTURES.length}, pppoe=${TEST_PPPOE_FIXTURES.length}), createdAssets=${createdAssets}, deployedMonitors=${deployedMonitors}, skipped=${skippedCount}`
        );

        return {
            tag: TEST_DATA_TAG,
            tagId: tag.id,
            totalFixtures,
            onuFixtures: TEST_FIXTURES.length,
            pppoeFixtures: TEST_PPPOE_FIXTURES.length,
            pppoeCreated,
            createdAssets,
            createdGroups: 0,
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

        // Also locate any legacy TEST-NORTH / TEST-SOUTH Group Monitors left from earlier versions
        for (const regionName of TEST_ONLY_REGIONS) {
            const legacyGroupRows = await R.getAll(
                "SELECT id FROM monitor WHERE type = 'group' AND user_id = ? AND UPPER(TRIM(name)) = ?",
                [userId, regionName.toUpperCase()]
            );
            for (const row of legacyGroupRows) {
                monitorIdSet.add(Number(row.id));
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

        // 2. Delete linked & TEST-DATA-tagged monitors through MonitorOrchestrator:
        //    Delete leaf monitors first, then TEST-DATA-tagged region group monitors (TEST-NORTH / TEST-SOUTH).
        const leafMonitorIds = [];
        const groupMonitorIds = [];
        for (const monitorId of monitorIdSet) {
            const monRow = await R.getRow(
                "SELECT id, type FROM monitor WHERE id = ? AND user_id = ?",
                [monitorId, userId]
            );
            if (!monRow) continue;
            if (monRow.type === "group") {
                groupMonitorIds.push(Number(monRow.id));
            } else {
                leafMonitorIds.push(Number(monRow.id));
            }
        }

        const deletedMonitorIds = [];
        let deletedTestGroups = 0;
        for (const monitorId of leafMonitorIds) {
            try {
                await MonitorOrchestrator.deleteMonitorOrchestrated(monitorId, userId, { deleteChildren: false });
                deletedMonitorIds.push(monitorId);
            } catch (err) {
                log.warn("test-data", `Failed to delete test monitor ${monitorId}: ${err.message}`);
            }
        }
        for (const groupId of groupMonitorIds) {
            try {
                await MonitorOrchestrator.deleteMonitorOrchestrated(groupId, userId, { deleteChildren: false });
                deletedMonitorIds.push(groupId);
                deletedTestGroups++;
            } catch (err) {
                log.warn("test-data", `Failed to delete test region group ${groupId}: ${err.message}`);
            }
        }

        // 3. Delete legacy standalone test status pages (test-north / test-south) if any exist
        const deletedLegacyStatusPages = await deleteLegacyTestStatusPages();

        // 4. Ensure any empty groups left on default status page (`xnet`) are cleaned up
        let deletedEmptyGroups = 0;
        const xnetSp = await R.findOne("status_page", " slug = ? ", [StatusPageService.DEFAULT_STATUS_PAGE_SLUG]);
        if (xnetSp) {
            const cleanup = await StatusPageService.cleanupEmptyGroupsOnStatusPage(xnetSp.id, { deleteAllEmpty: true });
            deletedEmptyGroups = cleanup.deletedGroups;
        }

        // 5. Remove unused TEST-DATA, TEST-NORTH / TEST-SOUTH, and PPPoE tags if no monitors or assets reference them
        const candidateCleanupTagNames = [TEST_DATA_TAG, PppoeCustomerService.PPPOE_TAG_NAME, ...TEST_ONLY_REGIONS];
        for (const tagName of candidateCleanupTagNames) {
            const tRow = await R.getRow(
                "SELECT id, name FROM tag WHERE LOWER(TRIM(name)) = LOWER(?)",
                [tagName]
            );
            if (!tRow) continue;
            const monitorRefs = Number(await R.getCell("SELECT COUNT(*) FROM monitor_tag WHERE tag_id = ?", [tRow.id]));
            if (monitorRefs > 0) continue;
            const remainingAssets = await R.getAll("SELECT custom_json, tags_json FROM inventory_assets");
            const referencedByAsset = remainingAssets.some((a) => {
                const c = safeParseJson(a.custom_json, {});
                const tn = safeParseJson(a.tags_json, []);
                const inIds = Array.isArray(c.tag_ids) && c.tag_ids.some((id) => Number(id) === Number(tRow.id));
                const inNames = Array.isArray(tn) && tn.some((n) => String(n).trim().toLowerCase() === tRow.name.toLowerCase());
                return inIds || inNames;
            });
            if (!referencedByAsset) {
                await R.exec("DELETE FROM tag WHERE id = ?", [tRow.id]);
            }
        }

        apicache.clear();
        log.info(
            "test-data",
            `Cleared test data: deletedAssets=${deletedAssets}, deletedMonitors=${deletedMonitorIds.length}, deletedLegacyStatusPages=${deletedLegacyStatusPages}, deletedEmptyGroups=${deletedEmptyGroups}`
        );

        return {
            deletedAssets,
            deletedMonitors: leafMonitorIds.filter((id) => deletedMonitorIds.includes(id)).length,
            deletedTestGroups,
            deletedLegacyStatusPages,
            deletedMonitorIds,
            deletedEmptyGroups,
        };
    }
}

TestDataService.TEST_DATA_TAG = TEST_DATA_TAG;
TestDataService.TEST_ONLY_REGIONS = TEST_ONLY_REGIONS;
TestDataService.TEST_FIXTURES = TEST_FIXTURES;
TestDataService.TEST_PPPOE_FIXTURES = TEST_PPPOE_FIXTURES;
TestDataService.isTestDataAsset = isTestDataAsset;

module.exports = TestDataService;
