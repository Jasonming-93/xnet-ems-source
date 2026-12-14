const { describe, test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const { R } = require("redbean-node");
const TestDB = require("../mock-testdb");
const StatusPageService = require("../../server/services/StatusPageService");
const InventoryAssetService = require("../../server/services/InventoryAssetService");
const MonitorOrchestrator = require("../../server/core/orchestrator/MonitorOrchestrator");
const { UptimeKumaServer } = require("../../server/uptime-kuma-server");
const { inventorySocketHandler } = require("../../server/socket-handlers/inventory-socket-handler");

const TEST_DIR = "./data/test-auto-status-page";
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

async function createMonitor(userId, name, hostname) {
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
    return bean.id;
}

async function getXnetGroupsWithMonitors() {
    const sp = await R.findOne("status_page", " slug = ? ", [StatusPageService.DEFAULT_STATUS_PAGE_SLUG]);
    if (!sp) return { statusPage: null, groups: [] };

    const groups = await R.getAll(
        "SELECT id, name, weight FROM `group` WHERE status_page_id = ? AND public = 1 ORDER BY weight ASC, id ASC",
        [sp.id]
    );
    const result = [];
    for (const g of groups) {
        const monitorIds = await R.getCol(
            "SELECT monitor_id FROM monitor_group WHERE group_id = ? ORDER BY weight ASC, id ASC",
            [g.id]
        );
        result.push({ id: g.id, name: g.name, monitorIds: monitorIds.map(Number) });
    }
    return { statusPage: sp, groups: result };
}

function createMockInventorySocket(userId) {
    const handlers = {};
    const emittedStatusPages = [];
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
                    if (event === "statusPageList") {
                        emittedStatusPages.push(payload);
                    }
                },
            };
        },
    };
    const mockServer = {
        async sendUpdateMonitorIntoList() {},
        async sendDeleteMonitorFromList() {},
    };
    inventorySocketHandler(socket, mockServer, io, {
        checkLogin(s) {
            if (!s.userID) throw new Error("You are not logged in.");
        },
    });
    return {
        emittedStatusPages,
        call(event, payload) {
            return new Promise((resolve) => handlers[event](payload, resolve));
        },
    };
}

describe("Auto-Generated Default Status Page (X NET / slug: xnet)", () => {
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

    test("1) auto-creates default status page 'X NET' (slug 'xnet') idempotently", async () => {
        const beforeSp = await R.findOne("status_page", " slug = ? ", ["xnet"]);
        assert.strictEqual(beforeSp, null);

        const first = await StatusPageService.ensureDefaultStatusPage();
        assert.strictEqual(first.created, true);
        assert.strictEqual(first.statusPage.slug, "xnet");
        assert.strictEqual(first.statusPage.title, "X NET");
        assert.strictEqual(Number(first.statusPage.published), 1);

        const second = await StatusPageService.ensureDefaultStatusPage();
        assert.strictEqual(second.created, false);
        assert.strictEqual(second.statusPage.id, first.statusPage.id);
    });

    test("2) binding inventory assets groups deployed monitors by region and stays idempotent", async () => {
        const sock = createMockInventorySocket(userId);

        const a1 = await InventoryAssetService.createAsset({
            asset_code: "172.16.11.41",
            mac_address: "AA:BB:CC:11:00:41",
            warehouse_location: "Brookside",
        });
        const a2 = await InventoryAssetService.createAsset({
            asset_code: "172.16.11.42",
            mac_address: "AA:BB:CC:11:00:42",
            warehouse_location: "Brookside",
        });
        const a3 = await InventoryAssetService.createAsset({
            asset_code: "172.16.12.10",
            mac_address: "AA:BB:CC:12:00:10",
            warehouse_location: "Kilimani",
        });

        const m1 = await createMonitor(userId, "Brookside 172.16.11.41", "172.16.11.41");
        const m2 = await createMonitor(userId, "Brookside 172.16.11.42", "172.16.11.42");
        const m3 = await createMonitor(userId, "Kilimani 172.16.12.10", "172.16.12.10");

        const r1 = await sock.call("bindInventoryAsset", { id: a1.id, monitor_id: m1 });
        assert.strictEqual(r1.ok, true);
        // Re-binding the same monitor (simulating auto-bind + explicit bind) must remain idempotent
        const r1Dup = await sock.call("bindInventoryAsset", { id: a1.id, monitor_id: m1 });
        assert.strictEqual(r1Dup.ok, true);

        const r2 = await sock.call("bindInventoryAsset", { id: a2.id, monitor_id: m2 });
        assert.strictEqual(r2.ok, true);

        const r3 = await sock.call("bindInventoryAsset", { id: a3.id, monitor_id: m3 });
        assert.strictEqual(r3.ok, true);

        const { groups } = await getXnetGroupsWithMonitors();
        assert.strictEqual(groups.length, 2);

        const brookside = groups.find((g) => g.name === "Brookside");
        const kilimani = groups.find((g) => g.name === "Kilimani");
        assert.ok(brookside, "Brookside group should exist");
        assert.ok(kilimani, "Kilimani group should exist");
        assert.deepStrictEqual(brookside.monitorIds, [m1, m2]);
        assert.deepStrictEqual(kilimani.monitorIds, [m3]);

        // 3) Unbind one Brookside monitor -> group remains with remaining monitor
        const u1 = await sock.call("unbindInventoryAsset", { id: a1.id });
        assert.strictEqual(u1.ok, true);
        let afterState = await getXnetGroupsWithMonitors();
        assert.deepStrictEqual(
            afterState.groups.find((g) => g.name === "Brookside").monitorIds,
            [m2]
        );

        // Unbind second Brookside monitor -> Brookside becomes empty and is auto-deleted
        const u2 = await sock.call("unbindInventoryAsset", { id: a2.id });
        assert.strictEqual(u2.ok, true);
        afterState = await getXnetGroupsWithMonitors();
        assert.strictEqual(
            afterState.groups.find((g) => g.name === "Brookside"),
            undefined,
            "Empty Brookside group should be auto-deleted on unbind"
        );
        assert.strictEqual(afterState.groups.length, 1);
        assert.strictEqual(afterState.groups[0].name, "Kilimani");

        // Deleting Kilimani monitor via MonitorOrchestrator removes it & deletes empty Kilimani group
        await MonitorOrchestrator.deleteMonitorOrchestrated(m3, userId);
        afterState = await getXnetGroupsWithMonitors();
        assert.strictEqual(
            afterState.groups.length,
            0,
            "Empty Kilimani group should be auto-deleted when monitor is deleted"
        );
    });

    test("3) backfills pre-existing deployed inventory monitors on startup / first access and updates region on edit", async () => {
        // Simulate pre-existing deployed inventory monitors BEFORE default status page exists
        await R.exec("DELETE FROM monitor_group");
        await R.exec("DELETE FROM `group`");
        await R.exec("DELETE FROM status_page WHERE slug = 'xnet'");

        const legacyAsset = await InventoryAssetService.createAsset({
            asset_code: "172.16.20.50",
            mac_address: "AA:BB:CC:20:00:50",
            warehouse_location: "Westlands",
        });
        const legacyMonitorId = await createMonitor(userId, "Westlands 172.16.20.50", "172.16.20.50");
        await InventoryAssetService.bindMonitor(legacyAsset.id, legacyMonitorId, String(userId));

        // Unbound / staging asset should NOT be added to status page
        await InventoryAssetService.createAsset({
            asset_code: "172.16.20.99",
            mac_address: "AA:BB:CC:20:00:99",
            warehouse_location: "Westlands",
            lifecycle_state: "inventory",
        });

        // Trigger startup / first-access sync
        const syncRes = await StatusPageService.ensureDefaultStatusPageAndSyncDeployed();
        assert.strictEqual(syncRes.created, true);
        assert.strictEqual(syncRes.syncedCount, 1);

        let state = await getXnetGroupsWithMonitors();
        assert.strictEqual(state.statusPage.title, "X NET");
        assert.strictEqual(state.groups.length, 1);
        assert.strictEqual(state.groups[0].name, "Westlands");
        assert.deepStrictEqual(state.groups[0].monitorIds, [legacyMonitorId]);

        // Updating asset region moves monitor to new group and deletes empty old group
        const sock = createMockInventorySocket(userId);
        const upd = await sock.call("updateInventoryAsset", {
            id: legacyAsset.id,
            warehouse_location: "Brookside",
        });
        assert.strictEqual(upd.ok, true);

        state = await getXnetGroupsWithMonitors();
        assert.strictEqual(state.groups.length, 1);
        assert.strictEqual(state.groups[0].name, "Brookside");
        assert.deepStrictEqual(state.groups[0].monitorIds, [legacyMonitorId]);
    });
});
