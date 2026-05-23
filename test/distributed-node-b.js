/**
 * test-distributed-node-b.js
 * ============================================================
 * X-NET EMS — 分布式测试 Node B 进程 wrapper
 */

const Database = require("../server/database");
const { UptimeKumaServer } = require("../server/uptime-kuma-server");
const RegisterEvents = require("../server/core/register-domain-events");
const OutboxWorker = require("../server/core/OutboxWorker");
const RedisManager = require("../server/core/RedisManager");
const EventBus = require("../server/core/EventBus");
const { R } = require("redbean-node");

(async () => {
    try {
        console.log("[Node B] Starting boot...");

        // Enforce strict test configurations
        process.env.PORT = "3022";
        process.env.HOSTNAME = "127.0.0.1";
        process.env.REDIS_URL = "redis://127.0.0.1:6398";
        process.env.UPTIME_KUMA_WS_ORIGIN_CHECK = "bypass";

        // Setup shared app data dir
        Database.initDataDir({ "data-dir": "./data/test-distributed-node-b-dir" });
        Database.dbConfig = { type: "sqlite" };

        // Connect to the shared database
        await Database.connect(true, true, true);

        const serverInstance = UptimeKumaServer.getInstance();
        serverInstance.jwtSecret = "test-jwt-secret-key-1234567890";
        serverInstance.app.use(require("express").json());
        serverInstance.app.use(require("express").urlencoded({ extended: true }));
        serverInstance.app.use(require("../server/routers/api-realtime-router"));
        await serverInstance.start();

        // Listen HTTP/WS
        await new Promise((resolve) => {
            serverInstance.httpServer.listen(3022, "127.0.0.1", () => {
                resolve();
            });
        });

        // Initialize Redis and transport
        const redisConnected = await RedisManager.init();
        console.log("[Node B] Redis active state:", RedisManager.isRedisActive());
        EventBus.initRedisTransport();

        // Wire Socket.io Redis adapter dynamically if active
        if (RedisManager.isRedisActive()) {
            const { createAdapter } = require("@socket.io/redis-adapter");
            serverInstance.io.adapter(createAdapter(RedisManager.getPubClient(), RedisManager.getSubClient()));
            console.log("[Node B] Socket.io Redis adapter hooked dynamically.");
        }

        // Auto-join incoming sockets to user 1 room for testing
        serverInstance.io.on("connection", (socket) => {
            socket.userID = 1;
            socket.join("1");
        });

        // Initialize outbox worker and registry
        // Note: OutboxWorker is not started on Node B in this test to prevent SQLite database locks. Node A acts as the publisher.
        RegisterEvents.register({ io: serverInstance.io, server: serverInstance });

        console.log("[Node B] Boot completed successfully. Server listening on port 3022");

        if (process.send) {
            process.send("ready");
        }
    } catch (err) {
        console.error("[Node B] Boot failed with error:", err);
        process.exit(1);
    }
})();
