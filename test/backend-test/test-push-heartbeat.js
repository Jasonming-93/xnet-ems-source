const { describe, test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const dayjs = require("dayjs");
const utc = require("dayjs/plugin/utc");
const { R } = require("redbean-node");
const TestDB = require("../mock-testdb");
const Monitor = require("../../server/model/monitor");
const InventoryAssetService = require("../../server/services/InventoryAssetService");
const DiscoveryService = require("../../server/services/DiscoveryService");
const PppoeCustomerService = require("../../server/services/PppoeCustomerService");
const DiscoveryHeartbeatService = require("../../server/services/DiscoveryHeartbeatService");
const { UP, DOWN } = require("../../src/util");

dayjs.extend(utc);

const TEST_DIR = "./data/test-push-heartbeat";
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

async function seedDeployedPingOnu(userId, { ip, mac, region = "Brookside", extraTags = null, extraCustom = {} }) {
    const mon = R.dispense("monitor");
    mon.user_id = userId;
    mon.type = "ping";
    mon.name = ip;
    mon.hostname = ip;
    mon.url = `http://${ip}`;
    mon.interval = 60;
    mon.retryInterval = 60;
    mon.maxretries = 2;
    mon.timeout = 10;
    mon.resendInterval = 0;
    mon.active = 1;
    await R.store(mon);

    await R.exec(
        "INSERT INTO monitor_assets (monitor_id, lat, lng, role, mac_address, district) VALUES (?, ?, ?, ?, ?, ?)",
        [mon.id, -1.2921, 36.8219, "standard", mac || null, region]
    );

    const asset = await InventoryAssetService.createAsset({
        asset_code: ip,
        mac_address: mac || null,
        device_type: "standard",
        lifecycle_state: "deployed",
        warehouse_location: region,
        current_monitor_id: mon.id,
        tags_json: extraTags,
        custom_json: {
            monitor_type: "ping",
            hostname: ip,
            last_known_ip: ip,
            region,
            ...extraCustom,
        },
    }, String(userId));

    return { assetId: asset.id, monitorId: mon.id };
}

async function getLatestHeartbeat(monitorId) {
    const row = await R.getRow(
        "SELECT id, status, msg, important, time FROM heartbeat WHERE monitor_id = ? ORDER BY time DESC, id DESC LIMIT 1",
        [monitorId]
    );
    return row ? { ...row, status: Number(row.status), important: Boolean(row.important) } : null;
}

describe("Push-Driven Discovery Heartbeats & 11-Minute Staleness Watchdog", () => {
    let userId;
    let origSendNotification;
    const notifications = [];

    before(async () => {
        fs.rmSync(TEST_DIR, { recursive: true, force: true });
        await testDb.create();
        userId = await seedUser();

        origSendNotification = Monitor.sendNotification;
        Monitor.sendNotification = async (isFirstBeat, monitor, heartbeat) => {
            notifications.push({
                isFirstBeat,
                monitorId: Number(monitor.id),
                name: monitor.name,
                status: Number(heartbeat.status),
                msg: heartbeat.msg,
            });
        };
    });

    after(async () => {
        Monitor.sendNotification = origSendNotification;
        DiscoveryHeartbeatService.stopWatchdog();
        await testDb.destroy();
        fs.rmSync(TEST_DIR, { recursive: true, force: true });
    });

    test("1) reporting deployed Ping ONU .41 converts ping -> push (stopping active ping timer), writes UP heartbeat, and emits socket event", async () => {
        notifications.length = 0;
        const { assetId, monitorId } = await seedDeployedPingOnu(userId, {
            ip: "172.16.11.41",
            mac: "00:11:22:33:44:41",
            region: "Brookside",
        });

        // Simulate an active running ping monitor in server.monitorList + socket room capture
        let oldPingStopped = false;
        const emittedHeartbeats = [];
        const mockIo = {
            to(room) {
                return {
                    emit(event, payload) {
                        if (event === "heartbeat") {
                            emittedHeartbeats.push({ room, payload });
                        }
                    },
                };
            },
        };
        const mockServer = {
            io: mockIo,
            monitorList: {
                [monitorId]: {
                    async stop() {
                        oldPingStopped = true;
                    },
                },
            },
        };

        // Pre-seed a prior DOWN beat (simulating failed ICMP ping on fnOS before push heartbeat)
        const downBeat = R.dispense("heartbeat");
        downBeat.monitor_id = monitorId;
        downBeat.status = DOWN;
        downBeat.msg = "ping timeout";
        downBeat.important = true;
        downBeat.time = R.isoDateTimeMillis(dayjs.utc("2026-12-13T10:00:00Z"));
        await R.store(downBeat);

        const t0 = "2026-12-13 10:05:00";
        const res = await DiscoveryService.ingestReport(
            {
                region: "Brookside",
                source: "mikrotik-ros7",
                hosts: [{ ip: "172.16.11.41", mac: "00:11:22:33:44:41", interface: "bridge-hotspot" }],
            },
            "10.0.0.1",
            { io: mockIo, server: mockServer, now: t0 }
        );

        assert.strictEqual(res.matched, 1);
        assert.strictEqual(res.heartbeatsUpdated, 1);
        assert.strictEqual(res.convertedMonitors, 1);
        assert.strictEqual(oldPingStopped, true, "Old active ping monitor must be stopped upon conversion");

        // Monitor converted cleanly to native push (Brookside interval=90s, maxretries=0, push_token populated)
        const monRow = await R.getRow("SELECT type, interval, maxretries, push_token FROM monitor WHERE id = ?", [monitorId]);
        assert.strictEqual(monRow.type, "push");
        assert.strictEqual(Number(monRow.interval), 90);
        assert.strictEqual(Number(monRow.maxretries), 0);
        assert.ok(monRow.push_token && monRow.push_token.length >= 16);

        // Latest heartbeat is UP with socket event emitted and recovery notification fired
        const latest = await getLatestHeartbeat(monitorId);
        assert.strictEqual(latest.status, UP);
        assert.strictEqual(latest.important, true);
        assert.match(latest.msg, /MikroTik Discovery Online/);
        assert.strictEqual(emittedHeartbeats.length, 1);
        assert.strictEqual(emittedHeartbeats[0].payload.status, UP);
        assert.strictEqual(notifications.length, 1);
        assert.strictEqual(notifications[0].monitorId, monitorId);
        assert.strictEqual(notifications[0].status, UP);

        // Asset metadata synced
        const assetAfter = await InventoryAssetService.getAsset(assetId);
        const cfg = JSON.parse(assetAfter.custom_json);
        assert.strictEqual(cfg.last_seen_at, t0);
        assert.strictEqual(cfg.discovery_online, true);
        assert.strictEqual(cfg.monitor_type, "push");

        // Stop the newly started push timer inside mockServer so test exits cleanly
        if (mockServer.monitorList[monitorId]?.stop) {
            await mockServer.monitorList[monitorId].stop();
        }
    });

    test("2) multi-batch ONU reporting does NOT falsely mark devices in other batches offline; >11m stale marks DOWN + notifies, then recovers on next report", async () => {
        notifications.length = 0;
        const onu41 = await R.getRow("SELECT id, current_monitor_id FROM inventory_assets WHERE asset_code = ?", ["172.16.11.41"]);
        const onu42 = await seedDeployedPingOnu(userId, {
            ip: "172.16.11.42",
            mac: "00:11:22:33:44:42",
            region: "Brookside",
        });

        // Batch 1 at 10:10:00 reports ONLY .41 (full_snapshot: false)
        await DiscoveryService.ingestReport(
            {
                region: "Brookside",
                full_snapshot: false,
                hosts: [{ ip: "172.16.11.41", mac: "00:11:22:33:44:41" }],
            },
            null,
            { now: "2026-12-13 10:10:00" }
        );

        // Batch 2 at 10:10:10 reports ONLY .42 (full_snapshot: false) -> MUST NOT mark .41 offline!
        await DiscoveryService.ingestReport(
            {
                region: "Brookside",
                full_snapshot: false,
                hosts: [{ ip: "172.16.11.42", mac: "00:11:22:33:44:42" }],
            },
            null,
            { now: "2026-12-13 10:10:10" }
        );

        assert.strictEqual((await getLatestHeartbeat(onu41.current_monitor_id)).status, UP);
        assert.strictEqual((await getLatestHeartbeat(onu42.monitorId)).status, UP);

        // At 10:11:20 (80s since .41 last_seen < 90s Brookside threshold), sweep must NOT mark either offline
        const sweepBeforeStale = await DiscoveryHeartbeatService.sweepStaleMonitors({ now: "2026-12-13 10:11:20" });
        assert.strictEqual(sweepBeforeStale.markedDown, 0);
        assert.strictEqual((await getLatestHeartbeat(onu41.current_monitor_id)).status, UP);
        assert.strictEqual((await getLatestHeartbeat(onu42.monitorId)).status, UP);

        // At 10:11:30, .42 is reported again, while .41 is NOT reported
        await DiscoveryService.ingestReport(
            {
                region: "Brookside",
                full_snapshot: false,
                hosts: [{ ip: "172.16.11.42", mac: "00:11:22:33:44:42" }],
            },
            null,
            { now: "2026-12-13 10:11:30" }
        );

        // At 10:11:40 (100s since .41's last_seen_at > 90s; .42 is only 10s old):
        // ONLY .41 goes DOWN and triggers normal notification; .42 stays UP!
        notifications.length = 0;
        const sweepAfterStale = await DiscoveryHeartbeatService.sweepStaleMonitors({ now: "2026-12-13 10:11:40" });
        assert.strictEqual(sweepAfterStale.markedDown, 1);
        assert.deepStrictEqual(sweepAfterStale.monitorIds, [Number(onu41.current_monitor_id)]);
        assert.strictEqual(sweepAfterStale.notified, 1);

        const beat41Down = await getLatestHeartbeat(onu41.current_monitor_id);
        assert.strictEqual(beat41Down.status, DOWN);
        assert.strictEqual(beat41Down.important, true);
        assert.match(beat41Down.msg, /ONU Offline/);
        assert.strictEqual((await getLatestHeartbeat(onu42.monitorId)).status, UP);

        assert.strictEqual(notifications.length, 1);
        assert.strictEqual(notifications[0].monitorId, Number(onu41.current_monitor_id));
        assert.strictEqual(notifications[0].status, DOWN);

        // Repeat sweep at 10:12:00 does NOT spam duplicate DOWN notifications for already-DOWN .41 (.42 is 30s old)
        notifications.length = 0;
        const repeatSweep = await DiscoveryHeartbeatService.sweepStaleMonitors({ now: "2026-12-13 10:12:00" });
        assert.strictEqual(repeatSweep.markedDown, 0);
        assert.strictEqual(notifications.length, 0);

        // When .41 reappears at 10:12:15, it immediately recovers to UP and fires recovery notification
        await DiscoveryService.ingestReport(
            {
                region: "Brookside",
                full_snapshot: false,
                hosts: [{ ip: "172.16.11.41", mac: "00:11:22:33:44:41" }],
            },
            null,
            { now: "2026-12-13 10:12:15" }
        );
        assert.strictEqual((await getLatestHeartbeat(onu41.current_monitor_id)).status, UP);
        assert.strictEqual(notifications.length, 1);
        assert.strictEqual(notifications[0].status, UP);
    });

    test("3) PPPoE preserves full-snapshot immediate offline AND goes DOWN + notifies on >11m regional reporter silence", async () => {
        notifications.length = 0;

        // Report 2 PPPoE customers online at 11:00:00
        await DiscoveryService.ingestReport(
            {
                region: "Brookside",
                hosts: [],
                pppoe: [
                    { name: "alice.hb", address: "192.168.185.31", callerId: "AA:11:22:33:44:01", uptime: "01:00:00", service: "pppoe" },
                    { name: "bob.hb", address: "192.168.185.32", callerId: "AA:11:22:33:44:02", uptime: "02:00:00", service: "pppoe" },
                ],
            },
            null,
            { now: "2026-12-13 11:00:00" }
        );

        const alice = await PppoeCustomerService.findByRegionAndUsername("Brookside", "alice.hb");
        const bob = await PppoeCustomerService.findByRegionAndUsername("Brookside", "bob.hb");
        assert.strictEqual((await getLatestHeartbeat(alice.current_monitor_id)).status, UP);
        assert.strictEqual((await getLatestHeartbeat(bob.current_monitor_id)).status, UP);

        // Full-snapshot report at 11:05:00 omitting bob.hb -> bob immediately marked DOWN + notification fired
        notifications.length = 0;
        await DiscoveryService.ingestReport(
            {
                region: "Brookside",
                hosts: [],
                pppoe: [
                    { name: "alice.hb", address: "192.168.185.31", callerId: "AA:11:22:33:44:01", uptime: "01:05:00", service: "pppoe" },
                ],
            },
            null,
            { now: "2026-12-13 11:05:00" }
        );
        assert.strictEqual((await getLatestHeartbeat(alice.current_monitor_id)).status, UP);
        assert.strictEqual((await getLatestHeartbeat(bob.current_monitor_id)).status, DOWN);
        assert.strictEqual(notifications.some((n) => n.monitorId === Number(bob.current_monitor_id) && n.status === DOWN), true);

        // Now entire Brookside MikroTik goes silent -> at 11:17:00 (12m after alice's last_seen_at),
        // watchdog marks alice.hb (AND stale Brookside ONUs) DOWN + triggers notifications!
        notifications.length = 0;
        const outageSweep = await DiscoveryHeartbeatService.sweepStaleMonitors({ now: "2026-12-13 11:17:00" });
        assert.ok(outageSweep.monitorIds.includes(Number(alice.current_monitor_id)));
        assert.strictEqual((await getLatestHeartbeat(alice.current_monitor_id)).status, DOWN);
        const aliceAfter = await PppoeCustomerService.findByRegionAndUsername("Brookside", "alice.hb");
        assert.strictEqual(JSON.parse(aliceAfter.custom_json).pppoe_online, false);
        assert.strictEqual(notifications.some((n) => n.monitorId === Number(alice.current_monitor_id) && n.status === DOWN), true);
    });

    test("4) matches MAC-less deployed ONU by (region + management IP), and startup backfill ignores manual & TEST-DATA monitors", async () => {
        // Deployed ONU with region + IP but no MAC yet
        const maclessOnu = await seedDeployedPingOnu(userId, {
            ip: "172.16.11.55",
            mac: null,
            region: "Brookside",
        });

        const res = await DiscoveryService.ingestReport(
            {
                region: "Brookside",
                hosts: [{ ip: "172.16.11.55", mac: "CC:DD:EE:11:22:55" }],
            },
            null,
            { now: "2026-12-13 12:00:00" }
        );
        assert.strictEqual(res.matched, 1);
        assert.strictEqual(res.heartbeatsUpdated, 1);
        assert.strictEqual((await getLatestHeartbeat(maclessOnu.monitorId)).status, UP);

        // Seed 3 monitors for startup backfill test:
        // (a) pre-discovered deployed Ping ONU -> SHOULD convert to push (interval=660)
        const legacyDiscovered = await seedDeployedPingOnu(userId, {
            ip: "172.16.11.66",
            mac: "AA:BB:CC:00:00:66",
            region: "Brookside",
            extraCustom: { last_seen_at: "2026-12-13 12:00:00", discovery_region: "Brookside" },
        });
        // (b) TEST-DATA deployed Ping ONU -> MUST NOT convert or be swept
        const testFixture = await seedDeployedPingOnu(userId, {
            ip: "172.16.11.99",
            mac: "AA:BB:CC:00:00:99",
            region: "Brookside",
            extraTags: ["Brookside", "TEST-DATA"],
            extraCustom: { test_data_tag: "TEST-DATA", last_seen_at: "2026-12-13 10:00:00" },
        });
        // (c) Manual non-inventory Ping monitor -> MUST NOT convert
        const manualMon = R.dispense("monitor");
        manualMon.user_id = userId;
        manualMon.type = "ping";
        manualMon.name = "Google DNS";
        manualMon.hostname = "8.8.8.8";
        manualMon.interval = 60;
        manualMon.active = 1;
        await R.store(manualMon);

        const backfill = await DiscoveryHeartbeatService.backfillDiscoveryDrivenMonitors();
        assert.strictEqual(backfill.converted, 1);
        assert.strictEqual(await R.getCell("SELECT type FROM monitor WHERE id = ?", [legacyDiscovered.monitorId]), "push");
        assert.strictEqual(Number(await R.getCell("SELECT interval FROM monitor WHERE id = ?", [legacyDiscovered.monitorId])), 90);
        assert.strictEqual(await R.getCell("SELECT type FROM monitor WHERE id = ?", [testFixture.monitorId]), "ping");
        assert.strictEqual(await R.getCell("SELECT type FROM monitor WHERE id = ?", [manualMon.id]), "ping");
    });
});
