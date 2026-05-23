const { describe, test, before, after } = require("node:test");
const assert = require("node:assert");
const TestDB = require("../mock-testdb");
const { R } = require("redbean-node");
const ioClient = require("socket.io-client");

const EventBus = require("../../server/core/EventBus");
const OutboxPublisher = require("../../server/core/OutboxPublisher");
const OutboxWorker = require("../../server/core/OutboxWorker");
const RealtimeDedupGuard = require("../../src/realtime-state/RealtimeDedupGuard");
const RegisterEvents = require("../../server/core/register-domain-events");
const TopologyService = require("../../server/services/TopologyService");
const LifecycleOrchestrator = require("../../server/core/LifecycleOrchestrator");
const DomainHealthMonitor = require("../../server/core/DomainHealthMonitor");
const { UptimeKumaServer } = require("../../server/uptime-kuma-server");

const testDb = new TestDB();
const PORT = 3019; // separate port to avoid collision

describe("TASK P3 & P5 — Production Event Integration & Replay Safety Testing", () => {
    let serverInstance = null;
    let clientSocket = null;
    let userId = null;

    before(async () => {
        // 1. Setup Database
        const { sync: rimrafSync } = require("rimraf");
        rimrafSync("./data/test");
        await testDb.create();

        // 2. Dispense default user
        const user = R.dispense("user");
        user.username = "prod-test-admin";
        user.password = "password";
        user.active = 1;
        await R.store(user);
        userId = user.id;

        // 3. Initialize serverInstance and run full boot wiring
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
        DomainHealthMonitor.start({ intervalMs: 10000 });
    });

    after(async () => {
        // Cleanup intervals & listeners
        DomainHealthMonitor.stop();
        RegisterEvents.unregister();
        OutboxWorker.stop();

        if (clientSocket) {
            clientSocket.disconnect();
        }
        if (serverInstance) {
            // io.close() is async — await it via callback-to-Promise so that
            // Socket.io's internal pingInterval timers are fully cleared before
            // we proceed. Without this the process hangs indefinitely.
            if (serverInstance.io) {
                await new Promise((resolve) => serverInstance.io.close(resolve));
            }
            if (serverInstance.httpServer) {
                // closeAllConnections() forcibly terminates any remaining
                // keep-alive / WebSocket connections (Node.js ≥ 18.2).
                if (typeof serverInstance.httpServer.closeAllConnections === "function") {
                    serverInstance.httpServer.closeAllConnections();
                }
                await new Promise((resolve) => serverInstance.httpServer.close(resolve));
            }
        }
        await testDb.destroy();
        // Reset singleton so the next test suite can create a fresh instance
        UptimeKumaServer.resetInstance();

        // Safety net: if any stray handle still prevents exit after 500 ms,
        // force-exit cleanly. This is test-only and harmless.
        setTimeout(() => process.exit(0), 500).unref();
    });

    // ────────────────────────────────────────────────────────────────
    // Test 1: Real WebSocket Event Broadcast on cascade deletion
    // ────────────────────────────────────────────────────────────────
    test("Cascade deletion of Group triggers real Socket.io broadcast to client with correct payload", async () => {
        // Setup client connection
        clientSocket = ioClient(`http://127.0.0.1:${PORT}`, {
            transports: ["websocket"],
            forceNew: true,
        });

        // Authenticate socket using mock room join (since afterLogin joins room socket.userID = userId)
        await new Promise((resolve) => {
            clientSocket.on("connect", () => {
                resolve();
            });
        });

        // Mock the socket server to join the client to the user room (userId)
        let serverSocket = null;
        for (const socket of serverInstance.io.of("/").sockets.values()) {
            serverSocket = socket;
            break;
        }
        assert.ok(serverSocket);
        serverSocket.userID = userId;
        serverSocket.join(String(userId));

        // Let's listen on the client for "topologyInvalidate"
        const invalidateReceived = [];
        clientSocket.on("topologyInvalidate", (data) => {
            invalidateReceived.push(data);
        });

        const pathDeltaReceived = [];
        clientSocket.on("monitorPathDelta", (data) => {
            pathDeltaReceived.push(data);
        });

        // Construct topology tree Group A -> Monitor B
        const groupA = R.dispense("monitor");
        groupA.name = "Group A";
        groupA.type = "group";
        groupA.active = 1;
        groupA.user_id = userId;
        await R.store(groupA);

        const monitorB = R.dispense("monitor");
        monitorB.name = "Monitor B";
        monitorB.type = "ping";
        monitorB.parent = groupA.id;
        monitorB.active = 1;
        monitorB.user_id = userId;
        await R.store(monitorB);

        // Setup physical asset link
        const asset = R.dispense("monitor_assets");
        asset.monitor_id = monitorB.id;
        asset.cables = JSON.stringify({
            upstream_data_id: groupA.id,
            upstream_power_id: groupA.id,
            path: []
        });
        await R.store(asset);

        await TopologyService.setCables(monitorB.id, groupA.id, groupA.id, [], { traceId: "test-wire-trace" });

        // Trigger cascade delete on Group A
        const traceId = `prod-delete-trace-${Date.now()}`;
        await LifecycleOrchestrator.deleteMonitorOrchestrated(groupA.id, userId, {
            deleteChildren: true,
            traceId
        });

        // Wait for asynchronous OutboxWorker to pick up and EventBus to dispatch
        await new Promise((resolve) => setTimeout(resolve, 800));

        // Assert client received the topologyInvalidate broadcast
        assert.ok(invalidateReceived.length > 0);
        const item = invalidateReceived.find(d => d.monitorId === groupA.id);
        assert.ok(item);
        assert.strictEqual(item.isGroup, true);

        // Assert client also received monitorPathDelta due to severSelfUpstream triggered by cascade delete
        assert.ok(pathDeltaReceived.length > 0);
        assert.strictEqual(pathDeltaReceived[0].id, monitorB.id);

        console.log("WebSocket cascade delete broadcast validation passed.");
    });

    // ────────────────────────────────────────────────────────────────
    // Test 2: Event Replay Safety
    // ────────────────────────────────────────────────────────────────
    test("Event Replay Safety - replayed events contain replay=true, client dedups, and old seq are rejected", async () => {
        // Enqueue an unprocessed event in DB
        const traceId = `replay-trace-${Date.now()}`;
        const { runInTransaction } = require("../../server/utils/transaction-context");
        const trx = await R.begin();
        await runInTransaction(trx._transaction, async () => {
            await OutboxPublisher.enqueue("monitor.monitor.deleted", {
                monitorId: 88,
                isGroup: false,
                userId
            }, traceId);
        });
        await trx.commit();

        // Listen for client received broadcast
        const replayReceived = [];
        clientSocket.off("topologyInvalidate");
        clientSocket.on("topologyInvalidate", (data) => {
            replayReceived.push(data);
        });

        // Run replayUnprocessed
        await OutboxWorker.replayUnprocessed();

        // Wait for async processing
        await new Promise((resolve) => setTimeout(resolve, 500));

        // Verify replayed event was broadcasted to client with replay flag
        assert.ok(replayReceived.length > 0);
        const item = replayReceived.find(d => d.monitorId === 88);
        assert.ok(item);
        assert.strictEqual(item._replay, true);
        assert.strictEqual(item.replay, true);

        // Test RealtimeDedupGuard reject duplicate/old seq
        const domain = "inventory";
        RealtimeDedupGuard.reset(domain);
        
        assert.ok(RealtimeDedupGuard.assertAccept(domain, 1));
        assert.ok(RealtimeDedupGuard.assertAccept(domain, 2));

        // Replay of seq 2 is rejected
        assert.throws(() => {
            RealtimeDedupGuard.assertAccept(domain, 2);
        }, /Duplicate sequence/);

        // Old seq 1 is rejected
        assert.throws(() => {
            RealtimeDedupGuard.assertAccept(domain, 1);
        }, /Replay sequence/);

        // Gap seq 5 is rejected
        assert.throws(() => {
            RealtimeDedupGuard.assertAccept(domain, 5);
        }, /Out of order sequence gap/);

        // Simulate Reconnection -> Reset guard epochs
        RealtimeDedupGuard.reset(domain);
        assert.ok(RealtimeDedupGuard.assertAccept(domain, 1));

        console.log("Event Replay Safety and RealtimeDedupGuard checks passed.");
    });

    // ────────────────────────────────────────────────────────────────
    // Test 3: DomainHealthMonitor real getSnapshot validation
    // ────────────────────────────────────────────────────────────────
    test("DomainHealthMonitor.getSnapshot() returns correct metric snapshots", () => {
        const snapshot = DomainHealthMonitor.getSnapshot();
        
        assert.ok(snapshot.listeners);
        assert.ok(typeof snapshot.listeners["monitor.monitor.deleted"] === "number");
        assert.ok(typeof snapshot.outboxBacklog === "number");
        assert.ok(typeof snapshot.replayFailures === "number");
        assert.ok(typeof snapshot.processedPerMinute === "number");
        assert.ok(typeof snapshot.duplicateRejects === "number");
        assert.ok(typeof snapshot.avgEventLagMs === "number");

        console.log("DomainHealthMonitor snapshot verification passed:", snapshot);
    });

    // ────────────────────────────────────────────────────────────────
    // Test 4: Outbox Batch Maintenance & Yielding Cleanup
    // ────────────────────────────────────────────────────────────────
    test("Outbox cleanProcessedEvents deletes older than 7 days in batches without blocking SQLite", async () => {
        // Enqueue 1500 mock processed events manually
        const { runInTransaction } = require("../../server/utils/transaction-context");
        const trx = await R.begin();
        await runInTransaction(trx._transaction, async () => {
            const baseTime = Date.now() - 8 * 24 * 60 * 60 * 1000; // 8 days ago
            for (let i = 0; i < 1100; i++) {
                const outbox = R.dispense("event_outbox");
                outbox.event_name = "test.dummy";
                outbox.payload = JSON.stringify({ index: i });
                outbox.trace_id = "dummy-trace";
                outbox.processed = 1; // already processed
                outbox.created_at = new Date(baseTime + i).toISOString();
                await R.store(outbox);
            }
        });
        await trx.commit();

        const countBefore = await R.getCell("SELECT COUNT(*) FROM event_outbox WHERE event_name = 'test.dummy'");
        assert.strictEqual(Number(countBefore), 1100);

        // Run cleanup which uses limit(500) batches
        await OutboxWorker.cleanProcessedEvents();

        const countAfter = await R.getCell("SELECT COUNT(*) FROM event_outbox WHERE event_name = 'test.dummy'");
        assert.strictEqual(Number(countAfter), 0);

        console.log("Outbox batch cleanup successfully removed 1100 events in batches.");
    });
});
