const { describe, it, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const os = require("os");
const express = require("express");
const jwt = require("jsonwebtoken");
const { R } = require("redbean-node");
const Database = require("../../server/database");
const { UptimeKumaServer } = require("../../server/uptime-kuma-server");
const { shake256, SHAKE256_LENGTH } = require("../../server/util-server");
const InventoryAssetService = require("../../server/services/InventoryAssetService");
const GISService = require("../../server/services/GISService");
const Monitor = require("../../server/model/monitor");
const apiRouter = require("../../server/routers/api-router");

function postJson(routerApp, urlPath, body, headers = {}) {
    return new Promise((resolve, reject) => {
        const lowerHeaders = {};
        for (const [k, v] of Object.entries(headers || {})) {
            lowerHeaders[k.toLowerCase()] = v;
        }
        const req = {
            method: "POST",
            url: urlPath,
            originalUrl: urlPath,
            headers: lowerHeaders,
            body,
            query: {},
            ip: "127.0.0.1",
            socket: { remoteAddress: "127.0.0.1" },
        };
        const resHeaders = {};
        const res = {
            statusCode: 200,
            setHeader(k, v) { resHeaders[k.toLowerCase()] = v; },
            header(k, v) { resHeaders[k.toLowerCase()] = v; return this; },
            getHeader(k) { return resHeaders[k.toLowerCase()]; },
            status(code) { this.statusCode = code; return this; },
            sendStatus(code) { this.statusCode = code; resolve({ status: code, json: null, text: "" }); return this; },
            json(obj) { resolve({ status: this.statusCode, json: obj, text: JSON.stringify(obj) }); return this; },
            send(text) { resolve({ status: this.statusCode, json: null, text: String(text) }); return this; },
            end(text = "") { resolve({ status: this.statusCode, json: null, text: String(text) }); return this; },
        };
        routerApp.handle(req, res, (err) => {
            if (err) reject(err);
            else resolve({ status: 404, json: null, text: "Not Found" });
        });
    });
}

describe("P0 Audit Fixes (#1, #2, #3, #5, #7)", () => {
    let tmpDir;
    let userId;
    let monitorId;
    let assetId;
    let adminToken;
    let app;

    before(async () => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "xnet-p0-audit-"));
        Database.initDataDir({ "data-dir": tmpDir });
        Database.writeDBConfig({ type: "sqlite" });
        await Database.connect(false, true, true);
        await Database.patch();

        await R.exec("INSERT INTO user (username, password, active) VALUES ('admin', 'secret-hash', 1)");
        userId = await R.getCell("SELECT id FROM user WHERE username = 'admin'");

        const ukServer = UptimeKumaServer.getInstance();
        ukServer.jwtSecret = "test-jwt-secret-for-p0-audit";
        adminToken = jwt.sign(
            { username: "admin", h: shake256("secret-hash", SHAKE256_LENGTH) },
            ukServer.jwtSecret
        );

        await R.exec(
            "INSERT INTO monitor (name, active, user_id, type, hostname, url, interval, retry_interval, maxretries, timeout) VALUES ('172.16.11.41', 1, ?, 'push', '172.16.11.41', 'http://172.16.11.41', 90, 90, 0, 10)",
            [userId]
        );
        monitorId = Number(await R.getCell("SELECT id FROM monitor WHERE hostname = '172.16.11.41'"));

        const asset = await InventoryAssetService.createAsset({
            asset_code: "172.16.11.41",
            mac_address: "AA:BB:CC:DD:EE:41",
            warehouse_location: "Brookside",
            lifecycle_state: "deployed",
            current_monitor_id: monitorId,
            latitude: -1.25,
            longitude: 36.80,
        }, String(userId));
        assetId = Number(asset.id);

        app = express();
        app.use(apiRouter);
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

    it("#3 rejects unauthenticated writes (401), invalid params/paths (400), unknown monitors (404), and enforces rate limit (429)", async () => {
        // Unauthenticated coords -> 401
        const unauthCoords = await postJson(app, `/api/monitor/${monitorId}/coords`, { lat: -1.29, lng: 36.82 });
        assert.strictEqual(unauthCoords.status, 401);

        // Unauthenticated cable-path -> 401
        const unauthPath = await postJson(app, `/api/monitor/${monitorId}/cable-path`, { path: [[-1.29, 36.82]] });
        assert.strictEqual(unauthPath.status, 401);

        const authHeader = { Authorization: `Bearer ${adminToken}` };

        // Non-existent monitor -> 404
        const missingMon = await postJson(app, "/api/monitor/999999/coords", { lat: -1.29, lng: 36.82 }, authHeader);
        assert.strictEqual(missingMon.status, 404);

        // Invalid cable-path point -> 400
        const badPath = await postJson(app, `/api/monitor/${monitorId}/cable-path`, { path: [[999, 36.82]] }, authHeader);
        assert.strictEqual(badPath.status, 400);

        // Oversized cable-path (>200 points) -> 400
        const tooManyPoints = Array.from({ length: 201 }, () => [-1.29, 36.82]);
        const oversizedPath = await postJson(app, `/api/monitor/${monitorId}/cable-path`, { path: tooManyPoints }, authHeader);
        assert.strictEqual(oversizedPath.status, 400);

        // Rate limiter unit test -> 429 after maxRequests
        const limiter = apiRouter.createMapWriteRateLimiter({ maxRequests: 2, windowMs: 60_000 });
        let statusSet = 200;
        let passed = 0;
        const fakeReq = { method: "POST", ip: "10.0.0.1" };
        const fakeRes = {
            status(code) { statusSet = code; return this; },
            json() { return this; },
        };
        limiter(fakeReq, fakeRes, () => { passed++; });
        limiter(fakeReq, fakeRes, () => { passed++; });
        limiter(fakeReq, fakeRes, () => { passed++; });
        assert.strictEqual(passed, 2);
        assert.strictEqual(statusSet, 429);
    });

    it("#1 syncs coordinates to inventory_assets via current_monitor_id in both REST and GISService", async () => {
        const authHeader = { Authorization: `Bearer ${adminToken}` };

        // 1) REST POST /api/monitor/:id/coords
        const res = await postJson(app, `/api/monitor/${monitorId}/coords`, { lat: -1.291234, lng: 36.821234 }, authHeader);
        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.json.ok, true);

        let invRow = await R.getRow("SELECT latitude, longitude FROM inventory_assets WHERE id = ?", [assetId]);
        assert.strictEqual(invRow.latitude, -1.291234);
        assert.strictEqual(invRow.longitude, 36.821234);

        // 2) GISService.updateCoords
        await GISService.updateCoords(monitorId, userId, -1.301111, 36.831111);
        invRow = await R.getRow("SELECT latitude, longitude FROM inventory_assets WHERE id = ?", [assetId]);
        assert.strictEqual(invRow.latitude, -1.301111);
        assert.strictEqual(invRow.longitude, 36.831111);
    });

    it("#2 persists cable-path consistently to both cables.path and line_path and reads back in Monitor.toJSON()", async () => {
        const authHeader = { Authorization: `Bearer ${adminToken}` };
        const expectedPath = [[-1.292, 36.822], [-1.295, 36.825]];

        const res = await postJson(app, `/api/monitor/${monitorId}/cable-path`, { path: expectedPath }, authHeader);
        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.json.ok, true);

        const ma = await R.getRow("SELECT cables, line_path FROM monitor_assets WHERE monitor_id = ?", [monitorId]);
        assert.deepStrictEqual(JSON.parse(ma.line_path), expectedPath);
        assert.deepStrictEqual(JSON.parse(ma.cables).path, expectedPath);

        const monBean = await R.findOne("monitor", " id = ? ", [monitorId]);
        const preload = await Monitor.preparePreloadData([monBean]);
        const json = monBean.toJSON(preload, true);
        assert.deepStrictEqual(json.cablePath, expectedPath);

        // Also verify legacy fallback: if line_path is "[]" while cables.path is non-empty, Monitor.toJSON() still reads cables.path
        await R.exec("UPDATE monitor_assets SET line_path = '[]' WHERE monitor_id = ?", [monitorId]);
        const preloadLegacy = await Monitor.preparePreloadData([monBean]);
        const jsonLegacy = monBean.toJSON(preloadLegacy, true);
        assert.deepStrictEqual(jsonLegacy.cablePath, expectedPath);
    });

    it("#5 & #7 compose.xnet.yaml sets target, diagnostic report/scratch files removed, and ignore rules added", () => {
        const rootDir = path.join(__dirname, "../..");
        const compose = fs.readFileSync(path.join(rootDir, "compose.xnet.yaml"), "utf-8");
        assert.ok(/target:\s*(release|rootless)/.test(compose), "compose.xnet.yaml must specify build target");

        for (const f of [
            "report.20260521.164056.68349.0.001.json",
            "chinese_lines.txt",
            "test-drop-unique.js",
            "test_mac.js",
            "sync-lang.js",
            "run_migration.js",
        ]) {
            assert.strictEqual(fs.existsSync(path.join(rootDir, f)), false, `Scratch file should be removed: ${f}`);
        }

        const gitignore = fs.readFileSync(path.join(rootDir, ".gitignore"), "utf-8");
        const dockerignore = fs.readFileSync(path.join(rootDir, ".dockerignore"), "utf-8");
        assert.ok(gitignore.includes("report.*.json"), ".gitignore must ignore report.*.json");
        assert.ok(dockerignore.includes("report.*.json"), ".dockerignore must ignore report.*.json");
    });
});
