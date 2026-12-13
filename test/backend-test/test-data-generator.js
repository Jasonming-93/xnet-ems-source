const { describe, test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const { R } = require("redbean-node");
const TestDB = require("../mock-testdb");
const InventoryAssetService = require("../../server/services/InventoryAssetService");
const StatusPageService = require("../../server/services/StatusPageService");
const RegionTagService = require("../../server/services/RegionTagService");
const TestDataService = require("../../server/services/TestDataService");
const { UptimeKumaServer } = require("../../server/uptime-kuma-server");
const { inventorySocketHandler } = require("../../server/socket-handlers/inventory-socket-handler");

const TEST_DIR = "./data/test-data-generator";
const testDb = new TestDB(TEST_DIR);

async function seedUser() {
    let user = await R.findOne("user", " username = ? ", ["admin"]);
    if (!user) {
        user = R.dispense("user");
        user.username = "admin";
        user.password = "hash";
        user.active = 1;
        await R.store(user);
    }
    return user.id;
}

async function seedLegacyUntaggedRealBrooksideAssetAndMonitor(userId) {
    // Insert directly via SQL to simulate a pre-existing real asset & monitor WITHOUT any region tag
    const mon = R.dispense("monitor");
    mon.user_id = userId;
    mon.type = "ping";
    mon.name = "Brookside 172.16.11.41";
    mon.hostname = "172.16.11.41";
    mon.url = "http://172.16.11.41";
    mon.interval = 60;
    mon.retryInterval = 60;
    mon.maxretries = 2;
    mon.timeout = 10;
    mon.resendInterval = 0;
    mon.active = 1;
    await R.store(mon);

    await R.exec(
        "INSERT INTO monitor_assets (monitor_id, lat, lng, role, mac_address, district) VALUES (?, ?, ?, ?, ?, ?)",
        [mon.id, -1.2921, 36.8219, "standard", "00:11:22:33:44:41", "Brookside"]
    );

    const inserted = await R.knex("inventory_assets").insert({
        asset_code: "172.16.11.41",
        mac_address: "00:11:22:33:44:41",
        device_type: "standard",
        lifecycle_state: "deployed",
        warehouse_location: "Brookside",
        latitude: -1.2921,
        longitude: 36.8219,
        current_monitor_id: mon.id,
        tags_json: null,
        custom_json: JSON.stringify({ region: "Brookside", last_known_ip: "172.16.11.41", tag_ids: [] }),
    });
    const realAssetId = Array.isArray(inserted) ? Number(inserted[0]) : Number(inserted);

    await StatusPageService.syncDeployedMonitorToDefaultStatusPage(mon.id);
    return { realAssetId, realMonitorId: mon.id };
}

function createMockSocket(userId) {
    const handlers = {};
    const startedMonitorIds = [];
    const socket = {
        userID: userId,
        handshake: { address: "127.0.0.1" },
        on(event, fn) {
            handlers[event] = fn;
        },
    };
    const io = {
        to() {
            return { emit() {} };
        },
    };
    const mockServer = {
        async sendMonitorList() {},
        async sendUpdateMonitorIntoList() {},
        async sendDeleteMonitorFromList() {},
    };
    inventorySocketHandler(socket, mockServer, io, {
        checkLogin(s) {
            if (!s.userID) throw new Error("You are not logged in.");
        },
        async startMonitor(_uid, monitorId) {
            startedMonitorIds.push(monitorId);
        },
    });
    return {
        startedMonitorIds,
        call(event, payload) {
            if (payload === undefined) {
                return new Promise((resolve) => handlers[event](resolve));
            }
            return new Promise((resolve) => handlers[event](payload, resolve));
        },
    };
}

async function getMonitorTagNames(monitorId) {
    const rows = await R.getCol(
        `SELECT t.name
         FROM monitor_tag mt
         JOIN tag t ON t.id = mt.tag_id
         WHERE mt.monitor_id = ?
         ORDER BY t.name ASC`,
        [monitorId]
    );
    return rows;
}

describe("Region Auto-Tags, Single Status Page (X NET), & Test Data Generate/Clear", () => {
    let userId;
    let savedServerInstance;

    before(async () => {
        fs.rmSync(TEST_DIR, { recursive: true, force: true });
        await testDb.create();
        userId = await seedUser();
        savedServerInstance = UptimeKumaServer.instance;
        if (!UptimeKumaServer.instance) {
            UptimeKumaServer.instance = { monitorList: {} };
        }
    });

    after(async () => {
        UptimeKumaServer.instance = savedServerInstance;
        await testDb.destroy();
    });

    test("1) enforces authentication on generateTestData and clearTestData", async () => {
        const unauthSock = createMockSocket(null);
        const genRes = await unauthSock.call("generateTestData");
        assert.strictEqual(genRes.ok, false);
        assert.match(genRes.msg, /not logged in/i);

        const clrRes = await unauthSock.call("clearTestData");
        assert.strictEqual(clrRes.ok, false);
        assert.match(clrRes.msg, /not logged in/i);
    });

    test("2) backfills Brookside tag on pre-existing real asset/monitor and swaps region tag cleanly on region change", async () => {
        const { realAssetId, realMonitorId } = await seedLegacyUntaggedRealBrooksideAssetAndMonitor(userId);

        // Before backfill: real monitor has 0 tags
        assert.deepStrictEqual(await getMonitorTagNames(realMonitorId), []);

        // Startup backfill adds Brookside tag onto BOTH real asset and deployed monitor
        const backfill = await RegionTagService.syncAllExistingAssetRegionTags();
        assert.ok(backfill.updated >= 1);
        assert.deepStrictEqual(await getMonitorTagNames(realMonitorId), ["Brookside"]);

        // Seed a manually created non-inventory monitor (must NOT be renamed by inventory backfill)
        const manualMon = R.dispense("monitor");
        manualMon.user_id = userId;
        manualMon.type = "ping";
        manualMon.name = "Google DNS";
        manualMon.hostname = "8.8.8.8";
        manualMon.interval = 60;
        manualMon.active = 1;
        await R.store(manualMon);

        // Startup IP-name backfill renames inventory-linked real .41 from "Brookside 172.16.11.41" -> "172.16.11.41"
        // while keeping manually created non-inventory "Google DNS" completely untouched
        const nameRes = await StatusPageService.normalizeDeployedInventoryMonitorNames();
        assert.strictEqual(nameRes.renamed, 1);
        assert.strictEqual(await R.getCell("SELECT name FROM monitor WHERE id = ?", [realMonitorId]), "172.16.11.41");
        assert.strictEqual(await R.getCell("SELECT name FROM monitor WHERE id = ?", [manualMon.id]), "Google DNS");
        // Clean up temporary manual monitor so test #3 counts stay focused
        await R.exec("DELETE FROM monitor WHERE id = ?", [manualMon.id]);

        const assetAfterBackfill = await InventoryAssetService.getAsset(realAssetId);
        const cfgAfter = JSON.parse(assetAfterBackfill.custom_json);
        assert.strictEqual(cfgAfter.auto_region_tag_name, "Brookside");
        assert.ok(cfgAfter.tag_ids.length === 1);

        // Changing region Brookside -> ATHI RIVER removes old Brookside tag and applies ATHI RIVER
        await InventoryAssetService.updateAsset(realAssetId, { warehouse_location: "ATHI RIVER" }, String(userId));
        assert.deepStrictEqual(await getMonitorTagNames(realMonitorId), ["ATHI RIVER"]);

        // Change back to Brookside so real .41 is in Brookside for test #3
        await InventoryAssetService.updateAsset(realAssetId, { warehouse_location: "Brookside" }, String(userId));
        await StatusPageService.syncDeployedMonitorToDefaultStatusPage(realMonitorId);
        assert.deepStrictEqual(await getMonitorTagNames(realMonitorId), ["Brookside"]);
    });

    test("3) single X NET status page only, 5-region 12-device idempotent generate with region+TEST-DATA tags, and legacy test-north/test-south cleanup on clear", async () => {
        // Verify ensureGroupStatusPageAndTag no longer creates standalone status pages
        const dummyGroup = R.dispense("monitor");
        dummyGroup.user_id = userId;
        dummyGroup.type = "group";
        dummyGroup.name = "Brookside";
        dummyGroup.active = 1;
        await R.store(dummyGroup);
        const createdSlug = await StatusPageService.ensureGroupStatusPageAndTag(dummyGroup);
        assert.strictEqual(createdSlug, null);
        // Clean up temporary dummyGroup so test assertions stay focused on assets
        await R.exec("DELETE FROM monitor WHERE id = ?", [dummyGroup.id]);

        const realAsset = await R.getRow("SELECT * FROM inventory_assets WHERE mac_address = ?", ["00:11:22:33:44:41"]);
        const realAssetId = realAsset.id;
        const realMonitorId = realAsset.current_monitor_id;

        const sock = createMockSocket(userId);

        // Generate 27 test devices (12 ONUs + 15 PPPoE customers, 3 per region) across 5 regions
        const gen1 = await sock.call("generateTestData");
        assert.strictEqual(gen1.ok, true);
        assert.strictEqual(gen1.data.createdAssets, 27);
        assert.strictEqual(gen1.data.onuFixtures, 12);
        assert.strictEqual(gen1.data.pppoeFixtures, 15);
        assert.strictEqual(gen1.data.createdGroups, 0);
        assert.strictEqual(gen1.data.deployedMonitors, 27);
        assert.strictEqual(gen1.data.skippedCount, 0);
        assert.strictEqual(sock.startedMonitorIds.length, 27);

        // Verify ONLY 1 status page exists: `xnet` (NO test-north / test-south standalone status pages!)
        const allStatusPages = await R.getCol("SELECT slug FROM status_page ORDER BY slug ASC");
        assert.deepStrictEqual(allStatusPages, ["xnet"]);

        // Verify 0 test Group Monitors were created
        const groupMonitors = await R.getAll("SELECT id, name FROM monitor WHERE type = 'group'");
        assert.strictEqual(groupMonitors.length, 0);

        // Verify all 27 test monitors (12 ONU + 15 PPPoE) have distinct non-overlapping Nairobi coords and proper names/tags/SNs
        const testMonitors = await R.getAll(
            `SELECT m.*, ma.lat, ma.lng, ma.district, ma.role, ma.pppoe_username, ia.serial_number
             FROM monitor m
             JOIN monitor_assets ma ON ma.monitor_id = m.id
             LEFT JOIN inventory_assets ia ON ia.current_monitor_id = m.id
             WHERE m.id != ? AND m.type != 'group'
             ORDER BY m.id ASC`,
            [realMonitorId]
        );
        assert.strictEqual(testMonitors.length, 27);

        const onuTestMonitors = testMonitors.filter((m) => m.role !== "pppoe_customer");
        const pppoeTestMonitors = testMonitors.filter((m) => m.role === "pppoe_customer");
        assert.strictEqual(onuTestMonitors.length, 12);
        assert.strictEqual(pppoeTestMonitors.length, 15);

        // Startup IP-name normalization must leave PPPoE customer monitor names as usernames (NOT IP)
        const normCheck = await StatusPageService.normalizeDeployedInventoryMonitorNames();
        assert.strictEqual(normCheck.renamed, 0);

        for (let i = 0; i < testMonitors.length; i++) {
            const m = testMonitors[i];
            const tagNames = await getMonitorTagNames(m.id);
            assert.ok(tagNames.includes("TEST-DATA"), `Expected TEST-DATA tag on ${m.name}, got ${tagNames}`);
            assert.ok(tagNames.includes(m.district), `Expected region tag '${m.district}' on ${m.name}, got ${tagNames}`);

            if (m.role === "pppoe_customer") {
                assert.strictEqual(m.type, "push", `Expected push monitor for PPPoE ${m.name}`);
                assert.strictEqual(m.name, m.pppoe_username, `Expected username for PPPoE monitor, got ${m.name}`);
                assert.match(m.name, /^test-/);
                assert.match(m.hostname, /^192\.168\.185\./);
                assert.match(String(m.serial_number || ""), /^TESTSN-[A-Z-]+-0[1-3]$/, `Expected TESTSN-* on ${m.name}, got ${m.serial_number}`);
                assert.ok(tagNames.includes("PPPoE"), `Expected PPPoE tag on ${m.name}, got ${tagNames}`);
                const latestBeat = await R.getRow(
                    "SELECT status FROM heartbeat WHERE monitor_id = ? ORDER BY time DESC LIMIT 1",
                    [m.id]
                );
                assert.strictEqual(Number(latestBeat?.status), 1, `Expected initial UP heartbeat for PPPoE ${m.name}`);
            } else {
                assert.strictEqual(m.name, m.hostname, `Expected IP-only monitor name '${m.hostname}', got '${m.name}'`);
            }

            for (let j = i + 1; j < testMonitors.length; j++) {
                const other = testMonitors[j];
                const dist = Math.hypot(m.lat - other.lat, m.lng - other.lng);
                assert.ok(dist > 0.001, `Expected non-overlapping coords between ${m.name} and ${other.name} (dist=${dist})`);
            }
        }

        // Verify each of the 5 regions has exactly 3 PPPoE test customers
        const pppoeCountsByRegion = {};
        for (const m of pppoeTestMonitors) {
            pppoeCountsByRegion[m.district] = (pppoeCountsByRegion[m.district] || 0) + 1;
        }
        assert.deepStrictEqual(pppoeCountsByRegion, {
            "Brookside": 3,
            "ATHI RIVER": 3,
            "KAWANGWARE": 3,
            "TEST-NORTH": 3,
            "TEST-SOUTH": 3,
        });

        // Verify status page `xnet` has all 5 region groups
        const xnet = await R.findOne("status_page", " slug = ? ", ["xnet"]);
        let groups = await R.getAll(
            "SELECT id, name FROM `group` WHERE status_page_id = ? ORDER BY name ASC",
            [xnet.id]
        );
        assert.deepStrictEqual(
            groups.map((g) => g.name).sort(),
            ["ATHI RIVER", "Brookside", "KAWANGWARE", "TEST-NORTH", "TEST-SOUTH"]
        );

        // Idempotent second generation
        const gen2 = await sock.call("generateTestData");
        assert.strictEqual(gen2.ok, true);
        assert.strictEqual(gen2.data.createdAssets, 0);
        assert.strictEqual(gen2.data.deployedMonitors, 0);
        assert.strictEqual(gen2.data.skippedCount, 27);

        // Simulate legacy standalone status pages `test-north` and `test-south` from an earlier deploy
        for (const legacySlug of ["test-north", "test-south"]) {
            const sp = R.dispense("status_page");
            sp.slug = legacySlug;
            sp.title = legacySlug.toUpperCase();
            sp.description = "__xnet_auto_generated__";
            sp.theme = "auto";
            sp.icon = "";
            sp.published = true;
            sp.autoRefreshInterval = 300;
            await R.store(sp);
        }
        assert.deepStrictEqual(
            await R.getCol("SELECT slug FROM status_page ORDER BY slug ASC"),
            ["test-north", "test-south", "xnet"]
        );

        // Clear test data -> removes all 27 test devices (12 ONUs + 15 PPPoE), legacy test-north/test-south status pages, empty groups; preserves real Brookside .41 + Brookside tag
        const clr = await sock.call("clearTestData");
        assert.strictEqual(clr.ok, true);
        assert.strictEqual(clr.data.deletedAssets, 27);
        assert.strictEqual(clr.data.deletedMonitors, 27);
        assert.strictEqual(clr.data.deletedLegacyStatusPages, 2);

        // Only X NET status page remains (test-north / test-south are gone)
        assert.deepStrictEqual(await R.getCol("SELECT slug FROM status_page ORDER BY slug ASC"), ["xnet"]);

        // Only real Brookside .41 remains with IP-only name '172.16.11.41' and its Brookside tag intact
        const remainingAssets = await R.getAll("SELECT * FROM inventory_assets");
        assert.strictEqual(remainingAssets.length, 1);
        assert.strictEqual(remainingAssets[0].id, realAssetId);
        assert.strictEqual(await R.getCell("SELECT name FROM monitor WHERE id = ?", [realMonitorId]), "172.16.11.41");
        assert.deepStrictEqual(await getMonitorTagNames(realMonitorId), ["Brookside"]);

        // Status page `xnet` has ONLY Brookside group with real .41 monitor
        groups = await R.getAll(
            "SELECT id, name FROM `group` WHERE status_page_id = ? ORDER BY name ASC",
            [xnet.id]
        );
        assert.deepStrictEqual(groups.map((g) => g.name), ["Brookside"]);
        const brooksideMonIds = await R.getCol(
            "SELECT monitor_id FROM monitor_group WHERE group_id = ?",
            [groups[0].id]
        );
        assert.deepStrictEqual(brooksideMonIds.map(Number), [realMonitorId]);
    });
});
