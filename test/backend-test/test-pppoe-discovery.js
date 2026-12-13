const { describe, test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const { R } = require("redbean-node");
const TestDB = require("../mock-testdb");
const DiscoveryService = require("../../server/services/DiscoveryService");
const PppoeCustomerService = require("../../server/services/PppoeCustomerService");
const InventoryAssetService = require("../../server/services/InventoryAssetService");
const StatusPageService = require("../../server/services/StatusPageService");

const TEST_DIR = "./data/test-pppoe-discovery";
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

async function getMonitorTagNames(monitorId) {
    return await R.getCol(
        `SELECT t.name
         FROM monitor_tag mt
         JOIN tag t ON t.id = mt.tag_id
         WHERE mt.monitor_id = ?
         ORDER BY t.name ASC`,
        [monitorId]
    );
}

async function getLatestHeartbeatStatus(monitorId) {
    const row = await R.getRow(
        "SELECT status, msg FROM heartbeat WHERE monitor_id = ? ORDER BY time DESC, id DESC LIMIT 1",
        [monitorId]
    );
    return row ? { status: Number(row.status), msg: row.msg } : null;
}

describe("PPPoE Customer Discovery Ingestion & Passive Monitor Status", () => {
    before(async () => {
        fs.rmSync(TEST_DIR, { recursive: true, force: true });
        await testDb.create();
        await seedUser();
    });

    after(async () => {
        await testDb.destroy();
    });

    test("1) backward compatible: legacy ONU-only report without pppoe field works and does not create PPPoE rows", async () => {
        const res = await DiscoveryService.ingestReport({
            region: "Brookside",
            source: "mikrotik-ros7",
            hosts: [
                { ip: "172.16.11.99", mac: "00:11:22:33:44:99", interface: "bridge-hotspot" },
            ],
        });

        assert.strictEqual(res.autoCreated, 1);
        assert.strictEqual(res.pppoe, undefined);

        const pppoeCount = Number(await R.getCell(
            "SELECT COUNT(*) FROM inventory_assets WHERE device_type = ?",
            [PppoeCustomerService.PPPOE_DEVICE_TYPE]
        ));
        assert.strictEqual(pppoeCount, 0);
    });

    test("2) upserts PPPoE customers by (region, username), attaches PPPoE+Region tags, adds to X NET group, strips secrets, handles bidirectional MAC-SN matching, and handles offline transition", async () => {
        // Seed an existing ONU with MAC 00:11:22:33:44:41 and serial_number HWTC-ONU-0041
        // to verify BOTH: (a) PPPoE caller-id matching ONU MAC auto-populates SN without UNIQUE error,
        // and (b) no false MAC-swap alert is triggered.
        await InventoryAssetService.createAsset({
            asset_code: "172.16.11.41",
            mac_address: "00:11:22:33:44:41",
            serial_number: "HWTC-ONU-0041",
            device_type: "standard",
            warehouse_location: "Brookside",
        }, "admin");

        const report1 = await DiscoveryService.ingestReport({
            region: "Brookside",
            source: "mikrotik-ros7",
            hosts: [
                { ip: "172.16.11.41", mac: "00:11:22:33:44:41", interface: "bridge-hotspot" },
            ],
            pppoe: [
                {
                    name: "alice.ndungu",
                    address: "192.168.185.21",
                    "caller-id": "00:11:22:33:44:41", // matches ONU MAC -> should auto-fill HWTC-ONU-0041
                    uptime: "1d02:15:00",
                    service: "pppoe",
                    profile: "50Mbps",
                    password: "SHOULD_NEVER_BE_STORED",
                },
                {
                    name: "bob.kamau",
                    address: "192.168.185.22",
                    "caller-id": "66:77:88:99:AA:BB", // unmatched MAC -> SN stays null until ONU is added later
                    uptime: "03:40:10",
                    service: "pppoe",
                },
                {
                    name: "carol.tr069",
                    address: "192.168.185.23",
                    "caller-id": "66:77:88:99:AA:CC",
                    sn: "TR069-SN-9901", // explicit SN from TR-069 source -> saved directly
                    uptime: "05:00:00",
                    service: "pppoe",
                },
            ],
        });

        assert.strictEqual(report1.matched, 1);
        assert.strictEqual(report1.macChanged, 0);
        assert.ok(report1.pppoe);
        assert.strictEqual(report1.pppoe.received, 3);
        assert.strictEqual(report1.pppoe.online, 3);
        assert.strictEqual(report1.pppoe.created, 3);
        assert.strictEqual(report1.pppoe.markedOffline, 0);

        const alice = await PppoeCustomerService.findByRegionAndUsername("Brookside", "alice.ndungu");
        const bob = await PppoeCustomerService.findByRegionAndUsername("Brookside", "bob.kamau");
        const carol = await PppoeCustomerService.findByRegionAndUsername("Brookside", "carol.tr069");
        assert.ok(alice && bob && carol);
        assert.strictEqual(alice.device_type, "pppoe_customer");
        assert.strictEqual(alice.asset_code, "alice.ndungu");
        assert.strictEqual(alice.warehouse_location, "Brookside");
        // Colliding MAC stays null on inventory_assets.mac_address but is preserved in custom_json.pppoe_caller_id
        assert.strictEqual(alice.mac_address, null);
        // Forward MAC -> SN auto-match populated Alice's SN from matching ONU
        assert.strictEqual(alice.serial_number, "HWTC-ONU-0041");
        // Unmatched Bob has empty SN
        assert.strictEqual(bob.serial_number, null);
        // Explicit TR-069 sn field saved directly on Carol
        assert.strictEqual(carol.serial_number, "TR069-SN-9901");

        // Reverse sync: adding ONU asset later with Bob's MAC (no UNIQUE conflict with PPPoE row!) + updating SN automatically fills Bob's SN
        const bobOnu = await InventoryAssetService.createAsset({
            asset_code: "172.16.11.88",
            mac_address: "66:77:88:99:AA:BB",
            serial_number: null,
            device_type: "standard",
            warehouse_location: "Brookside",
        }, "admin");
        assert.strictEqual((await PppoeCustomerService.findByRegionAndUsername("Brookside", "bob.kamau")).serial_number, null);
        // Update ONU with SN -> reverse-syncs to Bob!
        await InventoryAssetService.updateAsset(bobOnu.id, { serial_number: "ZTEG-BOB-8899" }, "admin");
        const bobAfterReverseSync = await PppoeCustomerService.findByRegionAndUsername("Brookside", "bob.kamau");
        assert.strictEqual(bobAfterReverseSync.serial_number, "ZTEG-BOB-8899");

        const aliceCfg = JSON.parse(alice.custom_json);
        assert.strictEqual(aliceCfg.pppoe_caller_id, "00:11:22:33:44:41");
        assert.strictEqual(aliceCfg.pppoe_sn, "HWTC-ONU-0041");
        assert.strictEqual(aliceCfg.pppoe_profile, "50Mbps");
        assert.strictEqual(aliceCfg.pppoe_uptime, "1d02:15:00");
        assert.strictEqual(aliceCfg.pppoe_online, true);
        assert.strictEqual(aliceCfg.password, undefined);

        // Verify Monitor.preparePreloadData + toJSON exposes serialNumber for MapPopup
        const Monitor = require("../../server/model/monitor");
        const aliceBean = await R.findOne("monitor", " id = ? ", [alice.current_monitor_id]);
        const preload = await Monitor.preparePreloadData([aliceBean]);
        assert.strictEqual(aliceBean.toJSON(preload).serialNumber, "HWTC-ONU-0041");

        // Verify linked monitors: username (NOT IP), type=push, role=pppoe_customer, tags=[Brookside, PPPoE], status=UP(1)
        const aliceMon = await R.getRow("SELECT * FROM monitor WHERE id = ?", [alice.current_monitor_id]);
        assert.strictEqual(aliceMon.name, "alice.ndungu");
        assert.strictEqual(aliceMon.type, "push");
        assert.strictEqual(aliceMon.hostname, "192.168.185.21");
        assert.deepStrictEqual(await getMonitorTagNames(aliceMon.id), ["Brookside", "PPPoE"]);
        assert.strictEqual((await getLatestHeartbeatStatus(aliceMon.id)).status, 1);

        const aliceMa = await R.getRow("SELECT * FROM monitor_assets WHERE monitor_id = ?", [aliceMon.id]);
        assert.strictEqual(aliceMa.role, "pppoe_customer");
        assert.strictEqual(aliceMa.pppoe_username, "alice.ndungu");
        assert.strictEqual(aliceMa.mac_address, "00:11:22:33:44:41");

        // Verify both PPPoE customers appear in X NET status page under Brookside group
        const xnet = await R.findOne("status_page", " slug = ? ", ["xnet"]);
        assert.ok(xnet);
        const brooksideGroup = await R.getRow(
            "SELECT id, name FROM `group` WHERE status_page_id = ? AND name = ?",
            [xnet.id, "Brookside"]
        );
        assert.ok(brooksideGroup);
        const groupMonIds = (await R.getCol(
            "SELECT monitor_id FROM monitor_group WHERE group_id = ?",
            [brooksideGroup.id]
        )).map(Number);
        assert.ok(groupMonIds.includes(Number(alice.current_monitor_id)));
        assert.ok(groupMonIds.includes(Number(bob.current_monitor_id)));

        // Admin edits Alice's coordinates — next report must preserve coordinates AND not duplicate
        await R.exec(
            "UPDATE inventory_assets SET latitude = ?, longitude = ? WHERE id = ?",
            [-1.2605, 36.8011, alice.id]
        );
        await R.exec(
            "UPDATE monitor_assets SET lat = ?, lng = ? WHERE monitor_id = ?",
            [-1.2605, 36.8011, alice.current_monitor_id]
        );

        // Same username in ANOTHER region creates a separate record (uniqueness is Region + Username)
        const athiReport = await DiscoveryService.ingestReport({
            region: "ATHI RIVER",
            pppoe: [
                { name: "alice.ndungu", address: "192.168.185.55", "caller-id": "11:22:33:44:55:66", uptime: "00:10:00", service: "pppoe" },
            ],
        });
        assert.strictEqual(athiReport.pppoe.created, 1);
        const athiAlice = await PppoeCustomerService.findByRegionAndUsername("ATHI RIVER", "alice.ndungu");
        assert.ok(athiAlice && athiAlice.id !== alice.id);

        // Second Brookside report: Alice stays online with new IP/uptime; Bob is ABSENT -> Bob marked offline!
        const report2 = await DiscoveryService.ingestReport({
            region: "Brookside",
            hosts: [],
            pppoe: [
                {
                    name: "alice.ndungu",
                    address: "192.168.185.29",
                    "caller-id": "00:11:22:33:44:41",
                    uptime: "1d02:20:00",
                    service: "pppoe",
                },
            ],
        });

        assert.strictEqual(report2.pppoe.created, 0);
        assert.strictEqual(report2.pppoe.updated, 1);
        assert.strictEqual(report2.pppoe.markedOffline, 2);

        // Alice: updated IP, still UP, coordinates preserved
        const aliceAfter = await PppoeCustomerService.findByRegionAndUsername("Brookside", "alice.ndungu");
        assert.strictEqual(Number(aliceAfter.latitude), -1.2605);
        assert.strictEqual(Number(aliceAfter.longitude), 36.8011);
        const aliceMaAfter = await R.getRow("SELECT lat, lng FROM monitor_assets WHERE monitor_id = ?", [aliceAfter.current_monitor_id]);
        assert.strictEqual(Number(aliceMaAfter.lat), -1.2605);
        assert.strictEqual(Number(aliceMaAfter.lng), 36.8011);
        assert.strictEqual(await R.getCell("SELECT hostname FROM monitor WHERE id = ?", [aliceAfter.current_monitor_id]), "192.168.185.29");
        assert.strictEqual((await getLatestHeartbeatStatus(aliceAfter.current_monitor_id)).status, 1);

        // Bob: marked offline in asset custom_json AND monitor heartbeat = DOWN (0)
        const bobAfter = await PppoeCustomerService.findByRegionAndUsername("Brookside", "bob.kamau");
        const bobCfgAfter = JSON.parse(bobAfter.custom_json);
        assert.strictEqual(bobCfgAfter.pppoe_online, false);
        assert.strictEqual((await getLatestHeartbeatStatus(bobAfter.current_monitor_id)).status, 0);

        // ATHI RIVER Alice was NOT affected by Brookside report (still online / UP)
        assert.strictEqual((await getLatestHeartbeatStatus(athiAlice.current_monitor_id)).status, 1);

        // Startup IP-name normalization never renames PPPoE customer monitors to IP
        const normRes = await StatusPageService.normalizeDeployedInventoryMonitorNames();
        assert.strictEqual(normRes.renamed, 0);
        assert.strictEqual(await R.getCell("SELECT name FROM monitor WHERE id = ?", [aliceAfter.current_monitor_id]), "alice.ndungu");
    });

    test("3) regression: accepts camelCase callerId field in both ingestReport and upsertPppoeCustomer, saves MAC, and auto-matches ONU SN", async () => {
        // Via DiscoveryService.ingestReport with ONLY `callerId` (no mac / caller_id / caller-id)
        const report = await DiscoveryService.ingestReport({
            region: "Brookside",
            source: "mikrotik-ros7",
            pppoe_full_snapshot: false,
            hosts: [],
            pppoe: [
                {
                    name: "test.camel.ingest",
                    address: "192.168.185.91",
                    callerId: "00:11:22:33:44:41",
                    uptime: "01:05:00",
                    service: "pppoe",
                },
            ],
        });

        assert.strictEqual(report.pppoe.created, 1);
        const ingestRow = await PppoeCustomerService.findByRegionAndUsername("Brookside", "test.camel.ingest");
        assert.ok(ingestRow);
        const ingestCfg = JSON.parse(ingestRow.custom_json);
        assert.strictEqual(ingestCfg.pppoe_caller_id, "00:11:22:33:44:41");
        assert.strictEqual(ingestRow.serial_number, "HWTC-ONU-0041");
        const ingestMa = await R.getRow("SELECT mac_address FROM monitor_assets WHERE monitor_id = ?", [ingestRow.current_monitor_id]);
        assert.strictEqual(ingestMa.mac_address, "00:11:22:33:44:41");

        // Direct upsertPppoeCustomer with ONLY `callerId`
        await PppoeCustomerService.upsertPppoeCustomer({
            region: "Brookside",
            name: "test.camel.direct",
            address: "192.168.185.92",
            callerId: "66:77:88:99:aa:bb",
            uptime: "00:12:00",
            service: "pppoe",
        });

        const directRow = await PppoeCustomerService.findByRegionAndUsername("Brookside", "test.camel.direct");
        assert.ok(directRow);
        const directCfg = JSON.parse(directRow.custom_json);
        assert.strictEqual(directCfg.pppoe_caller_id, "66:77:88:99:AA:BB");
        assert.strictEqual(directRow.serial_number, "ZTEG-BOB-8899");
        const directMa = await R.getRow("SELECT mac_address FROM monitor_assets WHERE monitor_id = ?", [directRow.current_monitor_id]);
        assert.strictEqual(directMa.mac_address, "66:77:88:99:AA:BB");
    });
});
