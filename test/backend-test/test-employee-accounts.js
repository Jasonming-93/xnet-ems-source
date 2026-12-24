const { describe, it, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const express = require("express");
const { R } = require("redbean-node");

const Database = require("../../server/database");
const { UptimeKumaServer } = require("../../server/uptime-kuma-server");
const { Settings } = require("../../server/settings");
const passwordHash = require("../../server/password-hash");
const User = require("../../server/model/user");
const EmployeeAuthService = require("../../server/services/EmployeeAuthService");
const EmployeeAuditService = require("../../server/services/EmployeeAuditService");
const InventoryAssetService = require("../../server/services/InventoryAssetService");
const { employeeSocketHandler } = require("../../server/socket-handlers/employee-socket-handler");
const { inventorySocketHandler } = require("../../server/socket-handlers/inventory-socket-handler");
const { monitorSocketHandler } = require("../../server/socket-handlers/monitor-socket-handler");
const { settingsSocketHandler } = require("../../server/socket-handlers/settings-socket-handler");
const { checkLogin } = require("../../server/util-server");
const apiRouter = require("../../server/routers/api-router");
const statusPageRouter = require("../../server/routers/status-page-router");
const { apiKeySocketHandler } = require("../../server/socket-handlers/api-key-socket-handler");
const { proxySocketHandler } = require("../../server/socket-handlers/proxy-socket-handler");
const { dockerSocketHandler } = require("../../server/socket-handlers/docker-socket-handler");
const { remoteBrowserSocketHandler } = require("../../server/socket-handlers/remote-browser-socket-handler");
const { maintenanceSocketHandler } = require("../../server/socket-handlers/maintenance-socket-handler");
const { assetSocketHandler } = require("../../server/socket-handlers/asset-socket-handler");
const { chartSocketHandler } = require("../../server/socket-handlers/chart-socket-handler");
const { generalSocketHandler } = require("../../server/socket-handlers/general-socket-handler");

function invokeExpress(app, { method = "POST", url, headers = {}, body = {} }) {
    return new Promise((resolve, reject) => {
        const normalizedHeaders = {};
        for (const [k, v] of Object.entries(headers)) {
            normalizedHeaders[k.toLowerCase()] = v;
        }
        const req = {
            method,
            url,
            originalUrl: url,
            headers: normalizedHeaders,
            body,
            query: {},
            ip: "127.0.0.1",
            socket: { remoteAddress: "127.0.0.1" },
            connection: { remoteAddress: "127.0.0.1" },
            get(name) { return normalizedHeaders[name.toLowerCase()]; },
            header(name) { return normalizedHeaders[name.toLowerCase()]; },
        };
        Object.setPrototypeOf(req, express.request);

        let statusCode = 200;
        const resHeaders = {};
        const res = {
            statusCode: 200,
            locals: {},
            headersSent: false,
            setHeader(k, v) { resHeaders[k.toLowerCase()] = v; },
            getHeader(k) { return resHeaders[k.toLowerCase()]; },
            header(k, v) { resHeaders[k.toLowerCase()] = v; return this; },
            status(code) { statusCode = code; this.statusCode = code; return this; },
            json(payload) {
                this.headersSent = true;
                resolve({ status: statusCode, body: payload });
                return this;
            },
            send(payload) {
                this.headersSent = true;
                resolve({ status: statusCode, body: payload });
                return this;
            },
            sendStatus(code) {
                statusCode = code;
                this.headersSent = true;
                resolve({ status: code, body: null });
                return this;
            },
            end() {
                if (!this.headersSent) {
                    this.headersSent = true;
                    resolve({ status: statusCode, body: null });
                }
            },
        };
        Object.setPrototypeOf(res, express.response);
        app.handle(req, res, (err) => {
            if (err) reject(err);
            else resolve({ status: 404, body: { ok: false, msg: "Not Found" } });
        });
    });
}

function createMockSocket({ userID, actorUserId, actorUsername, actorRole, allowedRegions, actorPermissions }) {
    const emitter = new EventEmitter();
    emitter.id = `sock-${actorUsername}-${Math.random().toString(36).slice(2, 8)}`;
    emitter.userID = userID;
    emitter.actorUserId = actorUserId;
    emitter.actorUsername = actorUsername;
    emitter.actorRole = actorRole;
    emitter.allowedRegions = allowedRegions;
    emitter.actorPermissions = actorPermissions;
    emitter.handshake = { address: "127.0.0.1" };
    emitter.emitted = [];
    emitter.call = (event, ...args) => new Promise((resolve) => {
        const listeners = emitter.listeners(event);
        assert.ok(listeners.length > 0, `No listener registered for '${event}'`);
        listeners[0](...args, resolve);
    });
    return emitter;
}

describe("Employee Accounts, Regional RBAC & Operation Audit Log", () => {
    let tempDir;
    let adminUser;
    let operatorUser;
    let viewerUser;
    let adminToken;
    let operatorToken;
    let viewerToken;
    let brooksideAssetId;
    let athiAssetId;
    let brooksideMonitorId;
    let athiMonitorId;
    let brooksideMkMonitorId;
    let athiMkMonitorId;
    let app;
    let mockServer;
    let mockIo;

    before(async () => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "xnet-emp-test-"));
        Database.initDataDir({ "data-dir": tempDir });
        Database.writeDBConfig({ type: "sqlite" });
        await Database.connect(false, true, true);
        await Database.patch();

        const server = UptimeKumaServer.getInstance();
        server.jwtSecret = "test-emp-jwt-secret-123456";
        await Settings.set("disableAuth", false, "general");

        // Primary Admin
        adminUser = R.dispense("user");
        adminUser.username = "boss_admin";
        adminUser.password = await passwordHash.generate("AdminPass123!");
        adminUser.active = 1;
        adminUser.role = "admin";
        adminUser.allowed_regions = null;
        await R.store(adminUser);
        adminToken = User.createJWT(adminUser, server.jwtSecret);

        // Seed 2 regions: Brookside & ATHI RIVER (assets + monitors + MikroTik roots)
        const now = new Date().toISOString();
        await R.exec(
            `INSERT INTO monitor (name, active, user_id, type, hostname, url, interval, maxretries, timeout)
             VALUES (?, 1, ?, 'push', '172.16.11.41', 'http://172.16.11.41', 90, 2, 10)`,
            ["172.16.11.41", adminUser.id]
        );
        brooksideMonitorId = Number(await R.getCell("SELECT last_insert_rowid()"));
        await R.exec(
            `INSERT INTO monitor_assets (monitor_id, lat, lng, district, role) VALUES (?, -1.26, 36.80, 'Brookside', 'standard')`,
            [brooksideMonitorId]
        );
        const bAsset = await InventoryAssetService.createAsset({
            asset_code: "ONU-BRK-41",
            device_type: "onu",
            lifecycle_state: "deployed",
            warehouse_location: "Brookside",
            mac_address: "AA:11:22:33:44:01",
            custom_json: { ip: "172.16.11.41", district: "Brookside" },
        }, "boss_admin");
        brooksideAssetId = Number(bAsset.id);
        await R.exec("UPDATE inventory_assets SET lifecycle_state = 'deployed', current_monitor_id = ? WHERE id = ?", [brooksideMonitorId, brooksideAssetId]);

        await R.exec(
            `INSERT INTO monitor (name, active, user_id, type, hostname, url, interval, maxretries, timeout)
             VALUES (?, 1, ?, 'push', '172.16.10.4', 'http://172.16.10.4', 660, 2, 10)`,
            ["172.16.10.4", adminUser.id]
        );
        athiMonitorId = Number(await R.getCell("SELECT last_insert_rowid()"));
        await R.exec(
            `INSERT INTO monitor_assets (monitor_id, lat, lng, district, role) VALUES (?, -1.45, 36.98, 'ATHI RIVER', 'standard')`,
            [athiMonitorId]
        );
        const aAsset = await InventoryAssetService.createAsset({
            asset_code: "ONU-ATHI-4",
            device_type: "onu",
            lifecycle_state: "deployed",
            warehouse_location: "ATHI RIVER",
            mac_address: "AA:11:22:33:44:02",
            custom_json: { ip: "172.16.10.4", district: "ATHI RIVER" },
        }, "boss_admin");
        athiAssetId = Number(aAsset.id);
        await R.exec("UPDATE inventory_assets SET lifecycle_state = 'deployed', current_monitor_id = ? WHERE id = ?", [athiMonitorId, athiAssetId]);

        // Seed MikroTik roots in both regions with WinBox & WebFig
        await R.exec(
            `INSERT INTO monitor (name, active, user_id, type, hostname, url, interval)
             VALUES ('Brookside-MK', 1, ?, 'push', '172.16.11.1', 'http://172.16.11.1', 660)`,
            [adminUser.id]
        );
        brooksideMkMonitorId = Number(await R.getCell("SELECT last_insert_rowid()"));
        await R.exec(
            `INSERT INTO regional_mikrotik_roots (region, name, latitude, longitude, winbox_addr, webfig_url, monitor_id, created_at, updated_at)
             VALUES ('Brookside', 'Brookside-MK', -1.261, 36.801, 'mk.brookside.local:8291', 'http://mk.brookside.local:8080', ?, ?, ?)`,
            [brooksideMkMonitorId, now, now]
        );

        await R.exec(
            `INSERT INTO monitor (name, active, user_id, type, hostname, url, interval)
             VALUES ('Athi-MK', 1, ?, 'push', '172.16.10.1', 'http://172.16.10.1', 660)`,
            [adminUser.id]
        );
        athiMkMonitorId = Number(await R.getCell("SELECT last_insert_rowid()"));
        await R.exec(
            `INSERT INTO regional_mikrotik_roots (region, name, latitude, longitude, winbox_addr, webfig_url, monitor_id, created_at, updated_at)
             VALUES ('ATHI RIVER', 'Athi-MK', -1.432, 36.980, 'mk.athi.local:19179', 'http://mk.athi.local:19180', ?, ?, ?)`,
            [athiMkMonitorId, now, now]
        );

        mockIo = {
            to: () => ({ emit: () => {} }),
            sockets: { sockets: new Map() },
        };
        mockServer = {
            io: mockIo,
            jwtSecret: server.jwtSecret,
            monitorList: {},
            sendMonitorList: async () => ({}),
            sendUpdateMonitorIntoList: async () => {},
            sendDeleteMonitorFromList: async () => {},
            sendMaintenanceList: async () => {},
            disconnectAllSocketClients: () => {},
            getTimezone: async () => "UTC",
            setTimezone: async () => {},
        };

        app = express();
        app.use(express.json());
        app.use(apiRouter);
        app.use(statusPageRouter);
    });

    after(async () => {
        try { await Database.close(); } catch { /* ignore */ }
        try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
    });

    function bindHandlers(sock) {
        employeeSocketHandler(sock, mockServer, mockIo, { checkLogin });
        inventorySocketHandler(sock, mockServer, mockIo, { checkLogin, startMonitor: async () => {} });
        monitorSocketHandler(sock, mockServer, mockIo, {
            checkLogin,
            startMonitor: async () => {},
            pauseMonitor: async () => {},
            restartMonitor: async () => {},
            updateMonitorNotification: async () => {},
        });
        settingsSocketHandler(sock, {
            checkLogin,
            server: mockServer,
            getSettings: async () => ({}),
            setSettings: async () => {},
            setting: async () => false,
            doubleCheckPassword: async () => adminUser,
        });
    }

    it("1. Admin can create operator & viewer accounts with bcrypt password hashes and region scoping", async () => {
        const adminSock = createMockSocket({
            userID: adminUser.id,
            actorUserId: adminUser.id,
            actorUsername: adminUser.username,
            actorRole: "admin",
            allowedRegions: null,
        });
        bindHandlers(adminSock);

        const opRes = await adminSock.call("createEmployee", {
            username: "op_brookside",
            password: "OpPassword123",
            role: "operator",
            allowedRegions: ["Brookside"],
        });
        assert.strictEqual(opRes.ok, true);
        assert.strictEqual(opRes.data.role, "operator");
        assert.deepStrictEqual(opRes.data.allowedRegions, ["Brookside"]);
        assert.strictEqual(opRes.data.password, undefined, "Password hash must never be returned");

        const vwRes = await adminSock.call("createEmployee", {
            username: "viewer_brookside",
            password: "VwPassword123",
            role: "viewer",
            allowedRegions: ["Brookside"],
        });
        assert.strictEqual(vwRes.ok, true);
        assert.strictEqual(vwRes.data.role, "viewer");
        assert.deepStrictEqual(vwRes.data.allowedRegions, ["Brookside"]);

        // Verify bcrypt password storage
        operatorUser = await R.findOne("user", " username = ? ", ["op_brookside"]);
        viewerUser = await R.findOne("user", " username = ? ", ["viewer_brookside"]);
        assert.ok(operatorUser.password.startsWith("$2"), "Password must be bcrypt hashed");
        assert.strictEqual(passwordHash.verify("OpPassword123", operatorUser.password), true);
        assert.strictEqual(passwordHash.verify("WrongPass", operatorUser.password), false);

        operatorToken = User.createJWT(operatorUser, mockServer.jwtSecret);
        viewerToken = User.createJWT(viewerUser, mockServer.jwtSecret);

        // Cannot delete self
        const selfDel = await adminSock.call("deleteEmployee", adminUser.id);
        assert.strictEqual(selfDel.ok, false);
    });

    it("2. Operator sees & edits ONLY allowed region (Brookside), blocked on ATHI RIVER, cannot delete or change settings", async () => {
        const opSock = createMockSocket({
            userID: adminUser.id, // shared operational data owner
            actorUserId: operatorUser.id,
            actorUsername: operatorUser.username,
            actorRole: "operator",
            allowedRegions: ["Brookside"],
        });
        bindHandlers(opSock);

        // Inventory list: only Brookside visible
        const invRes = await opSock.call("listInventoryAssets", {});
        assert.strictEqual(invRes.ok, true);
        assert.strictEqual(invRes.data.length, 1);
        assert.strictEqual(invRes.data[0].warehouse_location, "Brookside");

        // MikroTik roots: only Brookside visible, WinBox/WebFig preserved for operator
        const mkRes = await opSock.call("listRegionalMikrotiks");
        assert.strictEqual(mkRes.ok, true);
        assert.strictEqual(mkRes.data.length, 1);
        assert.strictEqual(mkRes.data[0].region, "Brookside");
        assert.strictEqual(mkRes.data[0].winbox_addr, "mk.brookside.local:8291");

        // Can update Brookside asset
        const updOk = await opSock.call("updateInventoryAsset", {
            id: brooksideAssetId,
            notes: "Updated by Brookside operator",
        });
        assert.strictEqual(updOk.ok, true);

        // DENIED updating ATHI RIVER asset
        const updDenied = await opSock.call("updateInventoryAsset", {
            id: athiAssetId,
            notes: "Cross-region tamper attempt",
        });
        assert.strictEqual(updDenied.ok, false);
        assert.match(updDenied.msg, /not permitted|denied/i);

        // DENIED deleting Brookside asset / monitor / unbinding
        const delAsset = await opSock.call("deleteInventoryAsset", brooksideAssetId);
        assert.strictEqual(delAsset.ok, false);
        const delMon = await opSock.call("deleteMonitor", brooksideMonitorId, false);
        assert.strictEqual(delMon.ok, false);
        const unbind = await opSock.call("unbindInventoryAsset", { id: brooksideAssetId });
        assert.strictEqual(unbind.ok, false);

        // DENIED changing system settings or managing employee accounts
        const setRes = await opSock.call("setSettings", { primaryBaseURL: "https://evil.test" }, "");
        assert.strictEqual(setRes.ok, false);
        const empListRes = await opSock.call("listEmployees");
        assert.strictEqual(empListRes.ok, false);

        // REST /coords & /cable-path: allowed on Brookside (200), DENIED on ATHI RIVER (403)
        const coordsOk = await invokeExpress(app, {
            url: `/api/monitor/${brooksideMonitorId}/coords`,
            headers: { Authorization: `Bearer ${operatorToken}` },
            body: { lat: -1.265, lng: 36.805 },
        });
        assert.strictEqual(coordsOk.status, 200);
        assert.strictEqual(coordsOk.body.ok, true);

        const coordsDenied = await invokeExpress(app, {
            url: `/api/monitor/${athiMonitorId}/coords`,
            headers: { Authorization: `Bearer ${operatorToken}` },
            body: { lat: -1.455, lng: 36.985 },
        });
        assert.strictEqual(coordsDenied.status, 403);

        const pathDenied = await invokeExpress(app, {
            url: `/api/monitor/${athiMonitorId}/cable-path`,
            headers: { Authorization: `Bearer ${operatorToken}` },
            body: { path: [[-1.45, 36.98], [-1.46, 36.99]] },
        });
        assert.strictEqual(pathDenied.status, 403);
    });

    it("3. Viewer is strictly read-only within Brookside and has WinBox/WebFig stripped server-side", async () => {
        const vwSock = createMockSocket({
            userID: adminUser.id,
            actorUserId: viewerUser.id,
            actorUsername: viewerUser.username,
            actorRole: "viewer",
            allowedRegions: ["Brookside"],
        });
        bindHandlers(vwSock);

        // Inventory list: only Brookside
        const invRes = await vwSock.call("listInventoryAssets", {});
        assert.strictEqual(invRes.ok, true);
        assert.strictEqual(invRes.data.length, 1);
        assert.strictEqual(invRes.data[0].warehouse_location, "Brookside");

        // MikroTik roots: ONLY Brookside AND WinBox/WebFig stripped!
        const mkRes = await vwSock.call("listRegionalMikrotiks");
        assert.strictEqual(mkRes.ok, true);
        assert.strictEqual(mkRes.data.length, 1);
        assert.strictEqual(mkRes.data[0].winbox_addr, null);
        assert.strictEqual(mkRes.data[0].webfig_url, null);

        // Monitor list filter: ONLY Brookside AND WinBox/WebFig stripped!
        const sampleMonitorMap = {
            [brooksideMonitorId]: { id: brooksideMonitorId, name: "172.16.11.41", district: "Brookside" },
            [athiMonitorId]: { id: athiMonitorId, name: "172.16.10.4", district: "ATHI RIVER" },
            [brooksideMkMonitorId]: {
                id: brooksideMkMonitorId,
                name: "Brookside-MK",
                mikrotikRegion: "Brookside",
                mikrotikWinbox: "mk.brookside.local:8291",
                mikrotikWebfig: "http://mk.brookside.local:8080",
            },
            [athiMkMonitorId]: {
                id: athiMkMonitorId,
                name: "Athi-MK",
                mikrotikRegion: "ATHI RIVER",
                mikrotikWinbox: "mk.athi.local:19179",
                mikrotikWebfig: "http://mk.athi.local:19180",
            },
        };
        const filteredForViewer = EmployeeAuthService.filterMonitorListForActor(sampleMonitorMap, vwSock);
        assert.ok(filteredForViewer[brooksideMonitorId]);
        assert.ok(filteredForViewer[brooksideMkMonitorId]);
        assert.strictEqual(filteredForViewer[athiMonitorId], undefined);
        assert.strictEqual(filteredForViewer[athiMkMonitorId], undefined);
        assert.strictEqual(filteredForViewer[brooksideMkMonitorId].mikrotikWinbox, undefined);
        assert.strictEqual(filteredForViewer[brooksideMkMonitorId].mikrotikWebfig, undefined);

        // Viewer DENIED on all write endpoints (Socket + REST)
        const createRes = await vwSock.call("createInventoryAsset", { name: "X", region: "Brookside" });
        assert.strictEqual(createRes.ok, false);
        const updRes = await vwSock.call("updateInventoryAsset", { id: brooksideAssetId, notes: "nope" });
        assert.strictEqual(updRes.ok, false);
        const mkSaveRes = await vwSock.call("saveRegionalMikrotik", { region: "Brookside", name: "X" });
        assert.strictEqual(mkSaveRes.ok, false);

        const coordsRes = await invokeExpress(app, {
            url: `/api/monitor/${brooksideMonitorId}/coords`,
            headers: { Authorization: `Bearer ${viewerToken}` },
            body: { lat: -1.27, lng: 36.81 },
        });
        assert.strictEqual(coordsRes.status, 403);

        const pathRes = await invokeExpress(app, {
            url: `/api/monitor/${brooksideMonitorId}/cable-path`,
            headers: { Authorization: `Bearer ${viewerToken}` },
            body: { path: [[-1.26, 36.80], [-1.27, 36.81]] },
        });
        assert.strictEqual(pathRes.status, 403);
    });

    it("4. Admin can reset password, disable, update regions, delete employee, and audit log records all actions with redaction", async () => {
        const adminSock = createMockSocket({
            userID: adminUser.id,
            actorUserId: adminUser.id,
            actorUsername: adminUser.username,
            actorRole: "admin",
            allowedRegions: null,
        });
        bindHandlers(adminSock);

        // Update operator regions
        const updEmp = await adminSock.call("updateEmployee", {
            id: operatorUser.id,
            allowedRegions: ["Brookside", "ATHI RIVER"],
            active: false,
        });
        assert.strictEqual(updEmp.ok, true);
        assert.deepStrictEqual(updEmp.data.allowedRegions, ["Brookside", "ATHI RIVER"]);
        assert.strictEqual(updEmp.data.active, false);

        // Reset password
        const rst = await adminSock.call("resetEmployeePassword", {
            id: operatorUser.id,
            newPassword: "NewOpPassword999",
        });
        assert.strictEqual(rst.ok, true);
        const reloadedOp = await R.findOne("user", " id = ? ", [operatorUser.id]);
        assert.strictEqual(passwordHash.verify("NewOpPassword999", reloadedOp.password), true);
        assert.strictEqual(passwordHash.verify("OpPassword123", reloadedOp.password), false);

        // Audit log check (including redaction of sensitive fields)
        await EmployeeAuditService.record({
            actor: adminSock,
            action: "test.redaction",
            targetType: "test",
            summary: "Check redaction",
            after: { password: "secret-value", token: "jwt-secret", safeField: "ok" },
        });

        const logsRes = await adminSock.call("listEmployeeAuditLogs", { limit: 50 });
        assert.strictEqual(logsRes.ok, true);
        const actions = logsRes.data.map((l) => l.action);
        assert.ok(actions.includes("employee.create"));
        assert.ok(actions.includes("inventory.update"));
        assert.ok(actions.includes("monitor.coords"));
        assert.ok(actions.includes("employee.toggle") || actions.includes("employee.update"));
        assert.ok(actions.includes("employee.reset_password"));

        const coordsLog = logsRes.data.find((l) => l.action === "monitor.coords");
        assert.strictEqual(coordsLog.actor_username, "op_brookside");
        assert.strictEqual(coordsLog.actor_role, "operator");
        assert.strictEqual(coordsLog.region, "Brookside");

        const redactLog = logsRes.data.find((l) => l.action === "test.redaction");
        const parsedAfter = JSON.parse(redactLog.after_json);
        assert.strictEqual(parsedAfter.password, "[REDACTED]");
        assert.strictEqual(parsedAfter.token, "[REDACTED]");
        assert.strictEqual(parsedAfter.safeField, "ok");

        // Delete viewer account
        const delVw = await adminSock.call("deleteEmployee", viewerUser.id);
        assert.strictEqual(delVw.ok, true);
        const deletedRow = await R.findOne("user", " id = ? ", [viewerUser.id]);
        assert.strictEqual(deletedRow, null);
    });

    it("5. P0/P1 hardening: all legacy admin handlers, chart/asset/bind cross-region, getSettings redaction, and status page auth/region filter", async () => {
        const opSock = createMockSocket({
            userID: adminUser.id,
            actorUserId: operatorUser.id,
            actorUsername: operatorUser.username,
            actorRole: "operator",
            allowedRegions: ["Brookside"],
        });
        bindHandlers(opSock);
        apiKeySocketHandler(opSock);
        proxySocketHandler(opSock);
        dockerSocketHandler(opSock);
        remoteBrowserSocketHandler(opSock);
        maintenanceSocketHandler(opSock);
        assetSocketHandler(opSock, { checkLogin, server: mockServer });
        chartSocketHandler(opSock);
        generalSocketHandler(opSock, mockServer);

        // P0 #2, #3, #4, #5 & NEW P1 #1: non-admin rejected on all admin handlers + bulk CSV import
        assert.strictEqual((await opSock.call("enableAPIKey", 1)).ok, false);
        assert.strictEqual((await opSock.call("addProxy", {}, null)).ok, false);
        assert.strictEqual((await opSock.call("addDockerHost", {}, null)).ok, false);
        assert.strictEqual((await opSock.call("addRemoteBrowser", {}, null)).ok, false);
        assert.strictEqual((await opSock.call("addMaintenance", {})).ok, false);
        assert.strictEqual((await opSock.call("testChrome", "/bin/sh")).ok, false);
        assert.strictEqual((await opSock.call("getAssetMetrics")).ok, false);
        assert.strictEqual((await opSock.call("importInventoryAssetsCsv", { csvText: "asset_code,warehouse_location\nX1,ATHI RIVER", dryRun: false })).ok, false);

        // P1 #6 & #7: cross-region chart & bind rejected
        assert.strictEqual((await opSock.call("getMonitorChartData", athiMonitorId, 24)).ok, false);
        assert.strictEqual((await opSock.call("getAsset", athiMonitorId)).ok, false);
        assert.strictEqual((await opSock.call("bindInventoryAsset", { id: brooksideAssetId, monitor_id: athiMonitorId })).ok, false);

        // P1 #11: getSettings strips sensitive keys for non-admin
        await Settings.set("steamAPIKey", "TOP-SECRET-STEAM-KEY", "general");
        const opSettings = await opSock.call("getSettings");
        assert.strictEqual(opSettings.ok, true);
        assert.strictEqual(opSettings.data.steamAPIKey, undefined);

        // P1 #10: /api/status-page/xnet requires auth (401 when anonymous) and filters regions for employee
        // Seed default status page xnet with both Brookside & ATHI RIVER groups (hermetic)
        await R.exec("INSERT OR IGNORE INTO status_page (slug, title, published) VALUES ('xnet', 'X NET', 1)");
        const spId = Number(await R.getCell("SELECT id FROM status_page WHERE slug = 'xnet'"));
        await R.exec("DELETE FROM monitor_group WHERE group_id IN (SELECT id FROM `group` WHERE status_page_id = ?)", [spId]);
        await R.exec("DELETE FROM `group` WHERE status_page_id = ?", [spId]);
        await R.exec("INSERT INTO `group` (name, public, status_page_id, weight) VALUES ('Brookside', 1, ?, 1)", [spId]);
        const gBrk = Number(await R.getCell("SELECT last_insert_rowid()"));
        await R.exec("INSERT INTO `group` (name, public, status_page_id, weight) VALUES ('ATHI RIVER', 1, ?, 2)", [spId]);
        const gAthi = Number(await R.getCell("SELECT last_insert_rowid()"));
        await R.exec("INSERT INTO monitor_group (monitor_id, group_id, weight) VALUES (?, ?, 1)", [brooksideMonitorId, gBrk]);
        await R.exec("INSERT INTO monitor_group (monitor_id, group_id, weight) VALUES (?, ?, 1)", [athiMonitorId, gAthi]);

        const anonRes = await invokeExpress(app, { method: "GET", url: "/api/status-page/xnet" });
        assert.strictEqual(anonRes.status, 401);

        // Re-enable operatorUser with Brookside only for token check
        await R.exec("UPDATE `user` SET active = 1, allowed_regions = ? WHERE id = ?", [JSON.stringify(["Brookside"]), operatorUser.id]);
        const refreshedOp = await R.findOne("user", " id = ? ", [operatorUser.id]);
        const freshOpToken = User.createJWT(refreshedOp, mockServer.jwtSecret);

        const opSpRes = await invokeExpress(app, {
            method: "GET",
            url: "/api/status-page/xnet",
            headers: { Authorization: `Bearer ${freshOpToken}` },
        });
        assert.strictEqual(opSpRes.status, 200);
        assert.strictEqual(opSpRes.body.publicGroupList.length, 1);
        assert.strictEqual(opSpRes.body.publicGroupList[0].name, "Brookside");

        const adminSpRes = await invokeExpress(app, {
            method: "GET",
            url: "/api/status-page/xnet",
            headers: { Authorization: `Bearer ${adminToken}` },
        });
        assert.strictEqual(adminSpRes.status, 200);
        assert.strictEqual(adminSpRes.body.publicGroupList.length, 2);
    });

    it("7. Granular permissions: push_url & offline_defaults are admin-only by default, assignable by admin, enforced server-side", async () => {
        const { generalSocketHandler } = require("../../server/socket-handlers/general-socket-handler");

        // Set a known pushToken on brooksideMonitorId
        await R.exec("UPDATE monitor SET type = 'push', push_token = 'SECRET_PUSH_TOKEN_001' WHERE id = ?", [brooksideMonitorId]);

        const adminSock = createMockSocket({
            userID: adminUser.id,
            actorUserId: adminUser.id,
            actorUsername: adminUser.username,
            actorRole: "admin",
            allowedRegions: null,
        });
        bindHandlers(adminSock);
        generalSocketHandler(adminSock, mockServer);

        // 7a. Default operator (NO extra permissions):
        const opDefaultSock = createMockSocket({
            userID: adminUser.id,
            actorUserId: operatorUser.id,
            actorUsername: operatorUser.username,
            actorRole: "operator",
            allowedRegions: ["Brookside"],
            actorPermissions: [],
        });
        bindHandlers(opDefaultSock);
        generalSocketHandler(opDefaultSock, mockServer);

        // pushToken stripped from monitorList for unpermitted operator
        const sampleMon = {
            [brooksideMonitorId]: {
                id: brooksideMonitorId,
                name: "172.16.11.41",
                type: "push",
                district: "Brookside",
                pushToken: "SECRET_PUSH_TOKEN_001",
            },
        };
        const filteredNoPerm = EmployeeAuthService.filterMonitorListForActor(sampleMon, opDefaultSock);
        assert.strictEqual(filteredNoPerm[brooksideMonitorId].pushToken, undefined, "pushToken must be stripped by default");

        // getPushExample rejected without push_url permission
        const pushExDenied = await opDefaultSock.call("getPushExample", "bash-curl");
        assert.strictEqual(pushExDenied.ok, false);

        // P1-1: add with forged pushToken is rejected server-side without push_url permission
        const addForgeDenied = await opDefaultSock.call("add", {
            name: "172.16.11.99",
            type: "push",
            district: "Brookside",
            interval: 90,
            retryInterval: 60,
            resendInterval: 0,
            maxretries: 2,
            timeout: 10,
            accepted_statuscodes: ["200-299"],
            pushToken: "FORGED_TOKEN_BY_UNPERMITTED_OP",
        });
        assert.strictEqual(addForgeDenied.ok, false);
        assert.match(addForgeDenied.msg, /permission denied/i);

        // P2-1: viewer cannot be granted push_url even if requested
        assert.deepStrictEqual(
            EmployeeAuthService.parsePermissions(["push_url", "offline_defaults"], "viewer"),
            ["offline_defaults"]
        );

        // editMonitor trying to tamper pushToken is rejected server-side
        const resetDenied = await opDefaultSock.call("editMonitor", {
            id: brooksideMonitorId,
            name: "172.16.11.41",
            type: "push",
            interval: 90,
            retryInterval: 60,
            resendInterval: 0,
            maxretries: 2,
            timeout: 10,
            accepted_statuscodes: ["200-299"],
            pushToken: "ATTACKER_NEW_TOKEN_999",
        });
        assert.strictEqual(resetDenied.ok, false);
        assert.match(resetDenied.msg, /permission denied/i);

        // Normal editMonitor without pushToken succeeds and preserves existing pushToken
        const normalEditOk = await opDefaultSock.call("editMonitor", {
            id: brooksideMonitorId,
            name: "172.16.11.41",
            type: "push",
            interval: 90,
            retryInterval: 60,
            resendInterval: 0,
            maxretries: 2,
            timeout: 10,
            accepted_statuscodes: ["200-299"],
        });
        assert.strictEqual(normalEditOk.ok, true);
        const tokenStillIntact = await R.getCell("SELECT push_token FROM monitor WHERE id = ?", [brooksideMonitorId]);
        assert.strictEqual(tokenStillIntact, "SECRET_PUSH_TOKEN_001");

        // getSettings strips global offline defaults for unpermitted operator
        const settingsNoPerm = await opDefaultSock.call("getSettings");
        assert.strictEqual(settingsNoPerm.ok, true);
        assert.strictEqual(settingsNoPerm.data.xnetStaleDefaultSeconds, undefined);
        assert.strictEqual(settingsNoPerm.data.xnetStaleRegionOverrides, undefined);

        // setXnetOfflineDefaults rejected without offline_defaults permission
        const staleDenied = await opDefaultSock.call("setXnetOfflineDefaults", {
            xnetStaleDefaultSeconds: 300,
            xnetStaleRegionOverrides: { Brookside: 60 },
        });
        assert.strictEqual(staleDenied.ok, false);

        // 7b. Admin assigns both permissions to operator via updateEmployee
        const grantRes = await adminSock.call("updateEmployee", {
            id: operatorUser.id,
            permissions: ["push_url", "offline_defaults"],
        });
        assert.strictEqual(grantRes.ok, true);
        assert.deepStrictEqual(grantRes.data.permissions, ["push_url", "offline_defaults"]);

        // Permitted operator socket
        const opGrantedSock = createMockSocket({
            userID: adminUser.id,
            actorUserId: operatorUser.id,
            actorUsername: operatorUser.username,
            actorRole: "operator",
            allowedRegions: ["Brookside"],
            actorPermissions: ["push_url", "offline_defaults"],
        });
        bindHandlers(opGrantedSock);
        generalSocketHandler(opGrantedSock, mockServer);

        // pushToken visible & resettable
        const filteredWithPerm = EmployeeAuthService.filterMonitorListForActor(sampleMon, opGrantedSock);
        assert.strictEqual(filteredWithPerm[brooksideMonitorId].pushToken, "SECRET_PUSH_TOKEN_001");

        const resetAllowed = await opGrantedSock.call("editMonitor", {
            id: brooksideMonitorId,
            name: "172.16.11.41",
            type: "push",
            interval: 90,
            retryInterval: 60,
            resendInterval: 0,
            maxretries: 2,
            timeout: 10,
            accepted_statuscodes: ["200-299"],
            pushToken: "NEW_AUTHORIZED_TOKEN_1234567890",
        });
        assert.strictEqual(resetAllowed.ok, true);
        const updatedToken = await R.getCell("SELECT push_token FROM monitor WHERE id = ?", [brooksideMonitorId]);
        assert.strictEqual(updatedToken, "NEW_AUTHORIZED_TOKEN_1234567890");

        // getSettings includes offline defaults, setXnetOfflineDefaults succeeds, but full setSettings stays admin-only
        const settingsWithPerm = await opGrantedSock.call("getSettings");
        assert.strictEqual(settingsWithPerm.ok, true);
        assert.ok(settingsWithPerm.data.xnetStaleDefaultSeconds != null);
        assert.ok(settingsWithPerm.data.xnetStaleRegionOverrides != null);

        const staleAllowed = await opGrantedSock.call("setXnetOfflineDefaults", {
            xnetStaleDefaultSeconds: 420,
            xnetStaleRegionOverrides: { Brookside: 75 },
        });
        assert.strictEqual(staleAllowed.ok, true);
        assert.strictEqual(staleAllowed.data.xnetStaleDefaultSeconds, 420);

        const fullSettingsStillDenied = await opGrantedSock.call("setSettings", { disableAuth: true }, "");
        assert.strictEqual(fullSettingsStillDenied.ok, false);

        // 7c. Viewer with offline_defaults can view but CANNOT write
        const vwWithPermSock = createMockSocket({
            userID: adminUser.id,
            actorUserId: viewerUser.id,
            actorUsername: viewerUser.username,
            actorRole: "viewer",
            allowedRegions: ["Brookside"],
            actorPermissions: ["offline_defaults"],
        });
        bindHandlers(vwWithPermSock);
        const vwSettings = await vwWithPermSock.call("getSettings");
        assert.strictEqual(vwSettings.ok, true);
        assert.ok(vwSettings.data.xnetStaleDefaultSeconds != null);
        const vwWriteDenied = await vwWithPermSock.call("setXnetOfflineDefaults", {
            xnetStaleDefaultSeconds: 500,
            xnetStaleRegionOverrides: {},
        });
        assert.strictEqual(vwWriteDenied.ok, false);
    });

    it("8. Per-account language preference: employees can set own language without affecting other accounts", async () => {
        const adminSock = createMockSocket({
            userID: adminUser.id,
            actorUserId: adminUser.id,
            actorUsername: adminUser.username,
            actorRole: "admin",
            allowedRegions: null,
        });
        bindHandlers(adminSock);

        const vw2Res = await adminSock.call("createEmployee", {
            username: "viewer_lang_test",
            password: "VwPassword123",
            role: "viewer",
            allowedRegions: ["Brookside"],
        });
        assert.strictEqual(vw2Res.ok, true);
        const viewer2Id = vw2Res.data.id;

        const opSock = createMockSocket({
            userID: adminUser.id,
            actorUserId: operatorUser.id,
            actorUsername: operatorUser.username,
            actorRole: "operator",
            allowedRegions: ["Brookside"],
        });
        bindHandlers(opSock);

        const vwSock = createMockSocket({
            userID: adminUser.id,
            actorUserId: viewer2Id,
            actorUsername: "viewer_lang_test",
            actorRole: "viewer",
            allowedRegions: ["Brookside"],
        });
        bindHandlers(vwSock);

        // Operator sets sw-KE, Viewer sets zh-CN; unsupported lang rejected
        const opSet = await opSock.call("setMyLanguage", "sw-KE");
        assert.strictEqual(opSet.ok, true);
        assert.strictEqual(opSet.language, "sw-KE");

        const vwSet = await vwSock.call("setMyLanguage", "zh-CN");
        assert.strictEqual(vwSet.ok, true);

        const invalidSet = await opSock.call("setMyLanguage", "fr-FR");
        assert.strictEqual(invalidSet.ok, false);

        // Verify isolation in DB: admin untouched, operator=sw-KE, viewer2=zh-CN
        const adminLang = await R.getCell("SELECT preferred_language FROM `user` WHERE id = ?", [adminUser.id]);
        const opLang = await R.getCell("SELECT preferred_language FROM `user` WHERE id = ?", [operatorUser.id]);
        const vwLang = await R.getCell("SELECT preferred_language FROM `user` WHERE id = ?", [viewer2Id]);
        assert.strictEqual(adminLang, null);
        assert.strictEqual(opLang, "sw-KE");
        assert.strictEqual(vwLang, "zh-CN");
    });

    it("9. P1 batch hardening: fail-closed roles, tag/group cross-region block, and scoped getMonitoringOverview", async () => {
        const { tagSocketHandler } = require("../../server/socket-handlers/tag-socket-handler");

        // P1-1: Unknown / empty / null / post-logout roles fail-closed to viewer with zero regions & permissions
        assert.strictEqual(EmployeeAuthService.normalizeRole(null), "viewer");
        assert.strictEqual(EmployeeAuthService.normalizeRole(""), "viewer");
        assert.strictEqual(EmployeeAuthService.normalizeRole("superhacker"), "viewer");
        const emptyCtx = EmployeeAuthService.getActorContext(null);
        assert.strictEqual(emptyCtx.isAdmin, false);
        assert.strictEqual(emptyCtx.role, "viewer");
        assert.deepStrictEqual(emptyCtx.allowedRegions, []);
        assert.strictEqual(emptyCtx.canManagePushUrl, false);
        const loggedOutCtx = EmployeeAuthService.getActorContext({
            actorRole: null,
            allowedRegions: ["Brookside"],
            actorPermissions: ["push_url", "offline_defaults"],
        });
        assert.strictEqual(loggedOutCtx.isAdmin, false);
        assert.strictEqual(loggedOutCtx.role, "viewer");
        assert.deepStrictEqual(loggedOutCtx.allowedRegions, []);
        assert.deepStrictEqual(loggedOutCtx.permissions, []);
        assert.strictEqual(loggedOutCtx.canManageOfflineDefaults, false);
        const corruptCtx = EmployeeAuthService.getActorContext({
            role: "superhacker",
            allowedRegions: ["Brookside"],
            permissions: ["offline_defaults"],
        });
        assert.strictEqual(corruptCtx.role, "viewer");
        assert.deepStrictEqual(corruptCtx.allowedRegions, []);
        assert.deepStrictEqual(corruptCtx.permissions, []);
        const bareObjCtx = EmployeeAuthService.getActorContext({ userID: 1 });
        assert.strictEqual(bareObjCtx.isAdmin, false);
        assert.strictEqual(bareObjCtx.role, "viewer");

        // P1-2: Tag-as-region bypass blocked (addMonitorTag rejects unauthorized region tag; authoritative region wins)
        const opSock = createMockSocket({
            userID: adminUser.id,
            actorUserId: operatorUser.id,
            actorUsername: operatorUser.username,
            actorRole: "operator",
            allowedRegions: ["Brookside"],
        });
        bindHandlers(opSock);
        tagSocketHandler(opSock, { checkLogin, server: mockServer });

        await R.exec("INSERT OR IGNORE INTO tag (name, color) VALUES ('ATHI RIVER', '#2563eb')");
        const athiTagId = Number(await R.getCell("SELECT id FROM tag WHERE name = 'ATHI RIVER'"));

        const crossTagRes = await opSock.call("addMonitorTag", athiTagId, brooksideMonitorId, null);
        assert.strictEqual(crossTagRes.ok, false);
        assert.match(crossTagRes.msg, /permission denied/i);

        // Even if a non-region tag exists in DB, authoritative district/inventory region takes precedence
        const monRegions = await EmployeeAuthService.resolveMonitorRegionsById(brooksideMonitorId);
        assert.strictEqual(monRegions.has("brookside"), true);
        assert.strictEqual(monRegions.has("athi river"), false);

        // P1-2b: Group monitor rename by non-admin operator is rejected
        await R.exec("INSERT INTO monitor (user_id, name, type, active, interval) VALUES (?, 'Brookside', 'group', 1, 60)", [adminUser.id]);
        const grpId = Number(await R.getCell("SELECT last_insert_rowid()"));
        const renameGrpRes = await opSock.call("editMonitor", {
            id: grpId,
            name: "ATHI RIVER",
            type: "group",
            interval: 60,
            retryInterval: 60,
            resendInterval: 0,
            maxretries: 0,
            timeout: 10,
            accepted_statuscodes: ["200-299"],
        });
        assert.strictEqual(renameGrpRes.ok, false);
        assert.match(renameGrpRes.msg, /admin privileges required/i);

        // P1-3: getMonitoringOverview filters undeployedCount, pendingDiscoveryCount, staleConfig.regionOverrides by allowedRegions
        await R.exec(
            "INSERT INTO inventory_assets (asset_code, warehouse_location, lifecycle_state) VALUES ('UNDEP-ATHI', 'ATHI RIVER', 'inventory')"
        );
        await R.exec(
            "INSERT INTO discovered_assets (region, ip_address, mac_address, status, first_seen_at, last_seen_at) VALUES ('ATHI RIVER', '172.16.10.99', 'AA:11:22:33:44:99', 'pending', datetime('now'), datetime('now'))"
        );
        const opOverview = await opSock.call("getMonitoringOverview");
        assert.strictEqual(opOverview.ok, true);
        assert.strictEqual(opOverview.data.undeployedCount, 0, "Brookside operator must not see ATHI RIVER undeployed count");
        assert.strictEqual(opOverview.data.pendingDiscoveryCount, 0, "Brookside operator must not see ATHI RIVER pending discovery count");
        assert.strictEqual(opOverview.data.staleConfig.regionOverrides["KAWANGWARE"], undefined, "Unallowed region override must be stripped");
    });
});
