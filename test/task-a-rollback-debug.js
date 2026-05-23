const TestDB = require("../mock-testdb");
const { R } = require("redbean-node");
const assert = require("node:assert");
const TopologyService = require("../../server/services/TopologyService");
const LifecycleOrchestrator = require("../../server/core/LifecycleOrchestrator");
const StatusPageService = require("../../server/services/StatusPageService");

const testDb = new TestDB();
const { sync: rimrafSync } = require("rimraf");

async function run() {
    rimrafSync("./data/test");
    await testDb.create();
    try {
        console.log("DB created.");
        const user = R.dispense("user");
        user.username = "acceptance-admin";
        user.password = "password";
        user.active = 1;
        await R.store(user);
        const userId = user.id;

        const rollbackTraceId = `rollback-trace-${Date.now()}`;

        // Helper to construct a A -> B -> C -> D tree
        async function buildTree() {
            // Monitor A
            const monitorA = R.dispense("monitor");
            monitorA.name = "Group A";
            monitorA.type = "group";
            monitorA.active = 1;
            monitorA.user_id = userId;
            await R.store(monitorA);
            await StatusPageService.ensureGroupStatusPageAndTag(monitorA);

            // Monitor B
            const monitorB = R.dispense("monitor");
            monitorB.name = "Group B";
            monitorB.type = "group";
            monitorB.parent = monitorA.id;
            monitorB.active = 1;
            monitorB.user_id = userId;
            await R.store(monitorB);
            await StatusPageService.ensureGroupStatusPageAndTag(monitorB);

            // Monitor C
            const monitorC = R.dispense("monitor");
            monitorC.name = "Group C";
            monitorC.type = "group";
            monitorC.parent = monitorB.id;
            monitorC.active = 1;
            monitorC.user_id = userId;
            await R.store(monitorC);
            await StatusPageService.ensureGroupStatusPageAndTag(monitorC);

            // Monitor D
            const monitorD = R.dispense("monitor");
            monitorD.name = "Monitor D";
            monitorD.type = "ping";
            monitorD.parent = monitorC.id;
            monitorD.active = 1;
            monitorD.user_id = userId;
            await R.store(monitorD);

            // Set up monitor_assets for each
            const assetIds = [monitorA.id, monitorB.id, monitorC.id, monitorD.id];
            for (let id of assetIds) {
                const asset = R.dispense("monitor_assets");
                asset.monitor_id = id;
                asset.cables = JSON.stringify({
                    upstream_data_id: id === monitorD.id ? monitorC.id : (id === monitorC.id ? monitorB.id : (id === monitorB.id ? monitorA.id : null)),
                    upstream_power_id: id === monitorD.id ? monitorC.id : (id === monitorC.id ? monitorB.id : (id === monitorB.id ? monitorA.id : null)),
                    path: []
                });
                await R.store(asset);
            }

            // Create cables edges in database
            await TopologyService.setCables(monitorD.id, monitorC.id, monitorC.id, [], { traceId: rollbackTraceId });
            await TopologyService.setCables(monitorC.id, monitorB.id, monitorB.id, [], { traceId: rollbackTraceId });
            await TopologyService.setCables(monitorB.id, monitorA.id, monitorA.id, [], { traceId: rollbackTraceId });

            return { monitorA, monitorB, monitorC, monitorD };
        }

        const tree2 = await buildTree();

        // Stub StatusPageService.deleteGroupStatusPageAndTag to throw when Group C is deleted
        const originalDelete = StatusPageService.deleteGroupStatusPageAndTag;
        StatusPageService.deleteGroupStatusPageAndTag = async function(groupName) {
            if (groupName === "Group C") {
                console.log("[TASK A] Mocking deletion failure for Group C!");
                throw new Error("Simulated database failure on Group C deletion");
            }
            return originalDelete.call(this, groupName);
        };

        try {
            console.log("Calling deleteMonitorOrchestrated...");
            await LifecycleOrchestrator.deleteMonitorOrchestrated(tree2.monitorA.id, userId, {
                deleteChildren: true,
                traceId: rollbackTraceId
            });
            console.log("Oh, it succeeded? That should not happen!");
        } catch (e) {
            console.log("Caught expected error:", e.message);
        }

        // Restore stub
        StatusPageService.deleteGroupStatusPageAndTag = originalDelete;

        // Verify the entire tree remains intact
        const monitorsRolledBack = await R.find("monitor", " id IN (?, ?, ?, ?) ", [
            tree2.monitorA.id, tree2.monitorB.id, tree2.monitorC.id, tree2.monitorD.id
        ]);
        console.log("monitorsRolledBack count (expected 4):", monitorsRolledBack.length);

        // Verify outbox records for this transaction are rolled back
        const outboxRecords = await R.find("event_outbox", " trace_id = ? ", [rollbackTraceId]);
        console.log("outboxRecords count (expected 0):", outboxRecords.length);

    } catch (e) {
        console.error("Test execution failed:", e);
    } finally {
        const { UptimeKumaServer } = require("../../server/uptime-kuma-server");
        const serverInstance = UptimeKumaServer.getInstance();
        if (serverInstance.io) serverInstance.io.close();
        if (serverInstance.httpServer) serverInstance.httpServer.close();
        await testDb.destroy();
        console.log("DB destroyed.");
    }
}

run();
