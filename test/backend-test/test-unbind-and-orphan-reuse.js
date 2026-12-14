const { describe, it, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { R } = require("redbean-node");
const Database = require("../../server/database");
const InventoryAssetService = require("../../server/services/InventoryAssetService");
const StatusPageService = require("../../server/services/StatusPageService");
const OrphanMonitorMatcher = require("../../server/services/OrphanMonitorMatcher");
const RegionTagService = require("../../server/services/RegionTagService");
const { inventorySocketHandler } = require("../../server/socket-handlers/inventory-socket-handler");
const { monitorSocketHandler } = require("../../server/socket-handlers/monitor-socket-handler");

function createMockSocket(userID) {
    const handlers = {};
    return {
        userID,
        actorUserId: userID,
        actorRole: "admin",
        on(event, fn) {
            handlers[event] = fn;
        },
        call(event, ...args) {
            return new Promise((resolve, reject) => {
                const fn = handlers[event];
                if (!fn) return reject(new Error(`Handler not registered: ${event}`));
                fn(...args, (res) => resolve(res));
            });
        },
    };
}

function buildPingPayload(overrides = {}) {
    return {
        name: "172.16.10.4",
        type: "ping",
        hostname: "172.16.10.4",
        url: "http://172.16.10.4",
        interval: 60,
        retryInterval: 60,
        maxretries: 2,
        timeout: 10,
        resendInterval: 0,
        active: true,
        accepted_statuscodes: ["200-299"],
        notificationIDList: {},
        kafkaProducerBrokers: [],
        kafkaProducerSaslOptions: {},
        conditions: [],
        rabbitmqNodes: [],
        ...overrides,
    };
}

describe("Inventory Unbind Monitor Deletion & Orphan Monitor Reuse", () => {
    let tmpDir;
    let userId;
    let invSock;
    let monSock;
    let deletedFromList = [];
    let updatedInList = [];

    before(async () => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "xnet-unbind-fix-"));
        Database.initDataDir({ "data-dir": tmpDir });
        Database.writeDBConfig({ type: "sqlite" });
        await Database.connect(false, true, true);
        await Database.patch();

        await R.exec("INSERT INTO user (username, password, active) VALUES ('admin', 'hash', 1)");
        userId = await R.getCell("SELECT id FROM user WHERE username = 'admin'");

        const mockServer = {
            monitorList: {},
            sendUpdateMonitorIntoList: async (_s, id) => {
                updatedInList.push(Number(id));
            },
            sendDeleteMonitorFromList: async (_s, id) => {
                deletedFromList.push(Number(id));
            },
        };
        const mockIo = {
            to: () => ({ emit: () => {} }),
        };
        const checkLogin = (s) => {
            if (!s.userID) throw new Error("Not logged in");
        };

        invSock = createMockSocket(userId);
        inventorySocketHandler(invSock, mockServer, mockIo, {
            checkLogin,
            startMonitor: async () => {},
        });

        monSock = createMockSocket(userId);
        monitorSocketHandler(monSock, mockServer, mockIo, {
            checkLogin,
            startMonitor: async () => {},
            pauseMonitor: async () => {},
            restartMonitor: async () => {},
            updateMonitorNotification: async () => {},
        });
    });

    after(async () => {
        try {
            await Database.close();
        } catch {
            // ignore
        }
        if (tmpDir && fs.existsSync(tmpDir)) {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    it("1) unbindInventoryAsset deletes the linked monitor & status page entry while keeping the inventory asset undeployed", async () => {
        deletedFromList = [];

        const asset = await InventoryAssetService.createAsset({
            asset_code: "172.16.10.4",
            mac_address: "AA:11:22:33:44:04",
            warehouse_location: "ATHI RIVER",
            latitude: -1.434,
            longitude: 36.982,
            custom_json: { ip: "172.16.10.4", hostname: "172.16.10.4", region: "ATHI RIVER" },
        }, String(userId));

        const addRes = await monSock.call("add", buildPingPayload({
            name: "172.16.10.4",
            hostname: "172.16.10.4",
            latitude: -1.434,
            longitude: 36.982,
            inventoryAssetId: asset.id,
        }));
        assert.strictEqual(addRes.ok, true);
        const monitorId = addRes.monitorID;
        assert.ok(monitorId > 0);

        // Verify deployed & synced to X NET status page under ATHI RIVER
        let freshAsset = await R.getRow("SELECT * FROM inventory_assets WHERE id = ?", [asset.id]);
        assert.strictEqual(freshAsset.lifecycle_state, "deployed");
        assert.strictEqual(Number(freshAsset.current_monitor_id), monitorId);

        let spLink = await R.getRow("SELECT * FROM monitor_group WHERE monitor_id = ?", [monitorId]);
        assert.ok(spLink, "Deployed monitor should be on default status page");

        // Now UNBIND from inventory
        const unbindRes = await invSock.call("unbindInventoryAsset", { id: asset.id });
        assert.strictEqual(unbindRes.ok, true);
        assert.strictEqual(Number(unbindRes.deletedMonitorId), monitorId);

        // 1a) Monitor row must be deleted
        const monRow = await R.getRow("SELECT * FROM monitor WHERE id = ?", [monitorId]);
        assert.strictEqual(monRow, null, "Monitor must be deleted on unbind");

        // 1b) Status page entry & empty group must be removed
        spLink = await R.getRow("SELECT * FROM monitor_group WHERE monitor_id = ?", [monitorId]);
        assert.strictEqual(spLink, null, "Status page monitor_group entry must be removed on unbind");

        // 1c) Client sidebar deletion broadcast sent
        assert.ok(deletedFromList.includes(monitorId), "sendDeleteMonitorFromList must be called for unbound monitor");

        // 1d) Inventory asset is preserved as undeployed ('staging') with coords & MAC intact
        freshAsset = await R.getRow("SELECT * FROM inventory_assets WHERE id = ?", [asset.id]);
        assert.ok(freshAsset, "Inventory asset must remain in inventory_assets");
        assert.strictEqual(freshAsset.current_monitor_id, null);
        assert.strictEqual(freshAsset.lifecycle_state, "staging");
        assert.strictEqual(freshAsset.mac_address, "AA:11:22:33:44:04");
        assert.strictEqual(freshAsset.latitude, -1.434);
        assert.strictEqual(freshAsset.longitude, 36.982);
    });

    it("2) deploying an unbound asset reuses & takes over an existing same-region same-IP orphan monitor without creating duplicates", async () => {
        // Simulate pre-existing orphan monitor (e.g. from before this fix): ATHI RIVER + 172.16.10.55
        await R.exec(
            "INSERT INTO monitor (name, active, user_id, type, hostname, url, interval, retry_interval, maxretries, timeout) VALUES (?, 1, ?, 'ping', ?, ?, 60, 60, 2, 10)",
            ["172.16.10.55", userId, "172.16.10.55", "http://172.16.10.55"]
        );
        const orphanId = await R.getCell("SELECT id FROM monitor WHERE hostname = '172.16.10.55'");
        assert.ok(orphanId > 0);

        // Tag orphan monitor with ATHI RIVER region tag (as RegionTagService does for deployed monitors)
        const tag = await RegionTagService.ensureRegionTag("ATHI RIVER");
        await R.exec("INSERT INTO monitor_tag (monitor_id, tag_id, value) VALUES (?, ?, '')", [orphanId, tag.id]);

        // Unbound inventory asset with same region (ATHI RIVER) & same IP (172.16.10.55)
        const asset = await InventoryAssetService.createAsset({
            asset_code: "172.16.10.55",
            mac_address: "AA:11:22:33:44:55",
            warehouse_location: "ATHI RIVER",
            latitude: -1.435,
            longitude: 36.985,
            custom_json: { ip: "172.16.10.55", hostname: "172.16.10.55", region: "ATHI RIVER" },
        }, String(userId));

        // Matcher should find the orphan monitor
        const matched = await OrphanMonitorMatcher.findReusableOrphanMonitor({
            userId,
            asset,
        });
        assert.ok(matched, "OrphanMonitorMatcher should find same-region same-IP orphan monitor");
        assert.strictEqual(Number(matched.id), orphanId);

        // Deploying via socket 'add' with inventoryAssetId must reuse orphanId instead of creating a second monitor
        const deployRes = await monSock.call("add", buildPingPayload({
            name: "172.16.10.55",
            hostname: "172.16.10.55",
            url: "http://172.16.10.55",
            latitude: -1.435,
            longitude: 36.985,
            inventoryAssetId: asset.id,
        }));
        assert.strictEqual(deployRes.ok, true);
        assert.strictEqual(deployRes.reusedExistingMonitor, true);
        assert.strictEqual(Number(deployRes.monitorID), orphanId);

        // Confirm ONLY 1 monitor exists for 172.16.10.55
        const count = await R.getCell("SELECT COUNT(*) FROM monitor WHERE hostname = '172.16.10.55'");
        assert.strictEqual(Number(count), 1, "Must NOT create duplicate monitor for 172.16.10.55");

        // Confirm asset is now deployed & bound to orphanId, and synced to status page
        const freshAsset = await R.getRow("SELECT * FROM inventory_assets WHERE id = ?", [asset.id]);
        assert.strictEqual(freshAsset.lifecycle_state, "deployed");
        assert.strictEqual(Number(freshAsset.current_monitor_id), orphanId);

        const ma = await R.getRow("SELECT lat, lng FROM monitor_assets WHERE monitor_id = ?", [orphanId]);
        assert.strictEqual(ma.lat, -1.435);
        assert.strictEqual(ma.lng, 36.985);

        const spLink = await R.getRow("SELECT * FROM monitor_group WHERE monitor_id = ?", [orphanId]);
        assert.ok(spLink, "Taken-over orphan monitor must be synced to default X NET status page");
    });

    it("3) does NOT hijack an orphan monitor from a different region even with the same IP", async () => {
        // Orphan monitor in Brookside with IP 172.16.99.10
        await R.exec(
            "INSERT INTO monitor (name, active, user_id, type, hostname, url, interval, retry_interval, maxretries, timeout) VALUES (?, 1, ?, 'ping', ?, ?, 60, 60, 2, 10)",
            ["172.16.99.10", userId, "172.16.99.10", "http://172.16.99.10"]
        );
        const brooksideOrphanId = await R.getCell("SELECT id FROM monitor WHERE hostname = '172.16.99.10'");
        const brooksideTag = await RegionTagService.ensureRegionTag("Brookside");
        await R.exec("INSERT INTO monitor_tag (monitor_id, tag_id, value) VALUES (?, ?, '')", [brooksideOrphanId, brooksideTag.id]);

        // Unbound asset in KAWANGWARE with same IP 172.16.99.10
        const kawangwareAsset = await InventoryAssetService.createAsset({
            asset_code: "172.16.99.10",
            mac_address: "AA:11:22:33:99:10",
            warehouse_location: "KAWANGWARE",
            custom_json: { ip: "172.16.99.10", hostname: "172.16.99.10", region: "KAWANGWARE" },
        }, String(userId));

        const matched = await OrphanMonitorMatcher.findReusableOrphanMonitor({
            userId,
            asset: kawangwareAsset,
        });
        assert.strictEqual(matched, null, "Must not match orphan monitor from a different region");

        const deployRes = await monSock.call("add", buildPingPayload({
            name: "172.16.99.10",
            hostname: "172.16.99.10",
            inventoryAssetId: kawangwareAsset.id,
        }));
        assert.strictEqual(deployRes.ok, true);
        assert.notStrictEqual(Number(deployRes.monitorID), brooksideOrphanId, "Different region must create its own monitor");
    });
});
