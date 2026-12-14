const { describe, it, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { R } = require("redbean-node");
const Database = require("../../server/database");
const RegionalMikrotikService = require("../../server/services/RegionalMikrotikService");
const StatusPageService = require("../../server/services/StatusPageService");
const StatusPage = require("../../server/model/status_page");
const { inventorySocketHandler } = require("../../server/socket-handlers/inventory-socket-handler");

describe("Regional MikroTik Roots & Topology Selector", () => {
    let tmpDir;
    let cableTypes;
    let topoHelpers;
    let deployPreset;

    before(async () => {
        cableTypes = await import("../../src/constants/cableTypes.js");
        topoHelpers = await import("../../src/utils/topologySelectorHelpers.js");
        deployPreset = await import("../../src/services/InventoryDeployPreset.js");

        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "xnet-mikrotik-topo-"));
        Database.initDataDir({ "data-dir": tmpDir });
        Database.writeDBConfig({ type: "sqlite" });
        await Database.connect(false, true, true);
        await Database.patch();

        // Create default admin user
        await R.exec("INSERT INTO user (username, password, active) VALUES ('admin', 'hash', 1)");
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

    it("idempotently seeds ATHI RIVER XNET3-Mikrotik and NEVER leaks WinBox/WebFig in public JSON or Status Page", async () => {
        const seed1 = await RegionalMikrotikService.ensureDefaultSeeds({ userId: 1 });
        assert.strictEqual(seed1.seeded, 1);
        assert.strictEqual(seed1.ensuredMonitors, 1);

        // Second run must be idempotent
        const seed2 = await RegionalMikrotikService.ensureDefaultSeeds({ userId: 1 });
        assert.strictEqual(seed2.seeded, 0);
        assert.strictEqual(seed2.ensuredMonitors, 0);

        const { list } = await RegionalMikrotikService.listRoots();
        assert.strictEqual(list.length, 1);
        const athi = list[0];
        assert.strictEqual(athi.region, "ATHI RIVER");
        assert.strictEqual(athi.name, "XNET3-Mikrotik");
        assert.strictEqual(athi.latitude, -1.432803);
        assert.strictEqual(athi.longitude, 36.980792);
        assert.strictEqual(athi.winbox_addr, "mikrotik.ispledger.com:19179");
        assert.strictEqual(athi.webfig_url, "http://mikrotik.ispledger.com:19180");
        assert.ok(athi.monitor_id > 0);

        // Load linked monitor bean via RedBean Monitor model
        const Monitor = require("../../server/model/monitor");
        const monBean = await R.findOne("monitor", " id = ? ", [athi.monitor_id]);
        assert.ok(monBean);
        assert.strictEqual(monBean.type, "manual");
        assert.strictEqual(monBean.url, null);
        assert.strictEqual(monBean.hostname, null);

        // 1) Admin toJSON(preloadData, true) INCLUDES WinBox & WebFig
        const preloadData = await Monitor.preparePreloadData([monBean]);
        const adminJson = monBean.toJSON(preloadData, true);
        assert.strictEqual(adminJson.isMikrotikRoot, true);
        assert.strictEqual(adminJson.mikrotikRegion, "ATHI RIVER");
        assert.strictEqual(adminJson.mikrotikWinbox, "mikrotik.ispledger.com:19179");
        assert.strictEqual(adminJson.mikrotikWebfig, "http://mikrotik.ispledger.com:19180");
        assert.strictEqual(adminJson.device_role, "router");
        assert.strictEqual(adminJson.latitude, -1.432803);
        assert.strictEqual(adminJson.longitude, 36.980792);

        // 2) Non-sensitive toJSON(preloadData, false) MUST NOT leak WinBox/WebFig
        const nonSensitiveStr = JSON.stringify(monBean.toJSON(preloadData, false));
        assert.strictEqual(nonSensitiveStr.includes("mikrotik.ispledger.com"), false);
        assert.strictEqual(nonSensitiveStr.includes("19179"), false);
        assert.strictEqual(nonSensitiveStr.includes("19180"), false);
        assert.strictEqual(nonSensitiveStr.includes("mikrotikWinbox"), false);
        assert.strictEqual(nonSensitiveStr.includes("mikrotikWebfig"), false);

        // 3) Public toPublicJSON() MUST NOT leak WinBox/WebFig
        const publicJson = await monBean.toPublicJSON(true);
        const publicStr = JSON.stringify(publicJson);
        assert.strictEqual(publicStr.includes("mikrotik.ispledger.com"), false);
        assert.strictEqual(publicStr.includes("19179"), false);
        assert.strictEqual(publicStr.includes("19180"), false);
        assert.strictEqual(publicStr.toLowerCase().includes("winbox"), false);
        assert.strictEqual(publicStr.toLowerCase().includes("webfig"), false);

        // 4) Public Status Page data MUST NOT leak WinBox/WebFig
        await StatusPageService.ensureDefaultStatusPageAndSyncDeployed();
        const spBean = await R.findOne("status_page", " slug = ? ", [StatusPageService.DEFAULT_STATUS_PAGE_SLUG]);
        assert.ok(spBean);
        const statusData = await StatusPage.getStatusPageData(spBean);
        const statusDataStr = JSON.stringify(statusData);
        assert.strictEqual(statusDataStr.includes("mikrotik.ispledger.com"), false);
        assert.strictEqual(statusDataStr.includes("19179"), false);
        assert.strictEqual(statusDataStr.includes("19180"), false);
        assert.strictEqual(statusDataStr.toLowerCase().includes("winbox"), false);
        assert.strictEqual(statusDataStr.toLowerCase().includes("webfig"), false);
    });

    it("enforces admin auth on Regional MikroTik socket handlers and supports CRUD", async () => {
        const unauthHandlers = {};
        inventorySocketHandler(
            { userID: null, on: (evt, fn) => { unauthHandlers[evt] = fn; } },
            {},
            null,
            {
                checkLogin: (sock) => {
                    if (!sock.userID) throw new Error("You are not logged in.");
                },
            }
        );

        const unauthRes = await new Promise((resolve) => unauthHandlers.listRegionalMikrotiks(resolve));
        assert.strictEqual(unauthRes.ok, false);

        const adminHandlers = {};
        inventorySocketHandler(
            { userID: 1, actorUserId: 1, actorRole: "admin", on: (evt, fn) => { adminHandlers[evt] = fn; } },
            {},
            null,
            { checkLogin: () => {} }
        );

        const createRes = await new Promise((resolve) =>
            adminHandlers.saveRegionalMikrotik(
                {
                    region: "Brookside",
                    name: "XNET1-Brookside-MK",
                    latitude: -1.2615,
                    longitude: 36.7985,
                    winbox_addr: "mk1.example.com:8291",
                    webfig_url: "http://mk1.example.com:8080",
                },
                resolve
            )
        );
        assert.strictEqual(createRes.ok, true);
        assert.strictEqual(createRes.data.region, "Brookside");
        assert.ok(createRes.data.monitor_id > 0);

        const delRes = await new Promise((resolve) =>
            adminHandlers.deleteRegionalMikrotik(createRes.data.id, resolve)
        );
        assert.strictEqual(delRes.ok, true);
        assert.strictEqual(delRes.data.deletedMonitorId, createRes.data.monitor_id);
    });

    it("defaults data cable to 4-core Ethernet (hybrid_4p_4e) and power cable to 4-core power (power_4_core)", () => {
        assert.strictEqual(cableTypes.DEFAULT_DATA_CABLE_TYPE, "hybrid_4p_4e");
        assert.strictEqual(cableTypes.DEFAULT_POWER_CABLE_TYPE, "power_4_core");

        const preset = deployPreset.buildInventoryDeployPreset({
            asset_code: "172.16.10.3",
            warehouse_location: "ATHI RIVER",
            device_type: "standard",
        });
        assert.strictEqual(preset.data_cable_type, "hybrid_4p_4e");
        assert.strictEqual(preset.power_cable_type, "power_4_core");
    });

    it("filters upstream candidates by region and IP suffix, prioritizing same-region MikroTik first", () => {
        const monitorList = {
            1: { id: 1, name: "XNET3-Mikrotik", type: "manual", device_role: "router", isMikrotikRoot: true, mikrotikRegion: "ATHI RIVER", district: "ATHI RIVER" },
            2: { id: 2, name: "172.16.10.3", type: "ping", device_role: "standard", district: "ATHI RIVER", tags: [{ name: "ATHI RIVER" }] },
            3: { id: 3, name: "172.16.10.4", type: "ping", device_role: "standard", district: "ATHI RIVER", tags: [{ name: "ATHI RIVER" }] },
            4: { id: 4, name: "172.16.11.41", type: "ping", device_role: "standard", district: "Brookside", tags: [{ name: "Brookside" }] },
            5: { id: 5, name: "ATHI RIVER", type: "group", parent: null },
        };

        // Filter to ATHI RIVER for ONU 172.16.10.4 (id=3)
        const athiRes = topoHelpers.buildUpstreamCandidates({
            monitorList,
            currentMonitor: monitorList[3],
            selectedRegion: "ATHI RIVER",
            searchQuery: "",
        });
        assert.strictEqual(athiRes.mikrotikRoots.length, 1);
        assert.strictEqual(athiRes.mikrotikRoots[0].name, "XNET3-Mikrotik");
        assert.deepStrictEqual(
            athiRes.devicesByRegion["ATHI RIVER"].map((m) => m.name),
            ["172.16.10.3"]
        );
        // Must exclude Brookside device and self and group monitor
        assert.strictEqual(athiRes.devicesByRegion["Brookside"], undefined);

        // Search IP suffix ".3" within ATHI RIVER
        const suffixRes = topoHelpers.buildUpstreamCandidates({
            monitorList,
            currentMonitor: monitorList[3],
            selectedRegion: "ATHI RIVER",
            searchQuery: ".3",
        });
        assert.strictEqual(suffixRes.mikrotikRoots.length, 0);
        assert.deepStrictEqual(
            suffixRes.devicesByRegion["ATHI RIVER"].map((m) => m.name),
            ["172.16.10.3"]
        );

        // Search IP suffix "41" across all regions
        const allSuffixRes = topoHelpers.buildUpstreamCandidates({
            monitorList,
            currentMonitor: monitorList[3],
            selectedRegion: "",
            searchQuery: "41",
        });
        assert.deepStrictEqual(
            allSuffixRes.devicesByRegion["Brookside"].map((m) => m.name),
            ["172.16.11.41"]
        );
    });
});
