process.env.UPTIME_KUMA_HIDE_LOG = ["info_db", "info_server"].join(",");

const { describe, test, before, after } = require("node:test");
const assert = require("node:assert");
const TestDB = require("../mock-testdb");
const { R } = require("redbean-node");
const EventBus = require("../../server/core/EventBus");
const OutboxPublisher = require("../../server/core/OutboxPublisher");
const OutboxWorker = require("../../server/core/OutboxWorker");
const RealtimeDedupGuard = require("../../src/realtime-state/RealtimeDedupGuard");
const RegisterEvents = require("../../server/core/register-domain-events");
const TopologyService = require("../../server/services/TopologyService");

const testDb = new TestDB();

describe("Phase 3.5 Hardening Tasks Validation", () => {

    before(async () => {
        // This initializes database and runs migrations (including our new create-event-outbox)
        await testDb.create();
    });

    after(async () => {
        await testDb.destroy();
        process.exit(0);
    });

    // ────────────────────────────────────────────────────────────────
    // TASK 12: RealtimeDedupGuard
    // ────────────────────────────────────────────────────────────────
    test("RealtimeDedupGuard - assertAccept rules", () => {
        const domain = "test-domain";
        RealtimeDedupGuard.reset(domain);

        // 1. Initial accepted seq
        assert.ok(RealtimeDedupGuard.assertAccept(domain, 1));
        assert.ok(RealtimeDedupGuard.assertAccept(domain, 2));

        // 2. Duplicate seq (same as last) -> throws Duplicate sequence error
        assert.throws(() => {
            RealtimeDedupGuard.assertAccept(domain, 2);
        }, /Duplicate sequence/);

        // 3. Replay seq (less than last) -> throws Replay sequence error
        assert.throws(() => {
            RealtimeDedupGuard.assertAccept(domain, 1);
        }, /Replay sequence/);

        // 4. Out-of-order gap (greater than last + 1) -> throws Out of order sequence gap error
        assert.throws(() => {
            RealtimeDedupGuard.assertAccept(domain, 4);
        }, /Out of order sequence gap/);

        // 5. Normal advancement
        assert.ok(RealtimeDedupGuard.assertAccept(domain, 3));
    });

    // ────────────────────────────────────────────────────────────────
    // TASK 13: register-domain-events Unique Registration
    // ────────────────────────────────────────────────────────────────
    test("register-domain-events - unique listener check", () => {
        // Register events first
        RegisterEvents.register({ io: null, server: null });

        // Check that registering again is protected and does not duplicate listeners
        const countBefore = EventBus.listenerCount("monitor.monitor.deleted");
        RegisterEvents.registerDomainEvents({ io: null, server: null });
        const countAfter = EventBus.listenerCount("monitor.monitor.deleted");

        // The count must remain the same (uniqueness check)
        assert.strictEqual(countBefore, countAfter);

        // Unregister
        RegisterEvents.unregister();
        assert.strictEqual(EventBus.listenerCount("monitor.monitor.deleted"), 0);
    });

    // ────────────────────────────────────────────────────────────────
    // TASK 11 & 14: Outbox Worker & Topology Events
    // ────────────────────────────────────────────────────────────────
    test("Outbox & Topology Event Integration", async () => {
        // Clear listeners
        RegisterEvents.unregister();

        // Listen to "topology.edge.removed" for testing
        let receivedPayload = null;
        let receivedTraceId = null;
        EventBus.on("topology.edge.removed", (payload) => {
            receivedPayload = payload;
            receivedTraceId = payload._traceId;
        });

        // 1. Enqueue transactional event
        const testTraceId = `test-trace-${Date.now()}`;
        
        // Create user first to satisfy foreign key constraint on monitor
        const user = R.dispense("user");
        user.username = "testadmin";
        user.password = "password";
        user.active = 1;
        await R.store(user);

        // Create monitor
        const monitor = R.dispense("monitor");
        monitor.name = "Test Monitor";
        monitor.active = 1;
        monitor.user_id = user.id;
        monitor.type = "ping";
        monitor.interval = 60;
        await R.store(monitor);

        // Create asset
        const mockAsset = R.dispense("monitor_assets");
        mockAsset.monitor_id = monitor.id;
        mockAsset.cables = JSON.stringify({
            upstream_data_id: 100,
            upstream_power_id: 101,
            path: []
        });
        await R.store(mockAsset);

        // Trigger severSelfUpstream
        await TopologyService.severSelfUpstream(monitor.id, { traceId: testTraceId });

        // The event must be written to event_outbox table, not sent to EventBus yet
        assert.strictEqual(receivedPayload, null);

        // Verify it exists in the database
        const outboxRecords = await R.find("event_outbox", " trace_id = ? ", [testTraceId]);
        assert.strictEqual(outboxRecords.length, 2); // one for upstream_data_id and one for upstream_power_id

        // Flush the outbox
        OutboxPublisher.flush(testTraceId);

        // Since worker runs asynchronously and processes the queue, let's wait a brief moment
        await new Promise(resolve => setTimeout(resolve, 300));

        // The event must now be received by the subscriber
        assert.ok(receivedPayload !== null);
        assert.strictEqual(receivedPayload.affectedDownstreams[0], monitor.id);
        assert.ok(receivedPayload.seq > 0);
        assert.strictEqual(receivedTraceId, testTraceId);

        // Verify that processed field is set to 1 in the database
        const updatedRecords = await R.find("event_outbox", " trace_id = ? ", [testTraceId]);
        assert.strictEqual(updatedRecords[0].processed, 1);
        assert.strictEqual(updatedRecords[1].processed, 1);

        // Clean up event listener
        EventBus.removeAllListeners("topology.edge.removed");
    });
});
