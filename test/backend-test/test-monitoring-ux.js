const { describe, it, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { R } = require("redbean-node");
const Database = require("../../server/database");
const MonitoringOverviewService = require("../../server/services/MonitoringOverviewService");
const { inventorySocketHandler } = require("../../server/socket-handlers/inventory-socket-handler");

describe("Monitoring UX & Overview Service", () => {
    let tmpDir;
    let helpers;

    before(async () => {
        helpers = await import("../../src/utils/monitoringHelpers.js");
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "xnet-mon-ux-"));
        Database.initDataDir({ "data-dir": tmpDir });
        Database.writeDBConfig({ type: "sqlite" });
        await Database.connect(false, false, true);
        await Database.patch();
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

    it("sorts offline monitors and groups with offline children first", () => {
        const monitorList = {
            1: { id: 1, name: "Group-Healthy", type: "group", parent: null, active: true },
            2: { id: 2, name: "Group-Outage", type: "group", parent: null, active: true },
            3: { id: 3, name: "172.16.10.1", type: "ping", parent: 1, active: true },
            4: { id: 4, name: "172.16.11.41", type: "ping", parent: 2, active: true },
            5: { id: 5, name: "172.16.11.42", type: "ping", parent: 2, active: true },
            6: { id: 6, name: "Paused-Node", type: "ping", parent: null, active: false },
        };
        const hb = {
            3: { status: 1 },
            4: { status: 0 },
            5: { status: 1 },
        };

        const pHealthyGroup = helpers.getMonitorSortPriority(monitorList[1], hb, monitorList);
        const pOutageGroup = helpers.getMonitorSortPriority(monitorList[2], hb, monitorList);
        const pDown = helpers.getMonitorSortPriority(monitorList[4], hb, monitorList);
        const pUp = helpers.getMonitorSortPriority(monitorList[5], hb, monitorList);
        const pPaused = helpers.getMonitorSortPriority(monitorList[6], hb, monitorList);

        assert.strictEqual(pOutageGroup, 0);
        assert.strictEqual(pHealthyGroup, 2);
        assert.ok(pOutageGroup < pHealthyGroup);
        assert.ok(pDown < pUp);
        assert.ok(pUp < pPaused);
    });

    it("sorts inventory assets with deployed offline first, then pending, in-stock, online", () => {
        const assets = [
            { id: 1, lifecycle_state: "deployed", current_monitor_id: 10 }, // UP
            { id: 2, lifecycle_state: "inventory", current_monitor_id: null }, // in-stock
            { id: 3, lifecycle_state: "deployed", current_monitor_id: 11 }, // DOWN
            { id: 4, lifecycle_state: "deployed", current_monitor_id: 12 }, // PENDING
        ];
        const hb = {
            10: { status: 1 },
            11: { status: 0 },
            12: { status: 2 },
        };
        const sorted = [...assets].sort(
            (a, b) => helpers.getAssetSortPriority(a, hb) - helpers.getAssetSortPriority(b, hb)
        );
        assert.deepStrictEqual(
            sorted.map((a) => a.id),
            [3, 4, 2, 1]
        );
    });

    it("formats relative report time and detects stale >= 11 minutes", () => {
        const now = Date.parse("2026-12-13T12:00:00Z");
        const fresh = helpers.formatRelativeReportTime("2026-12-13 11:57:00", { nowMs: now, isZh: true });
        assert.strictEqual(fresh.label, "3分钟前");
        assert.strictEqual(fresh.stale, false);

        const stale = helpers.formatRelativeReportTime("2026-12-13T11:45:00Z", { nowMs: now, isZh: true });
        assert.strictEqual(stale.label, "15分钟前");
        assert.strictEqual(stale.stale, true);

        const staleEn = helpers.formatRelativeReportTime("2026-12-13T11:45:00Z", { nowMs: now, isZh: false });
        assert.strictEqual(staleEn.label, "15m ago");
        assert.strictEqual(staleEn.stale, true);
    });

    it("computes undeployedCount and whole-region stale alerts accurately via service & socket", async () => {
        const now = Date.now();
        const freshIso = new Date(now - 30 * 1000).toISOString();
        const staleIso = new Date(now - 20 * 60 * 1000).toISOString();

        // Region A (Brookside): 1 fresh + 1 stale -> region is NOT wholly silent
        await R.exec(
            "INSERT INTO inventory_assets (asset_code, lifecycle_state, warehouse_location, custom_json) VALUES (?, ?, ?, ?)",
            ["172.16.11.41", "deployed", "Brookside", JSON.stringify({ last_seen_at: freshIso })]
        );
        await R.exec(
            "INSERT INTO inventory_assets (asset_code, lifecycle_state, warehouse_location, custom_json) VALUES (?, ?, ?, ?)",
            ["172.16.11.42", "inventory", "Brookside", JSON.stringify({ last_seen_at: staleIso })]
        );

        // Region B (ATHI RIVER): all devices stale -> whole-region outage alert!
        await R.exec(
            "INSERT INTO inventory_assets (asset_code, lifecycle_state, warehouse_location, custom_json) VALUES (?, ?, ?, ?)",
            ["172.16.10.3", "staging", "ATHI RIVER", JSON.stringify({ last_seen_at: staleIso })]
        );
        await R.exec(
            "INSERT INTO inventory_assets (asset_code, lifecycle_state, warehouse_location, custom_json) VALUES (?, ?, ?, ?)",
            ["172.16.10.4", "deployed", "ATHI RIVER", JSON.stringify({ last_seen_at: staleIso })]
        );

        const overview = await MonitoringOverviewService.getOverview({ nowMs: now });
        assert.strictEqual(overview.undeployedCount, 2);
        assert.strictEqual(overview.staleRegions.length, 1);
        assert.strictEqual(overview.staleRegions[0].region, "ATHI RIVER");
        assert.strictEqual(overview.staleRegions[0].deviceCount, 2);
        assert.ok(overview.staleRegions[0].staleMinutes >= 19);

        // Verify socket handler requires login and returns overview when authenticated
        const handlers = {};
        const mockSocket = {
            userID: 1,
            actorUserId: 1,
            actorRole: "admin",
            on(evt, fn) {
                handlers[evt] = fn;
            },
        };
        inventorySocketHandler(mockSocket, {}, null, {
            checkLogin: (sock) => {
                if (!sock.userID) {
                    throw new Error("You are not logged in.");
                }
            },
        });
        assert.strictEqual(typeof handlers.getMonitoringOverview, "function");

        const res = await new Promise((resolve) => {
            handlers.getMonitoringOverview((payload) => resolve(payload));
        });
        assert.strictEqual(res.ok, true);
        assert.strictEqual(res.data.undeployedCount, 2);
        assert.strictEqual(res.data.staleRegions.length, 1);
        assert.strictEqual(res.data.staleRegions[0].region, "ATHI RIVER");
    });
});
