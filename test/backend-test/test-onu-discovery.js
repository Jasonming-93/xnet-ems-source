const { describe, test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const { R } = require("redbean-node");
const TestDB = require("../mock-testdb");
const InventoryAssetService = require("../../server/services/InventoryAssetService");
const DiscoveryService = require("../../server/services/DiscoveryService");
const apiDiscoveryRouter = require("../../server/routers/api-discovery-router");
const { inventorySocketHandler } = require("../../server/socket-handlers/inventory-socket-handler");

const TEST_DIR = "./data/test-onu-discovery";
const testDb = new TestDB(TEST_DIR);

/**
 * Invoke the Express router's POST /api/xnet/discovery/report handler directly in-memory
 * (no TCP socket needed, runs fast and hermetically in sandboxed environments).
 */
function postJson(_port, urlPath, headers, body) {
    return new Promise((resolve, reject) => {
        const layer = apiDiscoveryRouter.stack.find(
            (l) => l.route && l.route.path === urlPath && l.route.methods.post
        );
        if (!layer) {
            return reject(new Error(`POST route not found: ${urlPath}`));
        }
        // Final handler in route stack (after express.json middleware)
        const handler = layer.route.stack[layer.route.stack.length - 1].handle;
        const normalizedHeaders = {};
        for (const [k, v] of Object.entries(headers || {})) {
            normalizedHeaders[k.toLowerCase()] = v;
        }
        let statusCode = 200;
        const req = {
            method: "POST",
            url: urlPath,
            headers: normalizedHeaders,
            body,
            ip: "127.0.0.1",
        };
        const res = {
            status(code) {
                statusCode = code;
                return this;
            },
            json(payload) {
                resolve({ status: statusCode, body: payload });
                return this;
            },
        };
        Promise.resolve(handler(req, res, (err) => err && reject(err))).catch(reject);
    });
}

describe("ONU Auto-Discovery & Pending Review Workflow", () => {
    const port = 0;
    let savedEnvSecret = null;

    before(async () => {
        savedEnvSecret = process.env.XNET_DISCOVERY_SECRET;
        delete process.env.XNET_DISCOVERY_SECRET;
        fs.rmSync(TEST_DIR, { recursive: true, force: true });
        await testDb.create();
    });

    after(async () => {
        if (savedEnvSecret !== undefined) {
            process.env.XNET_DISCOVERY_SECRET = savedEnvSecret;
        } else {
            delete process.env.XNET_DISCOVERY_SECRET;
        }
        await testDb.destroy();
        fs.rmSync(TEST_DIR, { recursive: true, force: true });
    });

    test("enforces shared secret (503 unconfigured, 401 invalid, 200 valid)", async () => {
        // 1. Unconfigured secret -> fail closed 503
        const resUnconf = await postJson(port, "/api/xnet/discovery/report", {}, {
            region: "Area-10",
            hosts: [],
        });
        assert.strictEqual(resUnconf.status, 503);
        assert.strictEqual(resUnconf.body.ok, false);

        // 2. Generate secret in DB
        const rotated = await DiscoveryService.rotateSecret();
        assert.strictEqual(rotated.configured, true);
        assert.strictEqual(rotated.source, "db");
        assert.ok(rotated.secret && rotated.secret.length >= 32);

        // 3. Missing secret -> 401
        const resMissing = await postJson(port, "/api/xnet/discovery/report", {}, {
            region: "Area-10",
            hosts: [],
        });
        assert.strictEqual(resMissing.status, 401);

        // 4. Wrong secret -> 401
        const resWrong = await postJson(port, "/api/xnet/discovery/report", {
            "X-EMS-Secret": "wrong-secret",
        }, {
            region: "Area-10",
            hosts: [],
        });
        assert.strictEqual(resWrong.status, 401);

        // 5. Valid X-EMS-Secret header -> 200
        const resOk = await postJson(port, "/api/xnet/discovery/report", {
            "X-EMS-Secret": rotated.secret,
        }, {
            region: "Area-10",
            hosts: [],
        });
        assert.strictEqual(resOk.status, 200);
        assert.strictEqual(resOk.body.ok, true);

        // 6. Valid Authorization: Bearer header -> 200
        const resBearer = await postJson(port, "/api/xnet/discovery/report", {
            Authorization: `Bearer ${rotated.secret}`,
        }, {
            region: "Area-10",
            hosts: [],
        });
        assert.strictEqual(resBearer.status, 200);
        assert.strictEqual(resBearer.body.ok, true);
    });

    test("matches known assets, queues new MACs, flags IP->MAC swap, and handles confirm/ignore", async () => {
        const { secret } = await DiscoveryService.getSecretConfig();

        // Seed two existing ONUs in formal inventory_assets
        const onu1 = await InventoryAssetService.createAsset({
            asset_code: "172.16.10.10",
            mac_address: "AA:AA:AA:00:00:10",
            device_type: "standard",
            custom_json: { monitor_type: "ping", hostname: "172.16.10.10", last_known_ip: "172.16.10.10" },
        }, "1");

        const onu2 = await InventoryAssetService.createAsset({
            asset_code: "172.16.10.20",
            mac_address: "AA:AA:AA:00:00:20",
            device_type: "standard",
            custom_json: { monitor_type: "ping", hostname: "172.16.10.20", last_known_ip: "172.16.10.20" },
        }, "1");

        // MikroTik reports:
        // - 172.16.10.10 with known MAC (should match & update last_seen/online)
        // - 172.16.10.20 with NEW MAC BB:BB:BB:00:00:20 (same IP, different MAC -> mac_changed swap alert!)
        // - 172.16.10.30 with NEW MAC CC:CC:CC:00:00:30 (brand-new device -> pending new_device)
        // - 172.16.10.31 with NEW MAC DD:DD:DD:00:00:31 (will test ignore)
        // - invalid entry (bad MAC)
        const reportRes = await postJson(port, "/api/xnet/discovery/report", {
            "X-EMS-Secret": secret,
        }, {
            region: "Area-10",
            source: "mikrotik-ros7",
            full_snapshot: true,
            hosts: [
                { ip: "172.16.10.10", mac: "aa-aa-aa-00-00-10", interface: "bridge-hotspot" },
                { ip: "172.16.10.20", mac: "bb:bb:bb:00:00:20", interface: "bridge-hotspot" },
                { ip: "172.16.10.30", mac: "cc:cc:cc:00:00:30", interface: "bridge-hotspot" },
                { ip: "172.16.10.31", mac: "dd:dd:dd:00:00:31", interface: "bridge-hotspot" },
                { ip: "172.16.10.99", mac: "BAD-MAC" },
            ],
        });

        assert.strictEqual(reportRes.status, 200);
        assert.strictEqual(reportRes.body.data.matched, 1);
        assert.strictEqual(reportRes.body.data.macChanged, 1);
        assert.strictEqual(reportRes.body.data.newDevices, 2);
        assert.strictEqual(reportRes.body.data.invalid, 1);

        // 1. Formal inventory still only has 2 assets (new MACs did NOT auto-insert)
        const invCountBefore = Number(await R.getCell("SELECT COUNT(*) FROM inventory_assets"));
        assert.strictEqual(invCountBefore, 2);

        // 2. onu1 has updated last_seen_at & discovery_online = true
        const onu1Fresh = await R.knex("inventory_assets").where("id", onu1.id).first();
        const onu1Cfg = JSON.parse(onu1Fresh.custom_json);
        assert.ok(onu1Cfg.last_seen_at);
        assert.strictEqual(onu1Cfg.discovery_online, true);
        assert.strictEqual(onu1Cfg.discovery_region, "Area-10");

        // 3. List pending discoveries: swap alert bubbles first!
        const listed = await DiscoveryService.listDiscoveries({ status: "pending" });
        assert.strictEqual(listed.summary.pending, 3);
        assert.strictEqual(listed.summary.macChanged, 1);

        const swapRow = listed.data[0];
        assert.strictEqual(swapRow.change_type, "mac_changed");
        assert.strictEqual(swapRow.ip_address, "172.16.10.20");
        assert.strictEqual(swapRow.mac_address, "BB:BB:BB:00:00:20");
        assert.strictEqual(swapRow.previous_asset_id, onu2.id);
        assert.strictEqual(swapRow.previous_mac, "AA:AA:AA:00:00:20");
        assert.strictEqual(swapRow.previous_asset_code, "172.16.10.20");

        const newRow = listed.data.find((d) => d.mac_address === "CC:CC:CC:00:00:30");
        const ignoreRow = listed.data.find((d) => d.mac_address === "DD:DD:DD:00:00:31");
        assert.ok(newRow && ignoreRow);

        // 4. Confirm MAC swap (replace_mac on existing onu2)
        const swapConfirm = await DiscoveryService.confirmDiscovery(swapRow.id, { mode: "replace_mac" }, "1");
        assert.strictEqual(swapConfirm.mode, "replace_mac");
        assert.strictEqual(swapConfirm.assetId, onu2.id);

        const onu2Updated = await R.knex("inventory_assets").where("id", onu2.id).first();
        assert.strictEqual(onu2Updated.mac_address, "BB:BB:BB:00:00:20");
        const swapAudit = await R.knex("inventory_asset_audit_log")
            .where({ inventory_asset_id: onu2.id, action: "discovery_mac_swap" })
            .first();
        assert.ok(swapAudit);

        // 5. Confirm new device into formal inventory
        const newConfirm = await DiscoveryService.confirmDiscovery(newRow.id, { mode: "create_new" }, "1");
        assert.strictEqual(newConfirm.mode, "create_new");
        const createdAsset = await R.knex("inventory_assets").where("id", newConfirm.assetId).first();
        assert.strictEqual(createdAsset.asset_code, "172.16.10.30");
        assert.strictEqual(createdAsset.mac_address, "CC:CC:CC:00:00:30");
        assert.strictEqual(createdAsset.warehouse_location, "Area-10");

        // 6. Ignore DD:DD:DD:00:00:31 and verify subsequent report does NOT re-open it
        await DiscoveryService.ignoreDiscovery(ignoreRow.id, "1");
        const repeatReport = await postJson(port, "/api/xnet/discovery/report", {
            "X-EMS-Secret": secret,
        }, {
            region: "Area-10",
            full_snapshot: true,
            hosts: [
                // onu1 omitted in full_snapshot -> should become discovery_online = false
                { ip: "172.16.10.20", mac: "BB:BB:BB:00:00:20" },
                { ip: "172.16.10.31", mac: "DD:DD:DD:00:00:31" },
            ],
        });
        assert.strictEqual(repeatReport.status, 200);
        assert.strictEqual(repeatReport.body.data.matched, 1);
        assert.strictEqual(repeatReport.body.data.ignored, 1);

        const afterRepeat = await DiscoveryService.listDiscoveries({});
        assert.strictEqual(afterRepeat.summary.pending, 0);
        assert.strictEqual(afterRepeat.summary.ignored, 1);
        assert.strictEqual(afterRepeat.summary.confirmed, 2);

        // Verify onu1 was marked discovery_online = false by full_snapshot
        const onu1AfterOffline = await R.knex("inventory_assets").where("id", onu1.id).first();
        assert.strictEqual(JSON.parse(onu1AfterOffline.custom_json).discovery_online, false);
    });

    test("socket handlers require login and expose list/secret/restore", async () => {
        const handlers = new Map();
        const mockSocket = {
            userID: null,
            handshake: { address: "127.0.0.1" },
            on(ev, fn) {
                handlers.set(ev, fn);
            },
        };
        const checkLogin = (socket) => {
            if (!socket.userID) {
                throw new Error("You are not logged in.");
            }
        };

        inventorySocketHandler(mockSocket, {}, {}, { checkLogin });

        // Unauthenticated rejected
        const unauth = await new Promise((resolve) => handlers.get("listDiscoveredAssets")({}, resolve));
        assert.strictEqual(unauth.ok, false);

        // Authenticated list + secret info
        mockSocket.userID = 1;
        const listRes = await new Promise((resolve) => handlers.get("listDiscoveredAssets")({}, resolve));
        assert.strictEqual(listRes.ok, true);
        assert.strictEqual(listRes.summary.ignored, 1);

        const secretRes = await new Promise((resolve) => handlers.get("getDiscoverySecretInfo")(resolve));
        assert.strictEqual(secretRes.ok, true);
        assert.strictEqual(secretRes.data.configured, true);
    });

    test("confirmDiscovery populates region, warehouse_location, and auto-links matching Group Monitor and Tag (e.g. Brookside)", async () => {
        const { secret } = await DiscoveryService.getSecretConfig();

        // Seed a user, a Group Monitor, and a Tag named "Brookside"
        const [userId] = await R.knex("user").insert({
            username: "brookside-admin",
            password: "hashed-password",
            active: 1,
        });
        const [groupId] = await R.knex("monitor").insert({
            name: "Brookside",
            type: "group",
            active: 1,
            user_id: userId,
        });
        const [tagId] = await R.knex("tag").insert({
            name: "Brookside",
            color: "#10B981",
        });

        // Report ONU from Brookside
        const rep = await postJson(port, "/api/xnet/discovery/report", {
            "X-EMS-Secret": secret,
        }, {
            region: "Brookside",
            hosts: [
                { ip: "172.16.11.41", mac: "EE:EE:EE:00:11:41", interface: "bridge-hotspot" },
            ],
        });
        assert.strictEqual(rep.status, 200);
        assert.strictEqual(rep.body.data.newDevices, 1);

        const pending = await DiscoveryService.listDiscoveries({ status: "pending", region: "Brookside" });
        const item = pending.data.find((d) => d.mac_address === "EE:EE:EE:00:11:41");
        assert.ok(item);
        assert.strictEqual(item.region, "Brookside");

        // Confirm into formal inventory
        const confirmed = await DiscoveryService.confirmDiscovery(item.id, { mode: "create_new" }, "1");
        const asset = await R.knex("inventory_assets").where("id", confirmed.assetId).first();
        assert.strictEqual(asset.warehouse_location, "Brookside");
        assert.strictEqual(asset.zone_id, groupId);

        const cfg = JSON.parse(asset.custom_json);
        assert.strictEqual(cfg.region, "Brookside");
        assert.strictEqual(cfg.discovery_region, "Brookside");
        assert.strictEqual(cfg.group_id, groupId);
        assert.deepStrictEqual(cfg.tag_ids, [tagId]);

        // Verify getAsset() returns snake_case keys expected by EditMonitor / InventoryPickerPanel
        const fetched = await InventoryAssetService.getAsset(confirmed.assetId);
        assert.strictEqual(fetched.asset_code, "172.16.11.41");
        assert.strictEqual(fetched.warehouse_location, "Brookside");
        assert.strictEqual(fetched.mac_address, "EE:EE:EE:00:11:41");
        assert.ok(fetched.custom_json);
    });
});
