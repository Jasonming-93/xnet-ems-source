const { describe, test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const { R } = require("redbean-node");
const TestDB = require("../mock-testdb");
const DiscoveryService = require("../../server/services/DiscoveryService");
const MonitorAssetsService = require("../../server/service/MonitorAssetsService");
const TopologyRepository = require("../../server/repositories/TopologyRepository");
const apiRouter = require("../../server/routers/api-router");
const statusPageRouter = require("../../server/routers/status-page-router");
const StatusPageService = require("../../server/services/StatusPageService");

const TEST_DIR = "./data/test-p2-batch-fixes";
const testDb = new TestDB(TEST_DIR);

/**
 * Invoke a GET handler on an Express router directly in-memory.
 */
function invokeRouterGet(router, routePath, { params = {}, query = {}, user = null } = {}) {
    return new Promise((resolve, reject) => {
        const layer = router.stack.find(
            (l) => l.route && l.route.path === routePath && l.route.methods.get
        );
        if (!layer) {
            return reject(new Error(`GET route not found: ${routePath}`));
        }
        const handler = layer.route.stack[layer.route.stack.length - 1].handle;
        let statusCode = 200;
        const req = {
            method: "GET",
            url: routePath,
            params,
            query,
            headers: {},
            user,
            ip: "127.0.0.1",
        };
        const res = {
            setHeader() {},
            status(code) {
                statusCode = code;
                return this;
            },
            json(payload) {
                resolve({ status: statusCode, body: payload });
                return this;
            },
            send(payload) {
                resolve({ status: statusCode, body: payload });
                return this;
            },
        };
        Promise.resolve(handler(req, res, (err) => err && reject(err))).catch(reject);
    });
}

describe("Batch 2 P2 Fixes Regression Suite", () => {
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

    test("1) Cross-region same IP discovery does not trigger false mac_changed conflict", async () => {
        const resA = await DiscoveryService.ingestReport({
            region: "Brookside",
            hosts: [{ ip: "172.16.99.10", mac: "AA:11:22:33:44:01" }],
        });
        assert.strictEqual(resA.autoCreated, 1);
        assert.strictEqual(resA.macChanged, 0);

        const resB = await DiscoveryService.ingestReport({
            region: "ATHI RIVER",
            hosts: [{ ip: "172.16.99.10", mac: "AA:11:22:33:44:02" }],
        });
        assert.strictEqual(resB.autoCreated, 1, "Same IP in different region should auto-ledger instead of mac_changed");
        assert.strictEqual(resB.macChanged, 0, "Different region same IP must not flag mac_changed");

        // Same region, same IP, different MAC MUST still trigger mac_changed
        const resConflict = await DiscoveryService.ingestReport({
            region: "Brookside",
            hosts: [{ ip: "172.16.99.10", mac: "AA:11:22:33:44:99" }],
        });
        assert.strictEqual(resConflict.macChanged, 1, "Same region + same IP + different MAC must flag mac_changed");

        // Same single report containing two distinct MACs claiming the same new IP in the same region
        const resSameReportDup = await DiscoveryService.ingestReport({
            region: "KAWANGWARE",
            hosts: [
                { ip: "172.16.99.20", mac: "BB:11:22:33:44:01" },
                { ip: "172.16.99.20", mac: "BB:11:22:33:44:02" },
            ],
        });
        assert.strictEqual(resSameReportDup.autoCreated, 1, "Only the first host should auto-ledger");
        assert.strictEqual(resSameReportDup.macChanged, 1, "Second host with same IP in same report must flag mac_changed");
    });

    test("2) Rate limiter returns HTTP 429 after maxRequests", () => {
        const limiter = apiRouter.createMapWriteRateLimiter({ maxRequests: 2, windowMs: 60000 });
        let nextCalls = 0;
        let lastStatus = 200;
        let lastBody = null;
        const req = { method: "POST", ip: "10.0.0.55" };
        const res = {
            status(code) {
                lastStatus = code;
                return this;
            },
            json(body) {
                lastBody = body;
                return this;
            },
        };
        const next = () => { nextCalls += 1; };

        limiter(req, res, next);
        limiter(req, res, next);
        assert.strictEqual(nextCalls, 2);
        assert.strictEqual(lastStatus, 200);

        limiter(req, res, next);
        assert.strictEqual(nextCalls, 2);
        assert.strictEqual(lastStatus, 429);
        assert.strictEqual(lastBody.ok, false);
    });

    test("3) MonitorAssetsService.updateLinePath and TopologyRepository.updateLinePath keep cables.path and line_path in sync", async () => {
        const [monitorId] = await R.knex("monitor").insert({
            name: "172.16.99.90",
            type: "push",
            active: 1,
            user_id: 1,
            interval: 60,
        });
        await R.exec(
            "INSERT INTO monitor_assets (monitor_id, cables, line_path) VALUES (?, ?, ?)",
            [monitorId, JSON.stringify({ data: "4C", path: [[1, 2], [3, 4]] }), JSON.stringify([[1, 2], [3, 4]])]
        );

        await MonitorAssetsService.updateLinePath(monitorId, []);
        let row = await R.getRow("SELECT cables, line_path FROM monitor_assets WHERE monitor_id = ?", [monitorId]);
        assert.deepStrictEqual(JSON.parse(row.line_path), []);
        assert.deepStrictEqual(JSON.parse(row.cables).path, []);
        assert.strictEqual(JSON.parse(row.cables).data, "4C");

        await TopologyRepository.updateLinePath(monitorId, JSON.stringify([[-1.29, 36.82]]));
        row = await R.getRow("SELECT cables, line_path FROM monitor_assets WHERE monitor_id = ?", [monitorId]);
        assert.deepStrictEqual(JSON.parse(row.line_path), [[-1.29, 36.82]]);
        assert.deepStrictEqual(JSON.parse(row.cables).path, [[-1.29, 36.82]]);
    });

    test("4) Status page strips global incidents/maintenance for non-admin and blocks incident-history with 403", async () => {
        await StatusPageService.ensureDefaultStatusPageAndSyncDeployed();

        const nonAdminUser = {
            id: 1,
            actorRole: "viewer",
            allowedRegions: ["Brookside"],
            actorPermissions: [],
        };
        const adminUser = {
            id: 1,
            actorRole: "admin",
            allowedRegions: [],
            actorPermissions: [],
        };

        const spRes = await invokeRouterGet(statusPageRouter, "/api/status-page/:slug", {
            params: { slug: StatusPageService.DEFAULT_STATUS_PAGE_SLUG },
            user: nonAdminUser,
        });
        assert.strictEqual(spRes.status, 200);
        assert.strictEqual(spRes.body.incident, null);
        assert.deepStrictEqual(spRes.body.incidents, []);
        assert.deepStrictEqual(spRes.body.maintenanceList, []);

        const histViewer = await invokeRouterGet(statusPageRouter, "/api/status-page/:slug/incident-history", {
            params: { slug: StatusPageService.DEFAULT_STATUS_PAGE_SLUG },
            user: nonAdminUser,
        });
        assert.strictEqual(histViewer.status, 403);
        assert.strictEqual(histViewer.body.ok, false);

        const histAdmin = await invokeRouterGet(statusPageRouter, "/api/status-page/:slug/incident-history", {
            params: { slug: StatusPageService.DEFAULT_STATUS_PAGE_SLUG },
            user: adminUser,
        });
        assert.strictEqual(histAdmin.status, 200);
        assert.strictEqual(histAdmin.body.ok, true);
    });
});
