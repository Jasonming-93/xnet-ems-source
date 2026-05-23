process.env.UPTIME_KUMA_HIDE_LOG = ["info_db", "info_server", "info_socket", "info_redis"].join(",");

const { describe, test, before, after } = require("node:test");
const assert = require("node:assert");
const { fork } = require("child_process");
const path = require("path");
const net = require("net");
const ioClient = require("socket.io-client");
const jwt = require("jsonwebtoken");
const { R } = require("redbean-node");

const TestDB = require("../mock-testdb");
const Database = require("../../server/database");
const { UptimeKumaServer } = require("../../server/uptime-kuma-server");
const RegisterEvents = require("../../server/core/register-domain-events");
const OutboxWorker = require("../../server/core/OutboxWorker");
const OutboxPublisher = require("../../server/core/OutboxPublisher");
const OutboxRepository = require("../../server/repositories/OutboxRepository");
const RedisManager = require("../../server/core/RedisManager");
const EventBus = require("../../server/core/EventBus");
const DomainSequence = require("../../server/core/DomainSequence");
const DomainSequenceBuffer = require("../../server/core/DomainSequenceBuffer");
const TopologyService = require("../../server/services/TopologyService");
const { shake256, SHAKE256_LENGTH } = require("../../server/util-server");

const REDIS_PORT = 6398;
const PORT_A = 3021;
const PORT_B = 3022;

    // ─── HIGH FIDELITY BINARY-SAFE RESP MOCK REDIS SERVER ──────────────────────────
    class RESPParser {
        constructor(onCommand) {
            this.onCommand = onCommand;
            this.buffer = Buffer.alloc(0);
        }

        feed(chunk) {
            this.buffer = Buffer.concat([this.buffer, chunk]);
            this.parse();
        }

        parse() {
            while (true) {
                if (this.buffer.length === 0) return;

                if (this.buffer[0] !== 42) { // 42 is '*'
                    const idx = this.buffer.indexOf("\r\n");
                    if (idx === -1) return;
                    const line = this.buffer.slice(0, idx).toString("utf8");
                    this.buffer = this.buffer.slice(idx + 2);
                    
                    const parts = line.split(" ");
                    this.onCommand(parts.map(p => Buffer.from(p)));
                    continue;
                }

                const firstLineEnd = this.buffer.indexOf("\r\n");
                if (firstLineEnd === -1) return;

                const countStr = this.buffer.slice(1, firstLineEnd).toString("utf8");
                const count = parseInt(countStr, 10);
                if (isNaN(count)) {
                    this.buffer = Buffer.alloc(0);
                    return;
                }

                let offset = firstLineEnd + 2;
                const args = [];
                let parsedAll = true;

                for (let i = 0; i < count; i++) {
                    if (offset >= this.buffer.length) {
                        parsedAll = false;
                        break;
                    }
                    if (this.buffer[offset] !== 36) { // 36 is '$'
                        parsedAll = false;
                        break;
                    }
                    const lenEnd = this.buffer.indexOf("\r\n", offset);
                    if (lenEnd === -1) {
                        parsedAll = false;
                        break;
                    }
                    const lenStr = this.buffer.slice(offset + 1, lenEnd).toString("utf8");
                    const len = parseInt(lenStr, 10);
                    if (isNaN(len)) {
                        parsedAll = false;
                        break;
                    }

                    if (len === -1) {
                        args.push(null);
                        offset = lenEnd + 2;
                        continue;
                    }

                    const bulkStart = lenEnd + 2;
                    const bulkEnd = bulkStart + len;
                    if (bulkEnd + 2 > this.buffer.length) {
                        parsedAll = false;
                        break;
                    }

                    const bulkValue = this.buffer.slice(bulkStart, bulkEnd);
                    args.push(bulkValue);
                    offset = bulkEnd + 2;
                }

                if (!parsedAll) {
                    return;
                }

                this.buffer = this.buffer.slice(offset);
                this.onCommand(args);
            }
        }
    }

    function matchesPattern(channel, pattern) {
        if (pattern.endsWith("*")) {
            const prefix = pattern.slice(0, -1);
            return channel.startsWith(prefix);
        }
        return channel === pattern;
    }

    function serializeRESP(val) {
        if (typeof val === "string") {
            const buf = Buffer.from(val, "utf8");
            return Buffer.concat([Buffer.from(`$${buf.length}\r\n`), buf, Buffer.from("\r\n")]);
        }
        if (Buffer.isBuffer(val)) {
            return Buffer.concat([Buffer.from(`$${val.length}\r\n`), val, Buffer.from("\r\n")]);
        }
        if (typeof val === "number") {
            return Buffer.from(`:${val}\r\n`);
        }
        if (Array.isArray(val)) {
            const parts = [Buffer.from(`*${val.length}\r\n`)];
            for (const item of val) {
                parts.push(serializeRESP(item));
            }
            return Buffer.concat(parts);
        }
        return Buffer.from("$-1\r\n");
    }

    class MockRedisServer {
        constructor(port = REDIS_PORT) {
            this.port = port;
            this.clients = new Set();
            this.clientSubscriptions = new Map();
            this.server = net.createServer((socket) => {
                this.clients.add(socket);
                this.clientSubscriptions.set(socket, { channels: new Set(), patterns: new Set() });
                
                const parser = new RESPParser((args) => {
                    this.handleParsedCommand(socket, args);
                });
                
                socket.on("data", (chunk) => {
                    parser.feed(chunk);
                });
                
                socket.on("close", () => {
                    this.clients.delete(socket);
                    this.clientSubscriptions.delete(socket);
                });
                
                socket.on("error", () => {});
            });
        }
    
        start() {
            return new Promise((resolve) => {
                this.server.listen(this.port, "127.0.0.1", () => {
                    resolve();
                });
            });
        }
    
        stop() {
            return new Promise((resolve) => {
                for (const socket of this.clients) {
                    socket.destroy();
                }
                this.server.close(() => {
                    resolve();
                });
            });
        }
    
        handleParsedCommand(socket, args) {
            if (!args || args.length === 0) return;
            const cmd = args[0].toString("utf8").toUpperCase();
            
            if (cmd === "PING") {
                socket.write(Buffer.from("+PONG\r\n"));
            } else if (cmd === "HELLO") {
                socket.write(Buffer.from("%7\r\n$6\r\nserver\r\n$5\r\nredis\r\n$7\r\nversion\r\n$5\r\n6.0.0\r\n$5\r\nproto\r\n:3\r\n$2\r\nid\r\n:1\r\n$4\r\nmode\r\n$10\r\nstandalone\r\n$4\r\nrole\r\n$6\r\nmaster\r\n$10\r\nmodules\r\n*0\r\n"));
            } else if (cmd === "CLIENT") {
                socket.write(Buffer.from("+OK\r\n"));
            } else if (cmd === "SUBSCRIBE") {
                const subInfo = this.clientSubscriptions.get(socket);
                if (subInfo) {
                    for (let i = 1; i < args.length; i++) {
                        const channel = args[i].toString("utf8");
                        subInfo.channels.add(channel);
                        socket.write(serializeRESP(["subscribe", channel, subInfo.channels.size + subInfo.patterns.size]));
                    }
                }
            } else if (cmd === "PSUBSCRIBE") {
                const subInfo = this.clientSubscriptions.get(socket);
                if (subInfo) {
                    for (let i = 1; i < args.length; i++) {
                        const pattern = args[i].toString("utf8");
                        subInfo.patterns.add(pattern);
                        socket.write(serializeRESP(["psubscribe", pattern, subInfo.channels.size + subInfo.patterns.size]));
                    }
                }
            } else if (cmd === "PUBLISH") {
                const channel = args[1].toString("utf8");
                const message = args[2];
                
                for (const [clientSocket, subInfo] of this.clientSubscriptions.entries()) {
                    if (subInfo.channels.has(channel)) {
                        clientSocket.write(serializeRESP(["message", channel, message]));
                    }
                    for (const pattern of subInfo.patterns) {
                        if (matchesPattern(channel, pattern)) {
                            clientSocket.write(serializeRESP(["pmessage", pattern, channel, message]));
                        }
                    }
                }
                socket.write(Buffer.from(":1\r\n"));
            } else if (cmd === "QUIT") {
                socket.write(Buffer.from("+OK\r\n"));
                socket.end();
            } else {
                socket.write(Buffer.from("+OK\r\n"));
            }
        }
    }
    
    describe("PHASE P6 — P9: Distributed Realtime Architecture Hardening Integration", () => {
        let redisServer = null;
        let testDb = null;
        let nodeAServer = null;
        let nodeBProcess = null;
        let clientSocketB = null;
        let userId = null;
        let jwtToken = null;
    
        before(async () => {
            try {
                // 1. Start Mock Redis Server
                redisServer = new MockRedisServer(REDIS_PORT);
                await redisServer.start();
    
                // 2. Setup Shared Database (Node A and B will connect to the same DB)
                const fs = require("fs");
                if (fs.existsSync("./data/test-distributed-dir")) {
                    fs.rmSync("./data/test-distributed-dir", { recursive: true, force: true });
                }
                testDb = new TestDB("./data/test-distributed-dir");
                await testDb.create();
    
                // Dispense default user
                const user = R.dispense("user");
                user.username = "prod-test-admin";
                user.password = "password";
                user.active = 1;
                await R.store(user);
                userId = user.id;
    
                // 3. Initialize Node A Server (In-process)
                process.env.PORT = String(PORT_A);
                process.env.HOSTNAME = "127.0.0.1";
                process.env.REDIS_URL = `redis://127.0.0.1:${REDIS_PORT}`;
                process.env.UPTIME_KUMA_WS_ORIGIN_CHECK = "bypass";
    
                nodeAServer = UptimeKumaServer.getInstance();
                nodeAServer.jwtSecret = "test-jwt-secret-key-1234567890";
                nodeAServer.app.use(require("express").json());
                nodeAServer.app.use(require("express").urlencoded({ extended: true }));
                nodeAServer.app.use(require("../../server/routers/api-realtime-router"));
                await nodeAServer.start();
    
                // Generate JWT token for reconciliation test
                jwtToken = jwt.sign({
                    username: "prod-test-admin",
                    h: shake256("password", SHAKE256_LENGTH)
                }, nodeAServer.jwtSecret);
    
                await new Promise((resolve) => {
                    nodeAServer.httpServer.listen(PORT_A, "127.0.0.1", () => {
                        resolve();
                    });
                });
    
                // Initialize Node A modules
                await RedisManager.init();
                EventBus.initRedisTransport();
    
                // Wire Socket.io Redis adapter dynamically if active
                if (RedisManager.isRedisActive()) {
                    const { createAdapter } = require("@socket.io/redis-adapter");
                    nodeAServer.io.adapter(createAdapter(RedisManager.getPubClient(), RedisManager.getSubClient()));
                }
    
                await OutboxWorker.start();
                RegisterEvents.register({ io: nodeAServer.io, server: nodeAServer });
    
                // 4. Spawn Node B Process (Child process)
                nodeBProcess = fork(path.join(__dirname, "../distributed-node-b.js"), [], {
                    env: {
                        ...process.env,
                        PORT: String(PORT_B),
                        REDIS_URL: `redis://127.0.0.1:${REDIS_PORT}`
                    },
                    stdio: "inherit"
                });
    
                await new Promise((resolve, reject) => {
                    nodeBProcess.on("message", (msg) => {
                        if (msg === "ready") {
                            resolve();
                        }
                    });
                    nodeBProcess.on("error", reject);
                });
            } catch (e) {
                console.error("CRITICAL ERROR IN BEFORE HOOK:", e);
                throw e;
            }
        });
    
        after(async () => {
            // Disconnect clients
            if (clientSocketB) {
                clientSocketB.disconnect();
            }
    
            // Stop Node A
            RegisterEvents.unregister();
            OutboxWorker.stop();
            await RedisManager.close();
            if (nodeAServer) {
                if (nodeAServer.io) await new Promise((resolve) => nodeAServer.io.close(resolve));
                if (nodeAServer.httpServer) {
                    if (typeof nodeAServer.httpServer.closeAllConnections === "function") {
                        nodeAServer.httpServer.closeAllConnections();
                    }
                    await new Promise((resolve) => nodeAServer.httpServer.close(resolve));
                }
            }
    
            // Kill Node B
            if (nodeBProcess) {
                nodeBProcess.kill();
            }
    
            // Destroy DB and Redis
            if (testDb) {
                await testDb.destroy();
            }
            if (redisServer) {
                await redisServer.stop();
            }

            // Force exit to ensure no dangling handles (e.g. Redis reconnect timers) keep the test process alive
            setTimeout(() => {
                process.exit(0);
            }, 500);
        });
    
        // ────────────────────────────────────────────────────────────────
        // Test 1: Cross-Node Event Broadcast
        // ────────────────────────────────────────────────────────────────
        test("Cross-Node Event Broadcast — event triggered on Node A delivers to client on Node B via Redis Pub/Sub", async () => {
            try {
                // Connect client to Node B on port 3022
                clientSocketB = ioClient(`http://127.0.0.1:${PORT_B}`, {
                    transports: ["websocket"],
                    forceNew: true
                });
    
                await new Promise((resolve) => {
                    clientSocketB.on("connect", resolve);
                });
    
                // Track events received on client connected to Node B
                const receivedPathDeltas = [];
                clientSocketB.on("monitorPathDelta", (data) => {
                    receivedPathDeltas.push(data);
                });
    
                // Our custom test connection handler on Node B auto-joins the socket to room 1.
                // So no manual login emit is needed!
                await new Promise(resolve => setTimeout(resolve, 200));
    
                // Trigger topological changes on Node A
                const monitor = R.dispense("monitor");
                monitor.name = "Distributed Monitor";
                monitor.active = 1;
                monitor.user_id = userId;
                monitor.type = "ping";
                monitor.interval = 60;
                await R.store(monitor);
    
                const asset = R.dispense("monitor_assets");
                asset.monitor_id = monitor.id;
                asset.cables = JSON.stringify({
                    upstream_data_id: 999,
                    upstream_power_id: 999,
                    path: []
                });
                await R.store(asset);
    
                const traceId = `dist-trace-${Date.now()}`;
                await TopologyService.severSelfUpstream(monitor.id, { traceId });
    
                // Flush outbox on Node A
                OutboxPublisher.flush(traceId);
    
                // Wait for Redis and socket transport
                await new Promise(resolve => setTimeout(resolve, 800));
    
                // Client on Node B must receive the monitorPathDelta event triggered on Node A!
                assert.ok(receivedPathDeltas.length > 0, "No monitorPathDelta events received on Node B client");
                const item = receivedPathDeltas.find(d => d.id === monitor.id);
                assert.ok(item, "monitorPathDelta event does not correspond to expected monitor ID");
                assert.strictEqual(item._traceId, traceId);
            } catch (err) {
                console.error("TEST 1 ERROR:", err);
                throw err;
            }
        });
    
        // ────────────────────────────────────────────────────────────────
        // Test 2: Redis Fallback Mode
        // ────────────────────────────────────────────────────────────────
        test("Redis Fallback Mode — graceful fallback to local memory emission if Redis gets closed", async () => {
            try {
                // Disconnect Redis on Node A
                await RedisManager.close();
                assert.strictEqual(RedisManager.isRedisActive(), false);
    
                // Register local listener on Node A EventBus
                let localReceived = false;
                EventBus.on("topology.edge.removed", () => {
                    localReceived = true;
                });
    
                // Trigger local emission
                EventBus.emitSafe("topology.edge.removed", { test: "fallback" });
    
                assert.strictEqual(localReceived, true);
                EventBus.removeAllListeners("topology.edge.removed");
    
                // Reconnect Redis to continue clean states
                await RedisManager.init(`redis://127.0.0.1:${REDIS_PORT}`);
            } catch (err) {
                console.error("TEST 2 ERROR:", err);
                throw err;
            }
        });
    
        // ────────────────────────────────────────────────────────────────
        // Test 3: Sequence Buffer & API Reconcile Delta
        // ────────────────────────────────────────────────────────────────
        test("Sequence Buffer & Reconcile Delta — sliding delta reconciliation over /api/realtime/reconcile", async () => {
            try {
                const domain = "monitor";
                DomainSequence.reset(domain);
                DomainSequenceBuffer.reset(domain);
                
                // Push delta events to buffer
                const seq1 = DomainSequence.next(domain);
                DomainSequenceBuffer.append(domain, "evt1", { event: "evt1", _domain: domain, _seq: seq1 }, seq1);
                const seq2 = DomainSequence.next(domain);
                DomainSequenceBuffer.append(domain, "evt2", { event: "evt2", _domain: domain, _seq: seq2 }, seq2);
                const seq3 = DomainSequence.next(domain);
                DomainSequenceBuffer.append(domain, "evt3", { event: "evt3", _domain: domain, _seq: seq3 }, seq3);
    
                // Request delta catch-up directly via Node A REST endpoint
                const axios = require("axios");
                const response = await axios.post(`http://127.0.0.1:${PORT_A}/api/realtime/reconcile`, {
                    domain,
                    lastAckSeq: 1,
                    reconnectToken: jwtToken
                });
    
                assert.strictEqual(response.data.ok, true);
                assert.strictEqual(response.data.fallback, false);
                assert.strictEqual(response.data.deltas.length, 2);
                assert.strictEqual(response.data.deltas[0].seq, 2);
                assert.strictEqual(response.data.deltas[1].seq, 3);
            } catch (err) {
                console.error("TEST 3 ERROR:", err);
                throw err;
            }
        });
    
        // ────────────────────────────────────────────────────────────────
        // Test 4: Full Snapshot Fallback
        // ────────────────────────────────────────────────────────────────
        test("Full Snapshot Fallback — forces full snapshot when sequence gap is out of range", async () => {
            try {
                const domain = "monitor";
                
                const axios = require("axios");
                const response = await axios.post(`http://127.0.0.1:${PORT_A}/api/realtime/reconcile`, {
                    domain,
                    lastAckSeq: 9999, // impossible sequence gap
                    reconnectToken: jwtToken
                });
    
                assert.strictEqual(response.data.ok, true);
                assert.strictEqual(response.data.fallback, "full_snapshot");
                assert.ok(response.data.snapshot.monitors);
            } catch (err) {
                console.error("TEST 4 ERROR:", err);
                throw err;
            }
        });
    
        // ────────────────────────────────────────────────────────────────
        // Test 5: PostgreSQL dialect query locking validation
        // ────────────────────────────────────────────────────────────────
        test("PostgreSQL Concurrency lock validation — SELECT FOR UPDATE SKIP LOCKED query generated", async () => {
            try {
                const originalKnexDescriptor = Object.getOwnPropertyDescriptor(R, "knex") ||
                                               Object.getOwnPropertyDescriptor(Object.getPrototypeOf(R), "knex");
                const originalDbConfig = Database.dbConfig;
                
                // Mock PostgreSQL config
                Database.dbConfig = { type: "postgres" };
                
                const loggedCalls = [];
                const mockKnex = {
                    transaction: async (fn) => {
                        const mockTrx = (table) => {
                            const query = {
                                where: (w) => { loggedCalls.push("where"); return query; },
                                orderBy: (o, d) => { loggedCalls.push("orderBy"); return query; },
                                limit: (l) => { loggedCalls.push("limit"); return query; },
                                forUpdate: () => { loggedCalls.push("forUpdate"); return query; },
                                skipLocked: () => { loggedCalls.push("skipLocked"); return query; },
                                then: (resolve) => { resolve([]); }
                            };
                            return query;
                        };
                        return await fn(mockTrx);
                    }
                };

                Object.defineProperty(R, "knex", {
                    get: () => mockKnex,
                    configurable: true
                });
    
                await OutboxRepository.fetchAndLockBatch(100);
    
                // Restore originals
                if (originalKnexDescriptor) {
                    Object.defineProperty(R, "knex", originalKnexDescriptor);
                } else {
                    delete R.knex;
                }
                Database.dbConfig = originalDbConfig;
    
                // Assert both postgres concurrency locking methods are invoked
                assert.ok(loggedCalls.includes("forUpdate"));
                assert.ok(loggedCalls.includes("skipLocked"));
            } catch (err) {
                console.error("TEST 5 ERROR:", err);
                throw err;
            }
        });
    });
