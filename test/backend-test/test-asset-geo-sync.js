const { describe, test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const { R } = require("redbean-node");
const TestDB = require("../mock-testdb");
const InventoryAssetService = require("../../server/services/InventoryAssetService");
const InventoryCsvImporter = require("../../server/services/InventoryCsvImporter");
const { inventorySocketHandler } = require("../../server/socket-handlers/inventory-socket-handler");

const TEST_DIR = "./data/test-asset-geo-sync";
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

async function createMonitorWithAssets(userId, name, hostname, lat = null, lng = null) {
    const bean = R.dispense("monitor");
    bean.user_id = userId;
    bean.name = name;
    bean.type = "ping";
    bean.hostname = hostname;
    bean.url = `http://${hostname}`;
    bean.interval = 60;
    bean.maxretries = 2;
    bean.timeout = 10;
    bean.resendInterval = 0;
    bean.active = 1;
    await R.store(bean);

    await R.exec(
        "INSERT INTO monitor_assets (monitor_id, lat, lng, role) VALUES (?, ?, ?, ?)",
        [bean.id, lat, lng, "standard"]
    );
    return bean.id;
}

function createMockInventorySocket(userId) {
    const handlers = {};
    const emittedDeltas = [];
    const updatedMonitors = [];
    const socket = {
        userID: userId,
        actorUserId: userId,
        actorRole: "admin",
        handshake: { address: "127.0.0.1" },
        on(event, fn) {
            handlers[event] = fn;
        },
    };
    const io = {
        to() {
            return {
                emit(event, payload) {
                    if (event === "monitorPositionDelta") {
                        emittedDeltas.push(payload);
                    }
                },
            };
        },
    };
    const mockServer = {
        async sendUpdateMonitorIntoList(_sock, monitorId) {
            updatedMonitors.push(monitorId);
        },
        async sendDeleteMonitorFromList() {},
    };
    inventorySocketHandler(socket, mockServer, io, {
        checkLogin(s) {
            if (!s.userID) throw new Error("You are not logged in.");
        },
    });
    return {
        emittedDeltas,
        updatedMonitors,
        call(event, payload) {
            return new Promise((resolve) => handlers[event](payload, resolve));
        },
    };
}

describe("Asset Coordinates Migration, CSV Import & Deployed Monitor Geo Sync", () => {
    let userId;

    before(async () => {
        fs.rmSync(TEST_DIR, { recursive: true, force: true });
        await testDb.create();
        userId = await seedUser();
    });

    after(async () => {
        await testDb.destroy();
    });

    test("1) inventory_assets has latitude and longitude columns and persists valid coords", async () => {
        const hasLat = await R.knex.schema.hasColumn("inventory_assets", "latitude");
        const hasLng = await R.knex.schema.hasColumn("inventory_assets", "longitude");
        assert.strictEqual(hasLat, true, "inventory_assets.latitude column should exist");
        assert.strictEqual(hasLng, true, "inventory_assets.longitude column should exist");

        const created = await InventoryAssetService.createAsset({
            asset_code: "172.16.11.41",
            mac_address: "AA:BB:CC:11:00:41",
            warehouse_location: "Brookside",
            latitude: -1.2921,
            longitude: 36.8219,
        });

        const fetched = await InventoryAssetService.getAsset(created.id);
        assert.strictEqual(fetched.latitude, -1.2921);
        assert.strictEqual(fetched.longitude, 36.8219);

        await assert.rejects(
            () => InventoryAssetService.updateAsset(created.id, { latitude: 95 }),
            /Invalid latitude/
        );
        await assert.rejects(
            () => InventoryAssetService.updateAsset(created.id, { longitude: -181 }),
            /Invalid longitude/
        );
    });

    test("2) updating coordinates on a deployed asset syncs monitor_assets and emits monitorPositionDelta", async () => {
        const sock = createMockInventorySocket(userId);
        const asset = await InventoryAssetService.createAsset({
            asset_code: "172.16.11.42",
            mac_address: "AA:BB:CC:11:00:42",
            warehouse_location: "Brookside",
            latitude: -1.2921,
            longitude: 36.8219,
        });

        // Monitor initially has null coords -> binding backfills from asset
        const monitorId = await createMonitorWithAssets(userId, "Brookside 172.16.11.42", "172.16.11.42", null, null);
        const bindRes = await sock.call("bindInventoryAsset", { id: asset.id, monitor_id: monitorId });
        assert.strictEqual(bindRes.ok, true);

        let monCoords = await R.getRow("SELECT lat, lng FROM monitor_assets WHERE monitor_id = ?", [monitorId]);
        assert.strictEqual(monCoords.lat, -1.2921);
        assert.strictEqual(monCoords.lng, 36.8219);

        // Now edit the deployed asset's coordinates -> monitor_assets must sync & delta emitted
        const updRes = await sock.call("updateInventoryAsset", {
            id: asset.id,
            latitude: -1.2647,
            longitude: 36.8019,
        });
        assert.strictEqual(updRes.ok, true);

        monCoords = await R.getRow("SELECT lat, lng FROM monitor_assets WHERE monitor_id = ?", [monitorId]);
        assert.strictEqual(monCoords.lat, -1.2647);
        assert.strictEqual(monCoords.lng, 36.8019);
        assert.strictEqual(sock.emittedDeltas.length, 1);
        assert.deepStrictEqual(sock.emittedDeltas[0], {
            monitorID: String(monitorId),
            lat: -1.2647,
            lng: 36.8019,
        });

        // Clearing coordinates on deployed asset clears monitor_assets coords too
        const clearRes = await sock.call("updateInventoryAsset", {
            id: asset.id,
            latitude: null,
            longitude: null,
        });
        assert.strictEqual(clearRes.ok, true);
        monCoords = await R.getRow("SELECT lat, lng FROM monitor_assets WHERE monitor_id = ?", [monitorId]);
        assert.strictEqual(monCoords.lat, null);
        assert.strictEqual(monCoords.lng, null);
    });

    test("3) CSV import supports optional latitude/longitude, validates range, and reports error line numbers in dry-run", async () => {
        const csv = [
            "asset_code,mac_address,warehouse_location,latitude,longitude",
            "172.16.11.61,AA:BB:CC:11:00:61,Brookside,-1.2921,36.8219",
            "172.16.11.62,AA:BB:CC:11:00:62,Brookside,,",
            "172.16.11.63,AA:BB:CC:11:00:63,Brookside,91.5,36.8219",
            "172.16.11.64,AA:BB:CC:11:00:64,Brookside,-1.2921,181.2",
            "172.16.11.65,AA:BB:CC:11:00:65,Brookside,-1.2921,",
            "172.16.11.66,AA:BB:CC:11:00:66,Brookside,notanumber,36.8219",
        ].join("\n");

        const dryRes = await InventoryCsvImporter.importCsv(csv, { dryRun: true, operator: "1" });
        assert.strictEqual(dryRes.dryRun, true);
        assert.strictEqual(dryRes.validCount, 2);
        assert.strictEqual(dryRes.errorCount, 4);

        const errMap = new Map(dryRes.errors.map((e) => [e.rowNumber, e.reasons.join("; ")]));
        assert.match(errMap.get(4), /Invalid latitude/i);
        assert.match(errMap.get(5), /Invalid longitude/i);
        assert.match(errMap.get(6), /Both latitude and longitude must be provided together/i);
        assert.match(errMap.get(7), /Invalid latitude/i);

        // Execute import -> only valid rows (line 2 with coords, line 3 without coords) inserted
        const execRes = await InventoryCsvImporter.importCsv(csv, { dryRun: false, operator: "1" });
        assert.strictEqual(execRes.importedCount, 2);
        assert.strictEqual(execRes.errorCount, 4);

        const withCoords = await R.findOne("inventory_assets", " mac_address = ? ", ["AA:BB:CC:11:00:61"]);
        assert.strictEqual(withCoords.latitude, -1.2921);
        assert.strictEqual(withCoords.longitude, 36.8219);

        const withoutCoords = await R.findOne("inventory_assets", " mac_address = ? ", ["AA:BB:CC:11:00:62"]);
        assert.strictEqual(withoutCoords.latitude, null);
        assert.strictEqual(withoutCoords.longitude, null);
    });
});
