const { describe, test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const { R } = require("redbean-node");
const TestDB = require("../mock-testdb");
const InventoryAssetService = require("../../server/services/InventoryAssetService");
const StatusPageService = require("../../server/services/StatusPageService");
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

async function seedRealBrooksideAssetAndMonitor(userId) {
    const realAsset = await InventoryAssetService.createAsset({
        asset_code: "172.16.11.41",
        mac_address: "00:11:22:33:44:41",
        warehouse_location: "Brookside",
        latitude: -1.2921,
        longitude: 36.8219,
        device_type: "standard",
    });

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

    await InventoryAssetService.bindMonitor(realAsset.id, mon.id, String(userId));
    await StatusPageService.syncDeployedMonitorToDefaultStatusPage(mon.id);

    return { realAssetId: realAsset.id, realMonitorId: mon.id };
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
        call(event) {
            return new Promise((resolve) => handlers[event](resolve));
        },
    };
}

describe("One-Click Test Data Generate & Clear (TEST-DATA isolated)", () => {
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

    test("2) generates 12 idempotent 5-region deployed test devices (unique non-overlapping coords) and clears only TEST-DATA + test groups leaving real Brookside .41 intact", async () => {
        const { realAssetId, realMonitorId } = await seedRealBrooksideAssetAndMonitor(userId);
        const sock = createMockSocket(userId);

        // First generation: creates 12 test assets across 5 regions + 2 test region groups (TEST-NORTH, TEST-SOUTH) + deploys 12 monitors
        const gen1 = await sock.call("generateTestData");
        assert.strictEqual(gen1.ok, true);
        assert.strictEqual(gen1.data.createdAssets, 12);
        assert.strictEqual(gen1.data.createdGroups, 2);
        assert.strictEqual(gen1.data.deployedMonitors, 12);
        assert.strictEqual(gen1.data.skippedCount, 0);
        assert.strictEqual(sock.startedMonitorIds.length, 12);

        // Verify total counts (1 real + 12 test assets = 13; 1 real + 12 test + 2 test groups = 15 monitors)
        const totalAssets = Number(await R.getCell("SELECT COUNT(*) FROM inventory_assets"));
        const totalLeafMonitors = Number(await R.getCell("SELECT COUNT(*) FROM monitor WHERE type != 'group'"));
        const testRegionGroups = await R.getAll("SELECT id, name FROM monitor WHERE type = 'group' ORDER BY name ASC");
        assert.strictEqual(totalAssets, 13);
        assert.strictEqual(totalLeafMonitors, 13);
        assert.deepStrictEqual(testRegionGroups.map((g) => g.name), ["TEST-NORTH", "TEST-SOUTH"]);

        // Verify all 12 test monitors used InventoryDeployPreset defaults & have distinct non-overlapping Nairobi coords
        const testMonitors = await R.getAll(
            `SELECT m.*, ma.lat, ma.lng
             FROM monitor m
             JOIN monitor_assets ma ON ma.monitor_id = m.id
             WHERE m.id != ? AND m.type != 'group'
             ORDER BY m.id ASC`,
            [realMonitorId]
        );
        assert.strictEqual(testMonitors.length, 12);
        for (let i = 0; i < testMonitors.length; i++) {
            const m = testMonitors[i];
            assert.strictEqual(m.type, "ping");
            assert.strictEqual(Number(m.interval), 60);
            assert.strictEqual(Number(m.maxretries), 2);
            assert.strictEqual(Number(m.timeout), 10);
            assert.strictEqual(Number(m.resend_interval), 0);
            assert.ok(m.lat < -1.1 && m.lat > -1.6, `Expected Nairobi-area lat for ${m.name}, got ${m.lat}`);
            assert.ok(m.lng > 36.6 && m.lng < 37.2, `Expected Nairobi-area lng for ${m.name}, got ${m.lng}`);
            for (let j = i + 1; j < testMonitors.length; j++) {
                const other = testMonitors[j];
                const dist = Math.hypot(m.lat - other.lat, m.lng - other.lng);
                assert.ok(dist > 0.002, `Expected non-overlapping coords between ${m.name} and ${other.name} (dist=${dist})`);
            }
        }

        // Verify status page `xnet` has all 5 regions
        const xnet = await R.findOne("status_page", " slug = ? ", ["xnet"]);
        assert.ok(xnet);
        let groups = await R.getAll(
            "SELECT id, name FROM `group` WHERE status_page_id = ? ORDER BY name ASC",
            [xnet.id]
        );
        assert.deepStrictEqual(
            groups.map((g) => g.name).sort(),
            ["ATHI RIVER", "Brookside", "KAWANGWARE", "TEST-NORTH", "TEST-SOUTH"]
        );

        // Second generation (idempotency check): 0 created, 0 deployed, 12 skipped
        const gen2 = await sock.call("generateTestData");
        assert.strictEqual(gen2.ok, true);
        assert.strictEqual(gen2.data.createdAssets, 0);
        assert.strictEqual(gen2.data.createdGroups, 0);
        assert.strictEqual(gen2.data.deployedMonitors, 0);
        assert.strictEqual(gen2.data.skippedCount, 12);
        assert.strictEqual(Number(await R.getCell("SELECT COUNT(*) FROM inventory_assets")), 13);
        assert.strictEqual(Number(await R.getCell("SELECT COUNT(*) FROM monitor WHERE type != 'group'")), 13);

        // Clear test data -> removes all 12 TEST-DATA assets, 12 test monitors, 2 test region groups, and 4 empty xnet groups; keeps real Brookside .41
        const clr = await sock.call("clearTestData");
        assert.strictEqual(clr.ok, true);
        assert.strictEqual(clr.data.deletedAssets, 12);
        assert.strictEqual(clr.data.deletedMonitors, 12);
        assert.strictEqual(clr.data.deletedTestGroups, 2);

        const remainingAssets = await R.getAll("SELECT * FROM inventory_assets");
        assert.strictEqual(remainingAssets.length, 1);
        assert.strictEqual(remainingAssets[0].id, realAssetId);
        assert.strictEqual(remainingAssets[0].mac_address, "00:11:22:33:44:41");
        assert.strictEqual(remainingAssets[0].asset_code, "172.16.11.41");

        const remainingMonitors = await R.getAll("SELECT * FROM monitor");
        assert.strictEqual(remainingMonitors.length, 1);
        assert.strictEqual(remainingMonitors[0].id, realMonitorId);

        // Status page `xnet` should now ONLY have Brookside with the 1 real monitor (TEST-NORTH, TEST-SOUTH, ATHI RIVER, KAWANGWARE all removed)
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
