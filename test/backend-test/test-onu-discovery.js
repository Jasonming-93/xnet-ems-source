const { describe, test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const { R } = require("redbean-node");
const TestDB = require("../mock-testdb");
const InventoryAssetService = require("../../server/services/InventoryAssetService");
const DiscoveryService = require("../../server/services/DiscoveryService");
const apiDiscoveryRouter = require("../../server/routers/api-discovery-router");
const { inventorySocketHandler } = require("../../server/socket-handlers/inventory-socket-handler");
const { UP } = require("../../src/util");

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

describe("ONU Auto-Discovery, Auto-Ledger (In-Stock), Conflict Review & Manual Deploy", () => {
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

    test("1) enforces shared secret (503 unconfigured, 401 invalid, 200 valid)", async () => {
        const resUnconf = await postJson(port, "/api/xnet/discovery/report", {}, {
            region: "Area-10",
            hosts: [],
        });
        assert.strictEqual(resUnconf.status, 503);
        assert.strictEqual(resUnconf.body.ok, false);

        const rotated = await DiscoveryService.rotateSecret();
        assert.strictEqual(rotated.configured, true);
        assert.strictEqual(rotated.source, "db");
        assert.ok(rotated.secret && rotated.secret.length >= 32);

        const resMissing = await postJson(port, "/api/xnet/discovery/report", {}, {
            region: "Area-10",
            hosts: [],
        });
        assert.strictEqual(resMissing.status, 401);

        const resWrong = await postJson(port, "/api/xnet/discovery/report", {
            "X-EMS-Secret": "wrong-secret",
        }, {
            region: "Area-10",
            hosts: [],
        });
        assert.strictEqual(resWrong.status, 401);

        const resOk = await postJson(port, "/api/xnet/discovery/report", {
            "X-EMS-Secret": rotated.secret,
        }, {
            region: "Area-10",
            hosts: [],
        });
        assert.strictEqual(resOk.status, 200);
        assert.strictEqual(resOk.body.ok, true);

        const resBearer = await postJson(port, "/api/xnet/discovery/report", {
            Authorization: `Bearer ${rotated.secret}`,
        }, {
            region: "Area-10",
            hosts: [],
        });
        assert.strictEqual(resBearer.status, 200);
        assert.strictEqual(resBearer.body.ok, true);
    });

    test("2) auto-ledgers conflict-free new ONUs as in-stock (no monitor), queues IP/MAC conflicts as pending, and skips ignored devices", async () => {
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

        // Pre-seed an ignored discovered device (must NEVER auto-ledger on subsequent reports)
        const now = R.isoDateTime();
        await R.knex("discovered_assets").insert({
            mac_address: "DD:DD:DD:00:00:31",
            ip_address: "172.16.10.31",
            region: "Area-10",
            status: "ignored",
            change_type: "new_device",
            first_seen_at: now,
            last_seen_at: now,
            seen_count: 1,
        });

        // MikroTik reports:
        // - 172.16.10.10 with known MAC AA:AA:AA:00:00:10 (matches onu1, updates online/last_seen)
        // - 172.16.10.20 with NEW MAC BB:BB:BB:00:00:20 (same IP different MAC -> conflict pending!)
        // - 172.16.10.30 with NEW MAC CC:CC:CC:00:00:30 (no conflict -> AUTO-LEDGER in-stock, NO monitor!)
        // - 172.16.10.31 with IGNORED MAC DD:DD:DD:00:00:31 (ignored -> MUST NOT auto-ledger!)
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
        assert.strictEqual(reportRes.body.data.autoCreated, 1);
        assert.strictEqual(reportRes.body.data.newDevices, 1);
        assert.strictEqual(reportRes.body.data.macChanged, 1);
        assert.strictEqual(reportRes.body.data.ignored, 1);
        assert.strictEqual(reportRes.body.data.invalid, 1);

        // 1. Formal inventory now has 3 assets: onu1, onu2, and auto-ledgered 172.16.10.30 (ignored .31 was NOT inserted!)
        const invCount = Number(await R.getCell("SELECT COUNT(*) FROM inventory_assets"));
        assert.strictEqual(invCount, 3);
        const ignoredInInv = await R.knex("inventory_assets").where("mac_address", "DD:DD:DD:00:00:31").first();
        assert.strictEqual(ignoredInInv, undefined);

        // 2. Auto-ledgered 172.16.10.30 is in-stock (inventory), has region + region tag + online/last_seen, and NO monitor created
        const autoAsset = await R.knex("inventory_assets").where("mac_address", "CC:CC:CC:00:00:30").first();
        assert.ok(autoAsset);
        assert.strictEqual(autoAsset.asset_code, "172.16.10.30");
        assert.strictEqual(autoAsset.warehouse_location, "Area-10");
        assert.strictEqual(autoAsset.lifecycle_state, "inventory");
        assert.strictEqual(autoAsset.current_monitor_id, null);
        const autoCfg = JSON.parse(autoAsset.custom_json);
        assert.strictEqual(autoCfg.discovery_online, true);
        assert.ok(autoCfg.last_seen_at);
        assert.strictEqual(autoCfg.region, "Area-10");
        const autoTags = JSON.parse(autoAsset.tags_json || "[]");
        assert.ok(autoTags.includes("Area-10"), `Expected Area-10 region tag on auto-ledgered asset, got ${autoTags}`);

        const monitorCount = Number(await R.getCell("SELECT COUNT(*) FROM monitor WHERE type != 'group'"));
        assert.strictEqual(monitorCount, 0, "Auto-ledger must NOT auto-create any monitor");

        // 3. onu1 updated online/last_seen
        const onu1Fresh = await R.knex("inventory_assets").where("id", onu1.id).first();
        const onu1Cfg = JSON.parse(onu1Fresh.custom_json);
        assert.ok(onu1Cfg.last_seen_at);
        assert.strictEqual(onu1Cfg.discovery_online, true);
        assert.strictEqual(onu1Cfg.discovery_region, "Area-10");

        // 4. Only the MAC swap conflict (172.16.10.20) is pending; onu2 was NOT overwritten
        const listed = await DiscoveryService.listDiscoveries({ status: "pending" });
        assert.strictEqual(listed.summary.pending, 1);
        assert.strictEqual(listed.summary.macChanged, 1);
        const swapRow = listed.data[0];
        assert.strictEqual(swapRow.change_type, "mac_changed");
        assert.strictEqual(swapRow.ip_address, "172.16.10.20");
        assert.strictEqual(swapRow.mac_address, "BB:BB:BB:00:00:20");
        assert.strictEqual(swapRow.previous_asset_id, onu2.id);
        assert.strictEqual((await R.knex("inventory_assets").where("id", onu2.id).first()).mac_address, "AA:AA:AA:00:00:20");

        // 5. Same MAC on a DIFFERENT IP conflict (同 MAC 不同 IP): onu1 MAC reported on 172.16.10.88 -> pending conflict, does NOT overwrite onu1 IP!
        const sameMacDiffIp = await postJson(port, "/api/xnet/discovery/report", {
            "X-EMS-Secret": secret,
        }, {
            region: "Area-10",
            hosts: [
                { ip: "172.16.10.88", mac: "AA:AA:AA:00:00:10" },
            ],
        });
        assert.strictEqual(sameMacDiffIp.status, 200);
        assert.strictEqual(sameMacDiffIp.body.data.macChanged, 1);
        assert.strictEqual(sameMacDiffIp.body.data.matched, 0);
        const onu1StillOriginal = await R.knex("inventory_assets").where("id", onu1.id).first();
        assert.strictEqual(onu1StillOriginal.asset_code, "172.16.10.10");
        assert.strictEqual(JSON.parse(onu1StillOriginal.custom_json).last_known_ip, "172.16.10.10");

        // 6. Confirm MAC swap (replace_mac on existing onu2)
        const swapConfirm = await DiscoveryService.confirmDiscovery(swapRow.id, { mode: "replace_mac" }, "1");
        assert.strictEqual(swapConfirm.mode, "replace_mac");
        assert.strictEqual(swapConfirm.assetId, onu2.id);
        const onu2Updated = await R.knex("inventory_assets").where("id", onu2.id).first();
        assert.strictEqual(onu2Updated.mac_address, "BB:BB:BB:00:00:20");

        // 7. Subsequent report for undeployed auto-ledgered .30 and onu2 updates online status; full_snapshot marks omitted onu1 offline
        const repeatReport = await postJson(port, "/api/xnet/discovery/report", {
            "X-EMS-Secret": secret,
        }, {
            region: "Area-10",
            full_snapshot: true,
            hosts: [
                { ip: "172.16.10.20", mac: "BB:BB:BB:00:00:20" },
                { ip: "172.16.10.30", mac: "CC:CC:CC:00:00:30" },
                { ip: "172.16.10.31", mac: "DD:DD:DD:00:00:31" },
            ],
        });
        assert.strictEqual(repeatReport.status, 200);
        assert.strictEqual(repeatReport.body.data.matched, 2);
        assert.strictEqual(repeatReport.body.data.autoCreated, 0);
        assert.strictEqual(repeatReport.body.data.ignored, 1);
        assert.strictEqual(Number(await R.getCell("SELECT COUNT(*) FROM monitor WHERE type != 'group'")), 0);

        const onu1AfterOffline = await R.knex("inventory_assets").where("id", onu1.id).first();
        assert.strictEqual(JSON.parse(onu1AfterOffline.custom_json).discovery_online, false);
    });

    test("3) socket handlers require login and expose list/secret/restore", async () => {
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

        const unauth = await new Promise((resolve) => handlers.get("listDiscoveredAssets")({}, resolve));
        assert.strictEqual(unauth.ok, false);

        mockSocket.userID = 1;
        mockSocket.actorUserId = 1;
        mockSocket.actorRole = "admin";
        const listRes = await new Promise((resolve) => handlers.get("listDiscoveredAssets")({}, resolve));
        assert.strictEqual(listRes.ok, true);
        assert.strictEqual(listRes.summary.ignored, 1);

        const secretRes = await new Promise((resolve) => handlers.get("getDiscoverySecretInfo")(resolve));
        assert.strictEqual(secretRes.ok, true);
        assert.strictEqual(secretRes.data.configured, true);
    });

    test("4) pre-existing pending new_device auto-ledgers on startup & next report; manual deploy then receives UP push heartbeat", async () => {
        const { secret } = await DiscoveryService.getSecretConfig();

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

        // Pre-seed two legacy pending new_device rows from before the auto-ledger upgrade:
        const now = R.isoDateTime();
        await R.knex("discovered_assets").insert([
            {
                mac_address: "EE:EE:EE:00:11:41",
                ip_address: "172.16.11.41",
                region: "Brookside",
                status: "pending",
                change_type: "new_device",
                first_seen_at: now,
                last_seen_at: now,
                seen_count: 1,
            },
            {
                mac_address: "EE:EE:EE:00:11:42",
                ip_address: "172.16.11.42",
                region: "Brookside",
                status: "pending",
                change_type: "new_device",
                first_seen_at: now,
                last_seen_at: now,
                seen_count: 1,
            },
        ]);

        // (a) Next report auto-ledgers .42 directly into in-stock inventory (closing its pending row)
        const rep42 = await postJson(port, "/api/xnet/discovery/report", {
            "X-EMS-Secret": secret,
        }, {
            region: "Brookside",
            hosts: [
                { ip: "172.16.11.42", mac: "EE:EE:EE:00:11:42", interface: "bridge-hotspot" },
            ],
        });
        assert.strictEqual(rep42.status, 200);
        assert.strictEqual(rep42.body.data.autoCreated, 1);

        const asset42 = await R.knex("inventory_assets").where("mac_address", "EE:EE:EE:00:11:42").first();
        assert.ok(asset42);
        assert.strictEqual(asset42.lifecycle_state, "inventory");
        assert.strictEqual(asset42.current_monitor_id, null);
        assert.strictEqual(asset42.warehouse_location, "Brookside");

        // (b) Startup backfill auto-ledgers remaining legacy pending .41 without waiting for next report
        const backfill = await DiscoveryService.autoLedgerPendingNewDevices();
        assert.strictEqual(backfill.autoCreated, 1);

        const asset41 = await R.knex("inventory_assets").where("mac_address", "EE:EE:EE:00:11:41").first();
        assert.ok(asset41);
        assert.strictEqual(asset41.asset_code, "172.16.11.41");
        assert.strictEqual(asset41.warehouse_location, "Brookside");
        assert.strictEqual(asset41.zone_id, groupId);
        assert.strictEqual(asset41.lifecycle_state, "inventory");
        assert.strictEqual(asset41.current_monitor_id, null);
        const cfg41 = JSON.parse(asset41.custom_json);
        assert.strictEqual(cfg41.region, "Brookside");
        assert.deepStrictEqual(cfg41.tag_ids, [tagId]);

        // (c) Manual deployment of .41 -> create ping monitor & bind it -> next MikroTik report converts to push & writes UP heartbeat!
        const mon = R.dispense("monitor");
        mon.user_id = userId;
        mon.type = "ping";
        mon.name = "172.16.11.41";
        mon.hostname = "172.16.11.41";
        mon.url = "http://172.16.11.41";
        mon.interval = 60;
        mon.retryInterval = 60;
        mon.maxretries = 2;
        mon.timeout = 10;
        mon.resendInterval = 0;
        mon.active = 1;
        await R.store(mon);
        await InventoryAssetService.bindMonitor(asset41.id, mon.id, String(userId));

        const repAfterDeploy = await postJson(port, "/api/xnet/discovery/report", {
            "X-EMS-Secret": secret,
        }, {
            region: "Brookside",
            hosts: [
                { ip: "172.16.11.41", mac: "EE:EE:EE:00:11:41", interface: "bridge-hotspot" },
            ],
        });
        assert.strictEqual(repAfterDeploy.status, 200);
        assert.strictEqual(repAfterDeploy.body.data.matched, 1);
        assert.strictEqual(repAfterDeploy.body.data.heartbeatsUpdated, 1);
        assert.strictEqual(repAfterDeploy.body.data.convertedMonitors, 1);

        const latestBeat = await R.getRow(
            "SELECT status, msg FROM heartbeat WHERE monitor_id = ? ORDER BY time DESC, id DESC LIMIT 1",
            [mon.id]
        );
        assert.strictEqual(Number(latestBeat?.status), UP);
        assert.strictEqual(await R.getCell("SELECT type FROM monitor WHERE id = ?", [mon.id]), "push");
    });
});
