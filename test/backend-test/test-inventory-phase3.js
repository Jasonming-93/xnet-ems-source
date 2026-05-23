const { describe, test, before, after } = require("node:test");
const assert = require("node:assert");
const TestDB = require("../mock-testdb");
const { R } = require("redbean-node");
const ioClient = require("socket.io-client");

const EventBus = require("../../server/core/EventBus");
const OutboxWorker = require("../../server/core/OutboxWorker");
const RegisterEvents = require("../../server/core/register-domain-events");
const InventoryAssetService = require("../../server/services/InventoryAssetService");
const { UptimeKumaServer } = require("../../server/uptime-kuma-server");
const { monitorSocketHandler } = require("../../server/socket-handlers/monitor-socket-handler");
const { inventorySocketHandler } = require("../../server/socket-handlers/inventory-socket-handler");

const testDb = new TestDB("./data/test-phase3");
const PORT = 3023; // separate port to avoid collision (3019=wiring, 3021/3022=distributed)

describe("TASK Phase 3 - Inventory and Monitor Socket-Level Integrations", () => {
    let serverInstance = null;
    let clientSocket = null;
    let serverSocket = null;
    let userId = null;

    before(async () => {
        // 1. Setup Database
        const { sync: rimrafSync } = require("rimraf");
        rimrafSync("./data/test-phase3");
        process.env.DATA_DIR = "./data/test-phase3";
        await testDb.create();

        // 2. Dispense default user
        const user = R.dispense("user");
        user.username = "phase3-test-admin";
        user.password = "password";
        user.active = 1;
        await R.store(user);
        userId = user.id;

        // 3. Reset singleton and create a fresh server instance
        // (Previous test suites may have closed the old instance without resetting the singleton)
        UptimeKumaServer.resetInstance();
        serverInstance = UptimeKumaServer.getInstance();
        await serverInstance.start();

        // Enforce port/hostname config
        process.env.PORT = PORT;
        process.env.HOSTNAME = "127.0.0.1";

        // Listen HTTP/WS
        await new Promise((resolve) => {
            serverInstance.httpServer.listen(PORT, "127.0.0.1", () => {
                resolve();
            });
        });

        // 4. Wire everything according to boot order
        await OutboxWorker.start();
        RegisterEvents.register({ io: serverInstance.io, server: serverInstance });

        // 5. Setup client connection & mock login
        clientSocket = ioClient(`http://127.0.0.1:${PORT}`, {
            transports: ["websocket"],
            forceNew: true,
        });

        await new Promise((resolve) => {
            clientSocket.on("connect", () => {
                resolve();
            });
        });

        // Mock the socket server to join the client to the user room (userId)
        for (const socket of serverInstance.io.of("/").sockets.values()) {
            serverSocket = socket;
            break;
        }
        assert.ok(serverSocket);
        serverSocket.userID = userId;
        serverSocket.join(userId);
        serverSocket.join(String(userId));

        const io = serverInstance.io;
        const server = serverInstance;
        const checkLogin = (socket) => {
            if (!socket.userID) {
                throw new Error("Not logged in");
            }
        };
        const startMonitor = async (userID, monitorID) => {
            await R.exec("UPDATE monitor SET active = 1 WHERE id = ? AND user_id = ? ", [monitorID, userID]);
        };
        const pauseMonitor = async (userID, monitorID) => {
            await R.exec("UPDATE monitor SET active = 0 WHERE id = ? AND user_id = ? ", [monitorID, userID]);
        };
        const restartMonitor = async (userID, monitorID) => {
            await startMonitor(userID, monitorID);
        };
        const updateMonitorNotification = async (monitorID, notificationIDList) => {};

        monitorSocketHandler(serverSocket, server, io, {
            checkLogin,
            startMonitor,
            pauseMonitor,
            restartMonitor,
            updateMonitorNotification,
        });

        inventorySocketHandler(serverSocket, server, io, { checkLogin });
    });

    after(async () => {
        // Cleanup intervals & listeners
        RegisterEvents.unregister();
        OutboxWorker.stop();

        if (clientSocket) {
            clientSocket.disconnect();
        }
        if (serverInstance) {
            if (serverInstance.io) {
                await new Promise((resolve) => serverInstance.io.close(resolve));
            }
            if (serverInstance.httpServer) {
                if (typeof serverInstance.httpServer.closeAllConnections === "function") {
                    serverInstance.httpServer.closeAllConnections();
                }
                await new Promise((resolve) => serverInstance.httpServer.close(resolve));
            }
        }
        await testDb.destroy();
        // Reset singleton so subsequent tests can create a fresh instance
        UptimeKumaServer.resetInstance();
        process.exit(0);
    });

    // ────────────────────────────────────────────────────────────────
    // Test 1: GIS Gatekeeper works for getMonitorJSONList
    // ────────────────────────────────────────────────────────────────
    test("GIS Gatekeeper filters out monitors bound to non-deployed assets but keeps deployed and unbound ones", async () => {
        // 1. Create 3 monitors
        const m1 = R.dispense("monitor");
        m1.name = "M1-Staging";
        m1.type = "ping";
        m1.active = 1;
        m1.user_id = userId;
        await R.store(m1);

        const m2 = R.dispense("monitor");
        m2.name = "M2-Deployed";
        m2.type = "ping";
        m2.active = 1;
        m2.user_id = userId;
        await R.store(m2);

        const m3 = R.dispense("monitor");
        m3.name = "M3-Unbound";
        m3.type = "ping";
        m3.active = 1;
        m3.user_id = userId;
        await R.store(m3);

        // 2. Create and bind assets
        const asset1 = await InventoryAssetService.createAsset({
            asset_code: "AST-01",
            mac_address: "11:22:33:44:55:66",
            lifecycle_state: "staging",
            current_monitor_id: m1.id
        }, String(userId));

        const asset2 = await InventoryAssetService.createAsset({
            asset_code: "AST-02",
            mac_address: "22:33:44:55:66:77",
            lifecycle_state: "deployed",
            current_monitor_id: m2.id
        }, String(userId));

        // 3. Fetch list
        const list = await serverInstance.getMonitorJSONList(userId);

        // 4. Assertions
        assert.ok(!list[m1.id], "M1 (staging asset) should be filtered out by GIS Gatekeeper");
        assert.ok(list[m2.id], "M2 (deployed asset) should NOT be filtered out");
        assert.ok(list[m3.id], "M3 (unbound monitor) should NOT be filtered out");
    });

    // ────────────────────────────────────────────────────────────────
    // Test 2: Auto-Bind Hook on Monitor Creation (MAC match)
    // ────────────────────────────────────────────────────────────────
    test("Auto-Bind hook pairs new monitor with in-stock asset by MAC match", async () => {
        // 1. Create in-stock asset with MAC
        const mac = "AA:BB:CC:DD:EE:FF";
        const asset = await InventoryAssetService.createAsset({
            asset_code: "AST-03",
            mac_address: mac,
            lifecycle_state: "inventory"
        }, String(userId));

        // 2. Add monitor via socket emitting
        const monitorPayload = {
            name: "Auto-Bind MAC Monitor",
            type: "ping",
            hostname: "127.0.0.1",
            interval: 60,
            active: true,
            macAddress: mac, // physical field
            accepted_statuscodes: ["200-299"],
            notificationIDList: [],
            conditions: []
        };

        const response = await new Promise((resolve) => {
            clientSocket.emit("add", monitorPayload, (res) => {
                console.log("DEBUG: add response received:", res);
                resolve(res);
            });
        });

        assert.ok(response.ok, `Add monitor failed: ${JSON.stringify(response)}`);
        const newMonitorId = response.monitorID;

        try {
            // 3. Verify asset state and binding
            const updatedAsset = await InventoryAssetService.getAsset(asset.id);
            assert.strictEqual(updatedAsset.currentMonitorId, newMonitorId, "Asset should be bound to new monitor ID");
            assert.strictEqual(updatedAsset.lifecycleState, "deployed", "Asset lifecycle_state should transition to deployed");

            // 4. Verify monitor is visible
            const list = await serverInstance.getMonitorJSONList(userId);
            assert.ok(list[newMonitorId], "Newly auto-bound monitor should be visible in getMonitorJSONList");
        } catch (err) {
            console.error("TEST 2 ASSERTION ERROR:", err);
            try {
                const updatedAsset = await InventoryAssetService.getAsset(asset.id);
                console.error("TEST 2 updatedAsset keys & values:", updatedAsset);
            } catch (e) {}
            throw err;
        }
    });

    // ────────────────────────────────────────────────────────────────
    // Test 3: Auto-Bind Hook on Monitor Creation (Hostname match)
    // ────────────────────────────────────────────────────────────────
    test("Auto-Bind hook pairs new monitor with in-stock asset by Hostname match when MAC is missing", async () => {
        // 1. Create in-stock asset with Hostname in custom_json
        const hostname = "test-host-auto-bind";
        const asset = await InventoryAssetService.createAsset({
            asset_code: "AST-04",
            lifecycle_state: "staging",
            custom_json: { hostname }
        }, String(userId));

        // 2. Add monitor via socket
        const monitorPayload = {
            name: "Auto-Bind Host Monitor",
            type: "ping",
            hostname: hostname, // matches custom_json.hostname
            interval: 60,
            active: true,
            accepted_statuscodes: ["200-299"],
            notificationIDList: [],
            conditions: []
        };

        const response = await new Promise((resolve) => {
            clientSocket.emit("add", monitorPayload, (res) => {
                resolve(res);
            });
        });

        assert.ok(response.ok, `Add monitor failed: ${JSON.stringify(response)}`);
        const newMonitorId = response.monitorID;

        try {
            // 3. Verify asset state and binding
            const updatedAsset = await InventoryAssetService.getAsset(asset.id);
            assert.strictEqual(updatedAsset.currentMonitorId, newMonitorId, "Asset should be bound to hostname-matched monitor");
            assert.strictEqual(updatedAsset.lifecycleState, "deployed", "Asset state should transition to deployed");
        } catch (err) {
            console.error("TEST 3 ASSERTION ERROR:", err);
            try {
                const updatedAsset = await InventoryAssetService.getAsset(asset.id);
                console.error("TEST 3 updatedAsset keys & values:", updatedAsset);
            } catch (e) {}
            throw err;
        }
    });

    // ────────────────────────────────────────────────────────────────
    // Test 4: Real-time synchronization of monitor list on asset mutation
    // ────────────────────────────────────────────────────────────────
    test("Asset mutation (bind, unbind, lifecycle change) emits realtime socket events to sync client list", async () => {
        // Setup a monitor and an asset
        const m = R.dispense("monitor");
        m.name = "Sync Monitor";
        m.type = "ping";
        m.active = 1;
        m.user_id = userId;
        await R.store(m);

        const asset = await InventoryAssetService.createAsset({
            asset_code: "AST-05",
            mac_address: "F0:E1:D2:C3:B4:A5",
            lifecycle_state: "staging"
        }, String(userId));

        const updates = [];
        const deletions = [];

        clientSocket.on("updateMonitorIntoList", (data) => {
            updates.push(data);
        });
        clientSocket.on("deleteMonitorFromList", (data) => {
            deletions.push(data);
        });

        try {
            // 1. Emit bind event
            const bindResponse = await new Promise((resolve) => {
                clientSocket.emit("bindInventoryAsset", { id: asset.id, monitor_id: m.id }, (res) => {
                    resolve(res);
                });
            });
            assert.ok(bindResponse.ok, `Bind asset failed: ${JSON.stringify(bindResponse)}`);

            // Wait a short time for Socket event to propagate
            await new Promise((resolve) => setTimeout(resolve, 100));
            assert.ok(updates.length > 0, "Should receive updateMonitorIntoList on bind");
            assert.ok(updates[updates.length - 1][m.id], "Sync Monitor should be in the updated list");

            // Reset arrays
            updates.length = 0;
            deletions.length = 0;

            // 2. Change lifecycle state to maintenance (non-deployed)
            const lifecycleResponse = await new Promise((resolve) => {
                clientSocket.emit("changeInventoryLifecycle", { id: asset.id, lifecycle_state: "maintenance" }, (res) => {
                    resolve(res);
                });
            });
            assert.ok(lifecycleResponse.ok, `Change lifecycle failed: ${JSON.stringify(lifecycleResponse)}`);

            await new Promise((resolve) => setTimeout(resolve, 100));
            assert.ok(deletions.length > 0, "Should receive deleteMonitorFromList when asset becomes non-deployed");
            assert.strictEqual(deletions[0], m.id, "Monitor ID should match");

            // Reset arrays
            updates.length = 0;
            deletions.length = 0;

            // 3. Unbind the asset (becomes unbound monitor, which should be visible again)
            const unbindResponse = await new Promise((resolve) => {
                clientSocket.emit("unbindInventoryAsset", { id: asset.id }, (res) => {
                    resolve(res);
                });
            });
            assert.ok(unbindResponse.ok, `Unbind asset failed: ${JSON.stringify(unbindResponse)}`);

            await new Promise((resolve) => setTimeout(resolve, 100));
            assert.ok(updates.length > 0, "Should receive updateMonitorIntoList when asset is unbound");
            assert.ok(updates[updates.length - 1][m.id], "Sync Monitor should be visible again");
        } catch (err) {
            console.error("TEST 4 ASSERTION ERROR:", err);
            throw err;
        }
    });

    // ────────────────────────────────────────────────────────────────
    // Test 5: Orchestrator 事务与 Outbox 原子性及强一致性验证
    // ────────────────────────────────────────────────────────────────
    test("LifecycleOrchestrator transaction hardening - rollback, duplicate prevention, and clean buffer", async () => {
        const LifecycleOrchestrator = require("../../server/core/LifecycleOrchestrator");
        const OutboxPublisher = require("../../server/core/OutboxPublisher");

        // 准备一个 Monitor 和一个 Asset
        const m = R.dispense("monitor");
        m.name = "TX Test Monitor";
        m.type = "ping";
        m.active = 1;
        m.user_id = userId;
        await R.store(m);

        const asset = await InventoryAssetService.createAsset({
            asset_code: "AST-TX-01",
            mac_address: "AA:BB:CC:11:22:33",
            lifecycle_state: "staging"
        }, String(userId));

        // 1. 验证正常 bind：提交成功，且 Outbox 事件成功入队并 flush，DB 有且仅有一次变更
        const traceIdNormal = `tx-normal-${Date.now()}`;
        const resultNormal = await LifecycleOrchestrator.bindAssetToMonitorOrchestrated(
            asset.id, m.id, userId, { traceId: traceIdNormal }
        );
        assert.ok(resultNormal.ok);

        // 验证内存 buffer 已清空 (已 flush)
        const statusNormal = OutboxPublisher.status();
        assert.ok(!statusNormal.pendingTraceIds.includes(traceIdNormal), "Normal commit should flush the buffer");

        // 验证数据库中确实存入了一条 event_outbox
        const normalOutbox = await R.find("event_outbox", " trace_id = ? ", [traceIdNormal]);
        assert.strictEqual(normalOutbox.length, 1, "There should be exactly 1 outbox event for normal bind");

        // 2. 验证重复 bind 防重及抛错：第二次 bind 应该直接抛出已绑定异常，且不会在 outbox 留下幽灵事件
        const traceIdDup = `tx-dup-${Date.now()}`;
        let dupError = null;
        try {
            await LifecycleOrchestrator.bindAssetToMonitorOrchestrated(
                asset.id, m.id, userId, { traceId: traceIdDup }
            );
        } catch (err) {
            dupError = err;
        }
        assert.ok(dupError, "Duplicate bind should throw error");
        // 验证内存 buffer 中没有 dup 的 traceId
        const statusDup = OutboxPublisher.status();
        assert.ok(!statusDup.pendingTraceIds.includes(traceIdDup), "Duplicate bind should discard/clean traceId buffer on failure");
        // 验证数据库中无此 traceId 的 event_outbox
        const dupOutbox = await R.find("event_outbox", " trace_id = ? ", [traceIdDup]);
        assert.strictEqual(dupOutbox.length, 0, "No duplicate outbox events should be written to DB");

        // 3. 验证异常发生时事务回滚且丢弃事件（无孤儿事件）
        // 我们通过 mock 抛出异常来模拟事务中的失败
        const OutboxRepository = require("../../server/repositories/OutboxRepository");
        const originalEnqueue = OutboxRepository.enqueue;
        let mockCalled = false;
        OutboxRepository.enqueue = async (eventName, payload, traceId, trx = null) => {
            mockCalled = true;
            throw new Error("Simulated Outbox DB Failure");
        };

        // 尝试 unbind
        const traceIdFail = `tx-fail-${Date.now()}`;
        let failError = null;
        try {
            await LifecycleOrchestrator.unbindAssetFromMonitorOrchestrated(
                asset.id, userId, { traceId: traceIdFail }
            );
        } catch (err) {
            failError = err;
        }
        // 还原 mock
        OutboxRepository.enqueue = originalEnqueue;

        assert.ok(mockCalled, "Mock enqueue should have been executed");
        assert.ok(failError, "Unbind should fail due to simulated exception");
        assert.strictEqual(failError.message, "Simulated Outbox DB Failure");

        // 验证数据库中由于 rollback，资产依然是绑定状态
        const assetAfterFail = await R.findOne("inventory_assets", " id = ? ", [asset.id]);
        assert.strictEqual(assetAfterFail.current_monitor_id, m.id, "Asset should remain bound because of rollback");

        // 验证内存 buffer 中 tx-fail 被 discard 清理了
        const statusFail = OutboxPublisher.status();
        assert.ok(!statusFail.pendingTraceIds.includes(traceIdFail), "Failed txn buffer should be discarded immediately");

        // 验证数据库中没有孤儿 event_outbox 数据
        const failOutbox = await R.find("event_outbox", " trace_id = ? ", [traceIdFail]);
        assert.strictEqual(failOutbox.length, 0, "Failed transaction must not leave orphaned outbox rows in DB");
    });
});
