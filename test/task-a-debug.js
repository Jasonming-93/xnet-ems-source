const TestDB = require("../mock-testdb");
const { R } = require("redbean-node");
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

        const traceId = `trace-task-a-${Date.now()}`;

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
            await TopologyService.setCables(monitorD.id, monitorC.id, monitorC.id, [], { traceId });
            await TopologyService.setCables(monitorC.id, monitorB.id, monitorB.id, [], { traceId });
            await TopologyService.setCables(monitorB.id, monitorA.id, monitorA.id, [], { traceId });

            return { monitorA, monitorB, monitorC, monitorD };
        }

        const tree1 = await buildTree();

        const spBefore = await R.find("status_page");
        console.log("spBefore count:", spBefore.length);

        const tagsBefore = await R.find("tag");
        console.log("tagsBefore count:", tagsBefore.length);

        console.log("Performing delete A...");
        const result = await LifecycleOrchestrator.deleteMonitorOrchestrated(tree1.monitorA.id, userId, {
            deleteChildren: true,
            traceId: `delete-a-${Date.now()}`
        });

        console.log("Result:", result);

        const monitorsAfter = await R.find("monitor", " id IN (?, ?, ?, ?) ", [
            tree1.monitorA.id, tree1.monitorB.id, tree1.monitorC.id, tree1.monitorD.id
        ]);
        console.log("monitorsAfter count:", monitorsAfter.length);

        const assetsAfter = await R.find("monitor_assets", " monitor_id IN (?, ?, ?, ?) ", [
            tree1.monitorA.id, tree1.monitorB.id, tree1.monitorC.id, tree1.monitorD.id
        ]);
        console.log("assetsAfter count:", assetsAfter.length);

        const edgesAfter = await R.find("monitor_topology_edges", " src_monitor_id IN (?, ?, ?, ?) OR dst_monitor_id IN (?, ?, ?, ?) ", [
            tree1.monitorA.id, tree1.monitorB.id, tree1.monitorC.id, tree1.monitorD.id,
            tree1.monitorA.id, tree1.monitorB.id, tree1.monitorC.id, tree1.monitorD.id
        ]);
        console.log("edgesAfter count:", edgesAfter.length);

        const spAfter = await R.find("status_page");
        console.log("spAfter count:", spAfter.length);

        const tagsAfter = await R.find("tag");
        console.log("tagsAfter count:", tagsAfter.length);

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
