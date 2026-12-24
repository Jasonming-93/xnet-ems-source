const { describe, test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { R } = require("redbean-node");
const TestDB = require("../mock-testdb");
const RegionalMikrotikService = require("../../server/services/RegionalMikrotikService");
const StatusPageService = require("../../server/services/StatusPageService");
const DiscoveryService = require("../../server/services/DiscoveryService");

const ROOT = path.resolve(__dirname, "../..");
const TEST_DIR = "./data/test-batch-20261225";
const testDb = new TestDB(TEST_DIR);

describe("EMS Batch 2026-12-25 (8 Items) Unit & Integration Suite", () => {
    before(async () => {
        fs.rmSync(TEST_DIR, { recursive: true, force: true });
        await testDb.create();
        await R.knex("user").insert({
            id: 1,
            username: "admin",
            password: "hashed-test-password",
            active: 1,
            role: "admin",
        });
    });

    after(async () => {
        await testDb.destroy();
        fs.rmSync(TEST_DIR, { recursive: true, force: true });
    });

    test("Item 1: MikroTik root creates region group even with 0 ONUs (KAWANGWARE), survives empty cleanup, and later reported ONU joins that exact group", async () => {
        const res = await RegionalMikrotikService.upsertRoot({
            region: "KAWANGWARE",
            name: "XNET-KAWANGWARE-MK",
            latitude: -1.2833,
            longitude: 36.7433,
            winbox_addr: "mk.example.com:19181",
            webfig_url: "http://mk.example.com:19182",
        }, 1);

        assert.ok(res.monitorId, "MikroTik root should have a linked monitor");

        // 1. Group monitor exists for KAWANGWARE and MikroTik root is attached as its child
        const groupMon = await R.getRow("SELECT id, name, type FROM monitor WHERE type = 'group' AND name = 'KAWANGWARE'");
        assert.ok(groupMon, "KAWANGWARE group monitor should be auto-created");
        const mkMon = await R.getRow("SELECT id, parent, url, hostname FROM monitor WHERE id = ?", [res.monitorId]);
        assert.strictEqual(Number(mkMon.parent), Number(groupMon.id), "MikroTik root monitor should attach to KAWANGWARE group");
        assert.strictEqual(mkMon.url, null, "WinBox/WebFig must never leak into monitor.url");

        // 2. Default status page 'xnet' has KAWANGWARE group even with 0 ONUs, and empty cleanup preserves it
        const { statusPage } = await StatusPageService.ensureDefaultStatusPageAndSyncDeployed();
        let spGroup = await R.getRow(
            "SELECT id, name FROM `group` WHERE status_page_id = ? AND name = 'KAWANGWARE'",
            [statusPage.id]
        );
        assert.ok(spGroup, "Status page xnet must include KAWANGWARE group with 0 ONUs");

        await StatusPageService.cleanupEmptyGroupsOnStatusPage(statusPage.id, { deleteAllEmpty: true });
        spGroup = await R.getRow(
            "SELECT id, name FROM `group` WHERE status_page_id = ? AND name = 'KAWANGWARE'",
            [statusPage.id]
        );
        assert.ok(spGroup, "cleanupEmptyGroupsOnStatusPage must preserve MikroTik root region group");

        // 3. Later reported ONU in KAWANGWARE automatically joins the same KAWANGWARE group
        const report = await DiscoveryService.ingestReport({
            region: "KAWANGWARE",
            hosts: [{ ip: "172.16.12.55", mac: "AA:BB:CC:12:00:55" }],
        });
        assert.strictEqual(report.autoCreated, 1);
        const onuAsset = await R.getRow("SELECT * FROM inventory_assets WHERE mac_address = 'AA:BB:CC:12:00:55'");
        assert.ok(onuAsset);
        assert.strictEqual(Number(onuAsset.zone_id), Number(groupMon.id), "Newly discovered ONU should link directly to KAWANGWARE group");
    });

    test("Item 2: Refresh buttons are icon-only with localized title/aria-label", () => {
        const dash = fs.readFileSync(path.join(ROOT, "src/pages/DashboardHome.vue"), "utf8");
        assert.ok(dash.includes(':title="$t(\'Refresh\')"') && dash.includes(':aria-label="$t(\'Refresh\')"'));
        assert.ok(!dash.includes('{{ $t("Refresh") }}'), "DashboardHome refresh button must not render text label");

        const emp = fs.readFileSync(path.join(ROOT, "src/components/settings/Employees.vue"), "utf8");
        assert.ok(!emp.includes('{{ $t("Refresh") }}'), "Employees refresh button must not render text label");

        const mk = fs.readFileSync(path.join(ROOT, "src/components/RegionalMikrotikModal.vue"), "utf8");
        assert.ok(!mk.includes('{{ $t("inv_disc_refresh") }}'), "RegionalMikrotikModal refresh button must not render text label");

        const disc = fs.readFileSync(path.join(ROOT, "src/components/InventoryDiscoveryModal.vue"), "utf8");
        assert.ok(!disc.includes('{{ $t("inv_disc_refresh") }}'), "InventoryDiscoveryModal refresh button must not render text label");
    });

    test("Item 3: Inventory table widens SN column and pushes Device Status right next to Action", () => {
        const inv = fs.readFileSync(path.join(ROOT, "src/pages/InventoryCenter.vue"), "utf8");
        assert.ok(inv.includes(".inv-col-sn {\n    min-width: 165px;"), "SN column must have generous min-width");
        assert.ok(inv.includes('<th class="inv-col-status text-end">{{ $t(\'Device Status\') }}</th>'), "Device Status column should be right-aligned");
    });

    test("Item 4: Heartbeat tooltip/msg localizer translates English backend messages into zh-CN, en, sw-KE", async () => {
        const { formatHeartbeatMessage } = await import("../../src/utils/heartbeatMessageFormatter.js");
        const zh = JSON.parse(fs.readFileSync(path.join(ROOT, "src/lang/zh-CN.json"), "utf8"));
        const en = JSON.parse(fs.readFileSync(path.join(ROOT, "src/lang/en.json"), "utf8"));
        const sw = JSON.parse(fs.readFileSync(path.join(ROOT, "src/lang/sw-KE.json"), "utf8"));
        const makeT = (dict) => (key, params = {}) => {
            let tpl = dict[key] || key;
            for (const [k, v] of Object.entries(params)) {
                tpl = tpl.replaceAll(`{${k}}`, String(v));
            }
            return tpl;
        };

        assert.strictEqual(formatHeartbeatMessage("No heartbeat in the time window", makeT(zh)), "时间窗口内无心跳");
        assert.strictEqual(formatHeartbeatMessage("No heartbeat in the time window", makeT(en)), "No heartbeat in the time window");
        assert.strictEqual(formatHeartbeatMessage("No heartbeat in the time window", makeT(sw)), "Hakuna mapigo katika dirisha la muda");

        assert.strictEqual(
            formatHeartbeatMessage("MikroTik Discovery Online | Brookside", makeT(zh)),
            "MikroTik 自动发现上线 | Brookside"
        );
        assert.strictEqual(
            formatHeartbeatMessage("ONU Offline: no discovery report for 95s (> 90s, last seen 2026-12-25 00:00:00)", makeT(zh)),
            "离线：已 95 秒未收到上报（超过阈值 90 秒，最后上报 2026-12-25 00:00:00）"
        );
        assert.strictEqual(formatHeartbeatMessage("Regional MikroTik Root", makeT(zh)), "区域 MikroTik 根节点");
        assert.strictEqual(formatHeartbeatMessage("timeout by AbortSignal (10s)", makeT(zh)), "请求超时（10 秒）");
    });

    test("Item 5: Background refresh preserves DOM, scroll position, and expanded/collapsed state", () => {
        const inv = fs.readFileSync(path.join(ROOT, "src/pages/InventoryCenter.vue"), "utf8");
        assert.ok(inv.includes('v-if="loading && assets.length === 0"'), "Inventory must not unmount DOM during refresh");
        assert.ok(inv.includes("this.loadAssets({ silent: true })"), "Discovery push must trigger silent background refresh");

        const emp = fs.readFileSync(path.join(ROOT, "src/components/settings/Employees.vue"), "utf8");
        assert.ok(emp.includes('v-if="loading && employees.length === 0"'));
        assert.ok(emp.includes('v-if="loadingAudit && auditLogs.length === 0"'));

        const mk = fs.readFileSync(path.join(ROOT, "src/components/RegionalMikrotikModal.vue"), "utf8");
        assert.ok(mk.includes('v-if="loading && roots.length === 0"'));
    });

    test("Items 6 & 7: Viewport disables page pinch-zoom while preserving map zoom & mobile 375-430px fit", () => {
        const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
        assert.ok(
            html.includes("maximum-scale=1.0, user-scalable=no, viewport-fit=cover"),
            "index.html viewport must prevent page zoom"
        );
        const scss = fs.readFileSync(path.join(ROOT, "src/assets/app.scss"), "utf8");
        assert.ok(scss.includes("touch-action: pan-y;"), "Page should lock horizontal/pinch zoom");
        assert.ok(scss.includes("touch-action: none !important;"), "Leaflet map container must retain native pinch-zoom");
        assert.ok(scss.includes("font-size: 16px;"), "Mobile inputs should prevent iOS Safari focus zoom");
    });

    test("Item 8: Inventory IPs are grouped by region and default collapsed, Dashboard preserves region filter & IP flyTo", () => {
        const inv = fs.readFileSync(path.join(ROOT, "src/pages/InventoryCenter.vue"), "utf8");
        assert.ok(inv.includes("groupedFilteredAssets()"), "Inventory must group assets by region");
        assert.ok(inv.includes("expandedRegionGroups: {}"), "Inventory region groups must default collapsed");
        assert.ok(inv.includes("toggleRegionGroup(rGroup.key)"), "Clicking region header must toggle collapse/expand");

        const dash = fs.readFileSync(path.join(ROOT, "src/pages/DashboardHome.vue"), "utf8");
        assert.ok(dash.includes("selectAndToggleGroup(group.name)"), "Dashboard region header must still filter map & expand");
        assert.ok(dash.includes("focusDeviceOnMap(mon)"), "Dashboard IP row click must still locate on map");
    });
});
