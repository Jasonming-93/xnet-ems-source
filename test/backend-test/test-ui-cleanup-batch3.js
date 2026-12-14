const { describe, test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");

describe("UI Cleanup Batch 3 Invariants & Audit Log Formatter", () => {
    test("1) EditMonitor.vue monitor type dropdown keeps only HTTP/TCP/Ping/DNS/Group/Push/Manual", () => {
        const src = fs.readFileSync(path.join(ROOT, "src/pages/EditMonitor.vue"), "utf8");
        const selectMatch = src.match(/<select[\s\S]*?id="type"[\s\S]*?<\/select>/);
        assert.ok(selectMatch, "Monitor type <select id=\"type\"> should exist");
        const options = Array.from(selectMatch[0].matchAll(/value="([^"]+)"/g)).map((m) => m[1]);
        assert.deepStrictEqual(options, ["http", "port", "ping", "dns", "group", "push", "manual"]);
    });

    test("2) Details.vue removes Clone button", () => {
        const src = fs.readFileSync(path.join(ROOT, "src/pages/Details.vue"), "utf8");
        assert.ok(!src.includes("'/clone/'"), "Details.vue must not render Clone button");
    });

    test("3 & 4) DashboardHome.vue & MonitorList.vue layout order and MikroTik first inside region", () => {
        const dash = fs.readFileSync(path.join(ROOT, "src/pages/DashboardHome.vue"), "utf8");
        const idxList = dash.indexOf("region-groups-stack");
        const idxStats = dash.indexOf("map-stats-line");
        const idxMap = dash.indexOf("status-map-card");
        assert.ok(idxList > 0 && idxStats > idxList && idxMap > idxStats, "Order must be: region list -> stats row -> map");
        assert.ok(!dash.includes("class=\"region-pills"), "Standalone region button row must be removed");
        assert.ok(!dash.includes("mikrotik-roots-card"), "Standalone MikroTik roots card must be removed");
        assert.ok(dash.includes("selectAndToggleGroup(group.name)"), "Clicking region header must filter map & expand list");
        assert.ok(dash.includes("if (a.isMikrotikRoot !== b.isMikrotikRoot)"), "MikroTik root must sort first inside each region");

        const sidebar = fs.readFileSync(path.join(ROOT, "src/components/MonitorList.vue"), "utf8");
        assert.ok(!sidebar.includes("mikrotik-sidebar-section"), "Standalone MikroTik sidebar section must be removed");
        assert.ok(sidebar.includes("if (r1 !== r2)"), "MonitorList sortFunc must place MikroTik root first");
    });

    test("5) auditLogFormatter localizes actions/summaries across en, zh-CN, sw-KE and normalizes billing region names", async () => {
        const { formatAuditAction, formatAuditRegion, formatAuditSummary } = await import("../../src/utils/auditLogFormatter.js");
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

        const tZh = makeT(zh);
        const tEn = makeT(en);
        const tSw = makeT(sw);

        assert.strictEqual(formatAuditAction("monitor.coords", tZh), "更新坐标");
        assert.strictEqual(formatAuditAction("monitor.coords", tEn), "Update Coordinates");
        assert.strictEqual(formatAuditAction("monitor.coords", tSw), "Sasisha Kuratibu");

        assert.strictEqual(formatAuditRegion("athi river", tZh), "ATHI RIVER");
        assert.strictEqual(formatAuditRegion("brookside, kawangware", tZh), "Brookside, KAWANGWARE");
        assert.strictEqual(formatAuditRegion("ALL", tZh), zh["All Regions"]);

        const coordItem = {
            action: "monitor.coords",
            target_id: "12",
            summary: "Updated coordinates for monitor #12",
            after_json: JSON.stringify({ lat: -1.2921, lng: 36.8219 }),
        };
        assert.strictEqual(formatAuditSummary(coordItem, tZh), "更新监控 #12 坐标（-1.29210, 36.82190）");
        assert.strictEqual(formatAuditSummary(coordItem, tEn), "Updated coordinates for monitor #12 (-1.29210, 36.82190)");
        assert.strictEqual(formatAuditSummary(coordItem, tSw), "Imesasisha kuratibu za kifuatiliaji #12 (-1.29210, 36.82190)");
    });

    test("6) About.vue and Login.vue use dome icon + X NET EMS text without white card", () => {
        const about = fs.readFileSync(path.join(ROOT, "src/components/settings/About.vue"), "utf8");
        assert.ok(about.includes("src=\"/icon.svg\""), "About.vue should render dome /icon.svg");
        assert.ok(about.includes("X NET EMS"), "About.vue should render X NET EMS title");
        assert.ok(!about.includes("bg-white"), "About.vue must not wrap logo in a white card");

        const login = fs.readFileSync(path.join(ROOT, "src/components/Login.vue"), "utf8");
        assert.ok(login.includes("src=\"/icon.svg\""), "Login.vue should render dome /icon.svg");
        assert.ok(login.includes("X NET EMS"), "Login.vue should render X NET EMS title");
        assert.ok(!login.includes("background: #ffffff"), "Login.vue must not wrap logo in a white card");
    });

    test("7) RegionalMikrotikModal.vue root cards default collapsed and reveal WinBox/WebFig/coords on expand", () => {
        const mk = fs.readFileSync(path.join(ROOT, "src/components/RegionalMikrotikModal.vue"), "utf8");
        assert.ok(mk.includes("expandedRootIds: {}"), "Root cards must default to collapsed map");
        assert.ok(mk.includes("toggleRootCard(item.id)"), "Header click must toggle root card");
        assert.ok(mk.includes('v-show="isRootExpanded(item.id)"'), "WinBox/WebFig/coords body must be gated by isRootExpanded");
        const bodyIdx = mk.indexOf('v-show="isRootExpanded(item.id)"');
        assert.ok(mk.indexOf("item.winbox_addr", bodyIdx) > bodyIdx, "WinBox must be inside collapsible body");
        assert.ok(mk.indexOf("item.webfig_url", bodyIdx) > bodyIdx, "WebFig must be inside collapsible body");
        assert.ok(mk.indexOf("item.latitude", bodyIdx) > bodyIdx, "Coords must be inside collapsible body");
    });

    test("8) InventoryCenter.vue mobile cards default collapsed showing only IP and status, expanding details on click", () => {
        const inv = fs.readFileSync(path.join(ROOT, "src/pages/InventoryCenter.vue"), "utf8");
        assert.ok(inv.includes("expandedMobileCardIds: {}"), "Mobile cards must default to collapsed map");
        assert.ok(inv.includes("toggleMobileCard(asset.id)"), "Mobile card header click must toggle expand");
        assert.ok(inv.includes('v-show="isMobileCardExpanded(asset.id)"'), "Mobile card details must be gated by isMobileCardExpanded");
        const headerIdx = inv.indexOf("toggleMobileCard(asset.id)");
        const bodyIdx = inv.indexOf('v-show="isMobileCardExpanded(asset.id)"');
        assert.ok(bodyIdx > headerIdx, "Collapsible detail body must follow header");
        const headerSlice = inv.slice(headerIdx, bodyIdx);
        assert.ok(headerSlice.includes("getFriendlyName(asset)"), "Collapsed header shows IP/name");
        assert.ok(headerSlice.includes("getStatusDotTitle(asset)"), "Collapsed header shows status");
        assert.ok(!headerSlice.includes("getPhysicalRole(asset)"), "Collapsed header must not show role/details");
    });
});
