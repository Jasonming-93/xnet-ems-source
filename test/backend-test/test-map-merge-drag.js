const { describe, it, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { R } = require("redbean-node");
const Database = require("../../server/database");
const RegionalMikrotikService = require("../../server/services/RegionalMikrotikService");
const GISService = require("../../server/services/GISService");

describe("Map Merge into Status Page & Mobile Touch Drag", () => {
    let tmpDir;
    let deviceMapper;

    before(async () => {
        deviceMapper = await import("../../src/adapters/deviceMapper.js");

        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "xnet-map-merge-"));
        Database.initDataDir({ "data-dir": tmpDir });
        Database.writeDBConfig({ type: "sqlite" });
        await Database.connect(false, true, true);
        await Database.patch();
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

    it("buildStandardDeviceList includes MikroTik roots only when includeMikrotikRoots=true and preserves public devices", () => {
        const publicGroupList = [
            {
                id: 1,
                name: "ATHI RIVER",
                monitorList: [
                    { id: 4, name: "172.16.10.3", latitude: -1.433, longitude: 36.981 },
                    { id: 5, name: "172.16.10.4", latitude: -1.434, longitude: 36.982 },
                ],
            },
        ];

        const monitorList = {
            4: {
                id: 4,
                name: "172.16.10.3",
                latitude: -1.433,
                longitude: 36.981,
                upstream_data_id: 28,
                data_cable_type: "utp_4core",
                power_cable_type: "power_4core",
            },
            5: {
                id: 5,
                name: "172.16.10.4",
                latitude: -1.434,
                longitude: 36.982,
                upstream_data_id: 4,
                data_cable_type: "utp_4core",
            },
            28: {
                id: 28,
                name: "XNET3-Mikrotik",
                device_role: "router",
                latitude: -1.432803,
                longitude: 36.980792,
                isMikrotikRoot: true,
                mikrotikRegion: "ATHI RIVER",
                mikrotikWinbox: "mikrotik.ispledger.com:19179",
                mikrotikWebfig: "http://mikrotik.ispledger.com:19180",
            },
        };

        const coordsResolver = (id, lat, lng) => ({ lat: Number(lat), lng: Number(lng) });
        const lastHeartbeatList = {
            4: { status: 1, time: "2026-12-13 20:00:00" },
            5: { status: 1, time: "2026-12-13 20:00:00" },
            28: { status: 1, time: "2026-12-13 20:00:00" },
        };

        // Default (public/unauthenticated): excludes MikroTik root
        const publicDevices = deviceMapper.buildStandardDeviceList({
            publicGroupList,
            monitorList: {},
            publicLastHeartbeatList: lastHeartbeatList,
            coordsResolver,
        });
        assert.strictEqual(publicDevices.length, 2);
        assert.strictEqual(publicDevices.some((d) => d.isMikrotikRoot), false);

        // Authenticated admin StatusPage map: merges MikroTik root + topology links + WinBox/WebFig
        const adminDevices = deviceMapper.buildStandardDeviceList({
            publicGroupList,
            monitorList,
            publicLastHeartbeatList: lastHeartbeatList,
            lastHeartbeatList,
            coordsResolver,
            includeMikrotikRoots: true,
        });
        assert.strictEqual(adminDevices.length, 3);
        const root = adminDevices.find((d) => d.id === 28);
        assert.ok(root, "XNET3-Mikrotik root must be present in admin StatusPage device list");
        assert.strictEqual(root.isMikrotikRoot, true);
        assert.strictEqual(root.role, "router");
        assert.strictEqual(root.mikrotikWinbox, "mikrotik.ispledger.com:19179");
        assert.strictEqual(root.mikrotikWebfig, "http://mikrotik.ispledger.com:19180");

        const onu1 = adminDevices.find((d) => d.id === 4);
        assert.strictEqual(onu1.upstream.dataId, 28);
        assert.strictEqual(onu1.links.data, "utp_4core");
    });

    it("GISService.updateCoords syncs regional_mikrotik_roots coordinates when dragging a MikroTik root", async () => {
        await RegionalMikrotikService.ensureDefaultSeeds({ userId: 1 });
        const { list } = await RegionalMikrotikService.listRoots();
        const athi = list[0];
        assert.ok(athi.monitor_id > 0);

        await GISService.updateCoords(athi.monitor_id, 1, -1.435123, 36.984567);

        const updatedRoot = await R.getRow(
            "SELECT latitude, longitude FROM regional_mikrotik_roots WHERE id = ?",
            [athi.id]
        );
        assert.strictEqual(updatedRoot.latitude, -1.435123);
        assert.strictEqual(updatedRoot.longitude, 36.984567);

        const updatedAsset = await R.getRow(
            "SELECT lat, lng FROM monitor_assets WHERE monitor_id = ?",
            [athi.monitor_id]
        );
        assert.strictEqual(updatedAsset.lat, -1.435123);
        assert.strictEqual(updatedAsset.lng, 36.984567);
    });

    it("CanvasMarkerLayer supports touch dragging with map dragging lock/restore and clean nav/router merge", () => {
        const layerSrc = fs.readFileSync(
            path.join(__dirname, "../../src/components/map/CanvasMarkerLayer.js"),
            "utf-8"
        );
        assert.ok(layerSrc.includes("addEventListener('touchstart'"), "Must bind non-passive touchstart");
        assert.ok(layerSrc.includes("passive: false"), "touchstart/touchmove must be non-passive");
        assert.ok(layerSrc.includes("this._map.dragging.disable()"), "Must disable map dragging when dragging marker");
        assert.ok(layerSrc.includes("this._map.dragging.enable()"), "Must restore map dragging after drag ends");
        assert.ok(layerSrc.includes("e.touches.length !== 1"), "Must preserve multi-touch pinch zoom");
        assert.ok(layerSrc.includes("_cleanupGlobalDragListeners"), "Must clean up global touch/mouse listeners");
        assert.ok(layerSrc.includes("map.on('move', this._onMove, this)"), "Must sync canvas on map pan (move)");
        assert.ok(layerSrc.includes("map.on('zoomstart', this._onZoomStart, this)"), "Must pause canvas redraw during zoomanim");
        assert.ok(layerSrc.includes("map.on('zoomend', this._onZoomEnd, this)"), "Must resync canvas on zoomend");
        assert.ok(layerSrc.includes("map.on('viewreset', this._onMoveEnd, this)"), "Must resync canvas on viewreset");
        assert.ok(layerSrc.includes("_syncCanvasAndRedrawNow"), "Must synchronously align canvas & redraw to prevent drift");

        // Brand logo assets check
        const publicDir = path.join(__dirname, "../../public");
        for (const f of ["icon.svg", "icon.png", "icon-192x192.png", "icon-512x512.png", "apple-touch-icon.png", "favicon.ico", "logo-xnet-ems.svg"]) {
            assert.ok(fs.existsSync(path.join(publicDir, f)), `Missing brand asset: public/${f}`);
            assert.ok(fs.statSync(path.join(publicDir, f)).size > 100, `Brand asset too small: public/${f}`);
        }
        const fullLogoSvg = fs.readFileSync(path.join(publicDir, "logo-xnet-ems.svg"), "utf-8");
        assert.ok(fullLogoSvg.includes("X NET EMS"), "Full logo must display X NET EMS");
        assert.strictEqual(fullLogoSvg.includes("X NET ISP"), false, "Full logo must not contain old ISP text");
        const manifest = JSON.parse(fs.readFileSync(path.join(publicDir, "manifest.json"), "utf-8"));
        assert.strictEqual(manifest.name, "X NET EMS");
        assert.strictEqual(manifest.short_name, "X NET EMS");

        const routerSrc = fs.readFileSync(path.join(__dirname, "../../src/router.js"), "utf-8");
        assert.ok(
            /path:\s*["']\/topology["'][\s\S]{0,80}redirect:\s*["']\/manage-status-page["']/.test(routerSrc),
            "/topology route must redirect to /manage-status-page"
        );

        const layoutSrc = fs.readFileSync(path.join(__dirname, "../../src/layouts/Layout.vue"), "utf-8");
        assert.strictEqual(layoutSrc.includes('to="/topology"'), false, "Desktop nav must not link to /topology");

        const settingsSrc = fs.readFileSync(path.join(__dirname, "../../src/pages/Settings.vue"), "utf-8");
        assert.strictEqual(settingsSrc.includes('to="/topology"'), false, "Mobile Settings nav must not link to /topology");

        const statusPageSrc = fs.readFileSync(path.join(__dirname, "../../src/pages/StatusPage.vue"), "utf-8");
        assert.ok(statusPageSrc.includes("includeMikrotikRoots"), "StatusPage must pass includeMikrotikRoots to mapper");
        assert.ok(statusPageSrc.includes("initSocketIO(true)"), "StatusPage must auto-init socket for logged-in admins");
        assert.ok(statusPageSrc.includes("xnet:coords-updated"), "StatusPage must sync map coords updates");
    });
});
