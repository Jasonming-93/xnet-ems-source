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

    test("2) generates 8 idempotent multi-region deployed test devices and clears only TEST-DATA leaving real Brookside .41 intact", async () => {
        const { realAssetId, realMonitorId } = await seedRealBrooksideAssetAndMonitor(userId);
        const sock = createMockSocket(userId);

        // First generation: creates 8 test assets + deploys 8 monitors
        const gen1 = await sock.call("generateTestData");
        assert.strictEqual(gen1.ok, true);
        assert.strictEqual(gen1.data.createdAssets, 8);
        assert.strictEqual(gen1.data.deployedMonitors, 8);
        assert.strictEqual(gen1.data.skippedCount, 0);
        assert.strictEqual(sock.startedMonitorIds.length, 8);

        // Verify total counts (1 real + 8 test = 9)
        const totalAssets = Number(await R.getCell("SELECT COUNT(*) FROM inventory_assets"));
        const totalMonitors = Number(await R.getCell("SELECT COUNT(*) FROM monitor"));
        assert.strictEqual(totalAssets, 9);
        assert.strictEqual(totalMonitors, 9);

        // Verify all 8 test monitors used InventoryDeployPreset defaults & have valid coordinates
        const testMonitors = await R.getAll(
            `SELECT m.*, ma.lat, ma.lng
             FROM monitor m
             JOIN monitor_assets ma ON ma.monitor_id = m.id
             WHERE m.id != ?
             ORDER BY m.id ASC`,
            [realMonitorId]
        );
        assert.strictEqual(testMonitors.length, 8);
        for (const m of testMonitors) {
            assert.strictEqual(m.type, "ping");
            assert.strictEqual(Number(m.interval), 60);
            assert.strictEqual(Number(m.maxretries), 2);
            assert.strictEqual(Number(m.timeout), 10);
            assert.strictEqual(Number(m.resend_interval), 0);
            assert.ok(m.lat < -1.0 && m.lat > -2.0, `Expected Nairobi lat for ${m.name}, got ${m.lat}`);
            assert.ok(m.lng > 36.0 && m.lng < 37.5, `Expected Nairobi lng for ${m.name}, got ${m.lng}`);
        }

        // Verify status page `xnet` has all 3 regions
        const xnet = await R.findOne("status_page", " slug = ? ", ["xnet"]);
        assert.ok(xnet);
        let groups = await R.getAll(
            "SELECT id, name FROM `group` WHERE status_page_id = ? ORDER BY name ASC",
            [xnet.id]
        );
        assert.deepStrictEqual(
            groups.map((g) => g.name).sort(),
            ["ATHI RIVER", "Brookside", "KAWANGWARE"]
        );

        // Second generation (idempotency check): 0 created, 0 deployed, 8 skipped
        const gen2 = await sock.call("generateTestData");
        assert.strictEqual(gen2.ok, true);
        assert.strictEqual(gen2.data.createdAssets, 0);
        assert.strictEqual(gen2.data.deployedMonitors, 0);
        assert.strictEqual(gen2.data.skippedCount, 8);
        assert.strictEqual(Number(await R.getCell("SELECT COUNT(*) FROM inventory_assets")), 9);
        assert.strictEqual(Number(await R.getCell("SELECT COUNT(*) FROM monitor")), 9);

        // Clear test data -> removes all 8 TEST-DATA assets & monitors, deletes empty ATHI RIVER & KAWANGWARE groups, keeps real Brookside .41
        const clr = await sock.call("clearTestData");
        assert.strictEqual(clr.ok, true);
        assert.strictEqual(clr.data.deletedAssets, 8);
        assert.strictEqual(clr.data.deletedMonitors, 8);

        const remainingAssets = await R.getAll("SELECT * FROM inventory_assets");
        assert.strictEqual(remainingAssets.length, 1);
        assert.strictEqual(remainingAssets[0].id, realAssetId);
        assert.strictEqual(remainingAssets[0].mac_address, "00:11:22:33:44:41");
        assert.strictEqual(remainingAssets[0].asset_code, "172.16.11.41");

        const remainingMonitors = await R.getAll("SELECT * FROM monitor");
        assert.strictEqual(remainingMonitors.length, 1);
        assert.strictEqual(remainingMonitors[0].id, realMonitorId);

        // Status page `xnet` should now ONLY have Brookside with the 1 real monitor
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
