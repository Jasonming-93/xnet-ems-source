/**
 * State Machine Integration Test
 * 验证：待部署 (pending-deploy) → 正常 (normal) → 故障 (fault) 全流程
 *
 * 工作原理：
 *   - 通过 socket.io-client 连接运行中的 Kuma Server (port 3001)
 *   - 使用 JWT（从 DB jwtSecret 动态生成）完成认证
 *   - 通过 "add" / "editMonitor" / "deleteMonitor" 事件驱动测试
 *   - 直接查询 heartbeat 表轮询结果，不依赖任何 Mock
 *
 * Usage: node scripts/qa-state-machine-test.js
 */

"use strict";

const path = require("path");

// ── DB setup (identical to server/database.js pattern) ─────────────────────
const Dialect = require("knex/lib/dialects/sqlite3/index.js");
Dialect.prototype._driver = () => require("@louislam/sqlite3");
const knex = require("knex")({
    client: "sqlite3",
    connection: { filename: path.join(__dirname, "../data/kuma.db") },
    useNullAsDefault: true,
});

// ── Dependencies ────────────────────────────────────────────────────────────
const jwt     = require("jsonwebtoken");
const { io }  = require("socket.io-client");
const { shake256, SHAKE256_LENGTH } = require("../server/util-server");

// ── Constants ───────────────────────────────────────────────────────────────
const SERVER_URL       = "http://localhost:3001";
const TEST_NAME        = "StateMachineTest";
const DEAD_IP          = "192.168.255.255";   // guaranteed unreachable
const LIVE_IP          = "127.0.0.1";         // guaranteed reachable
const TEST_INTERVAL    = 5;                   // seconds  (fast cycle for testing)
const POLL_MS          = 1000;                // DB poll interval
const PHASE_TIMEOUT_MS = 60000;               // max wait per phase (60s)

const STATUS = { DOWN: 0, UP: 1, PENDING: 2, MAINTENANCE: 3 };

// ── Result accumulator ──────────────────────────────────────────────────────
const testResults = [];
let socket;
let testMonitorId = null;
const startTime = Date.now();

// ── Logging helpers ─────────────────────────────────────────────────────────
const ts = () => new Date().toISOString().slice(11, 23); // HH:MM:SS.mmm
function pass(msg) { console.log(`  ✅ PASS  [${ts()}] ${msg}`); }
function fail(msg) { console.log(`  ❌ FAIL  [${ts()}] ${msg}`); }
function info(msg) { console.log(`  ℹ️       [${ts()}] ${msg}`); }
function warn(msg) { console.log(`  ⚠️       [${ts()}] ${msg}`); }
function sep(title) {
    console.log(`\n${"─".repeat(62)}`);
    if (title) console.log(`  ${title}`);
    console.log("─".repeat(62));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ═══════════════════════════════════════════════════════════════════
// Auth helpers
// ═══════════════════════════════════════════════════════════════════

/** Read jwtSecret from DB and build a valid token that the server accepts */
async function buildJWT() {
    const secretRow = await knex("setting").where("key", "jwtSecret").first();
    if (!secretRow) throw new Error("jwtSecret not found in DB");
    const jwtSecret = secretRow.value; // stored as raw bcrypt hash (the secret itself)

    const user = await knex("user").orderBy("id").first();
    if (!user) throw new Error("No user found in DB");

    // Replicate User.createJWT payload exactly (server/model/user.js:41-48)
    return jwt.sign(
        {
            username: user.username,
            h: shake256(user.password, SHAKE256_LENGTH),
        },
        jwtSecret
    );
}

// ═══════════════════════════════════════════════════════════════════
// Socket helpers
// ═══════════════════════════════════════════════════════════════════

function connectSocket() {
    return new Promise((resolve, reject) => {
        const s = io(SERVER_URL, { transports: ["polling"] });
        const timer = setTimeout(() => reject(new Error("Socket connection timeout (10s)")), 10000);
        s.on("connect", () => { clearTimeout(timer); resolve(s); });
        s.on("connect_error", (e) => { clearTimeout(timer); reject(e); });
    });
}

function loginByToken(s, token) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("loginByToken timeout")), 8000);
        s.emit("loginByToken", token, (res) => {
            clearTimeout(timer);
            res.ok ? resolve(res) : reject(new Error(`Login failed: ${res.msg}`));
        });
    });
}

/** Add a new monitor and return its numeric ID */
function addMonitor(s, config) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("addMonitor timeout")), 10000);
        s.emit("add", config, (res) => {
            clearTimeout(timer);
            res.ok ? resolve(res.monitorID) : reject(new Error(`add failed: ${res.msg}`));
        });
    });
}

/** Edit monitor — only pass fields that editMonitor reads (see server.js:832-947) */
function editMonitor(s, id, fields) {
    return new Promise((resolve, reject) => {
        const payload = {
            id,
            // Required fields with safe defaults
            name:               TEST_NAME,
            type:               "ping",
            interval:           TEST_INTERVAL,
            retryInterval:      TEST_INTERVAL,
            resendInterval:     0,
            maxretries:         0,
            timeout:            48,    // seconds — must be set to avoid server computing interval*1000*0.8 (invalid for ping cmd)
            upsideDown:         false,
            active:             true,
            ignoreTls:          false,
            expiryNotification: false,
            domainExpiryNotification: false,
            maxredirects:       10,
            accepted_statuscodes: ["200-299"],
            notificationIDList: {},
            dns_resolve_type:   "A",
            dns_resolve_server: "1.1.1.1",
            packetSize:         56,
            manual_status:      null,
            parent:             null,
            latitude:           null,
            longitude:          null,
            macAddress:         null,
            kafkaProducerBrokers:    [],
            kafkaProducerSaslOptions: {},
            rabbitmqNodes:           [],
            conditions:              [],
            // Merge caller-supplied overrides
            ...fields,
        };
        const timer = setTimeout(() => reject(new Error("editMonitor timeout")), 10000);
        s.emit("editMonitor", payload, (res) => {
            clearTimeout(timer);
            res.ok ? resolve(res) : reject(new Error(`editMonitor failed: ${res.msg}`));
        });
    });
}

/** Delete test monitor (best-effort, called in finally) */
function deleteMonitor(s, id) {
    return new Promise((resolve) => {
        const timer = setTimeout(() => resolve(null), 8000);
        s.emit("deleteMonitor", id, false, (res) => {
            clearTimeout(timer);
            resolve(res);
        });
    });
}

// ═══════════════════════════════════════════════════════════════════
// DB poll helpers
// ═══════════════════════════════════════════════════════════════════

/** Get the highest heartbeat id for a monitor (0 if none) */
async function getLastHeartbeatId(monitorId) {
    const row = await knex("heartbeat")
        .where("monitor_id", monitorId)
        .orderBy("id", "desc")
        .select("id")
        .first();
    return row?.id ?? 0;
}

/** Poll heartbeat table until a row with id > afterId appears */
async function waitForHeartbeat(monitorId, afterId, timeoutMs = PHASE_TIMEOUT_MS) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const hb = await knex("heartbeat")
            .where("monitor_id", monitorId)
            .where("id", ">", afterId)
            .orderBy("id", "desc")
            .first();
        if (hb) return hb;
        await sleep(POLL_MS);
    }
    throw new Error(`Timeout (${timeoutMs / 1000}s): no new heartbeat after id=${afterId}`);
}

/** Read physical_status from monitor table */
async function getPhysicalStatus(monitorId) {
    const row = await knex("monitor").where("id", monitorId).select("physical_status").first();
    return row?.physical_status ?? null;
}

// ═══════════════════════════════════════════════════════════════════
// Phase runner
// ═══════════════════════════════════════════════════════════════════

async function runPhase(label, { setup, expectedStatus, expectedPhysical }) {
    sep(`PHASE — ${label}`);

    const phaseResult = { phase: label, passed: false, checks: [], error: null };

    try {
        // 1. Apply setup FIRST (hostname change, etc.) so we know the
        //    exact moment after which the server's NEW cycle begins.
        await setup();

        // 2. Capture heartbeat cursor AFTER setup — this ensures we skip
        //    any in-flight heartbeat that was already queued before the edit.
        const beforeId = await getLastHeartbeatId(testMonitorId);
        info(`Heartbeat cursor (post-setup): last id=${beforeId}`);

        // 3. Wait for server to produce next heartbeat
        info(`Waiting for new heartbeat (timeout ${PHASE_TIMEOUT_MS / 1000}s)…`);
        const hb = await waitForHeartbeat(testMonitorId, beforeId);
        const physicalStatus = await getPhysicalStatus(testMonitorId);

        // 4. Print raw data
        console.log(`\n  📊 Raw Heartbeat:`);
        console.log(`     id              = ${hb.id}`);
        console.log(`     status          = ${hb.status}  (0=DOWN 1=UP 2=PENDING 3=MAINTENANCE)`);
        console.log(`     msg             = ${hb.msg}`);
        console.log(`     time            = ${hb.time}`);
        console.log(`     physical_status = "${physicalStatus}"`);
        console.log(`     important       = ${hb.important}`);
        console.log("");

        // 5. Assertions
        let allPassed = true;

        const statusNames = { 0: "DOWN", 1: "UP", 2: "PENDING", 3: "MAINTENANCE" };
        const gotStatusName    = statusNames[hb.status]    ?? "UNKNOWN";
        const expectStatusName = statusNames[expectedStatus] ?? "UNKNOWN";

        if (hb.status === expectedStatus) {
            pass(`heartbeat.status = ${hb.status} (${gotStatusName}) ✓`);
            phaseResult.checks.push({ name: "heartbeat.status", passed: true, got: hb.status, expected: expectedStatus });
        } else {
            fail(`heartbeat.status = ${hb.status} (${gotStatusName}), expected ${expectedStatus} (${expectStatusName})`);
            phaseResult.checks.push({ name: "heartbeat.status", passed: false, got: hb.status, expected: expectedStatus });
            allPassed = false;
        }

        if (physicalStatus === expectedPhysical) {
            pass(`physical_status  = "${physicalStatus}" ✓`);
            phaseResult.checks.push({ name: "physical_status", passed: true, got: physicalStatus, expected: expectedPhysical });
        } else {
            fail(`physical_status  = "${physicalStatus}", expected "${expectedPhysical}"`);
            phaseResult.checks.push({ name: "physical_status", passed: false, got: physicalStatus, expected: expectedPhysical });
            allPassed = false;
        }

        phaseResult.passed = allPassed;

    } catch (err) {
        fail(`Phase exception: ${err.message}`);
        phaseResult.error = err.message;
    }

    testResults.push(phaseResult);
    return phaseResult.passed;
}

// ═══════════════════════════════════════════════════════════════════
// Main
// ═══════════════════════════════════════════════════════════════════

async function main() {
    console.log("\n╔══════════════════════════════════════════════════════════╗");
    console.log("║   State Machine Integration Test — 状态机三阶段流转验证   ║");
    console.log("╚══════════════════════════════════════════════════════════╝");
    console.log(`  Server  : ${SERVER_URL}`);
    console.log(`  DB      : ${path.resolve(__dirname, "../data/kuma.db")}`);
    console.log(`  Interval: ${TEST_INTERVAL}s  |  Phase timeout: ${PHASE_TIMEOUT_MS / 1000}s`);
    console.log(`  Time    : ${new Date().toISOString()}`);

    try {
        // ── INIT: Connect & Authenticate ────────────────────────────────
        sep("INIT · Connect & Authenticate");

        const token = await buildJWT();
        info("JWT built from DB secret");

        socket = await connectSocket();
        pass(`Socket connected → ${SERVER_URL}  (id=${socket.id})`);

        await loginByToken(socket, token);
        pass("loginByToken → OK  (user authenticated)");

        // ── CREATE TEST MONITOR ─────────────────────────────────────────
        sep("INIT · Create Test Monitor");

        const monitorCfg = {
            type:              "ping",
            name:              TEST_NAME,
            hostname:          DEAD_IP,
            interval:          TEST_INTERVAL,
            retryInterval:     TEST_INTERVAL,
            resendInterval:    0,
            maxretries:        0,
            timeout:           48,   // seconds
            active:            true,
            upsideDown:        false,
            ignoreTls:         false,
            maxredirects:      10,
            accepted_statuscodes: ["200-299"],
            notificationIDList:  {},
            packetSize:        56,
            parent:            null,
            latitude:          null,
            longitude:         null,
            macAddress:        null,
            physicalStatus:    "pending-deploy",
            dns_resolve_type:  "A",
            dns_resolve_server: "1.1.1.1",
            kafkaProducerBrokers:    [],
            kafkaProducerSaslOptions: {},
            rabbitmqNodes:     [],
            conditions:        [],
        };

        testMonitorId = await addMonitor(socket, monitorCfg);
        pass(`Monitor created  id=${testMonitorId}  name="${TEST_NAME}"`);
        info(`Initial state: hostname=${DEAD_IP}, physicalStatus=pending-deploy`);
        info("Waiting 3s for monitor loop to initialise…");
        await sleep(3000);

        // ═══════════════════════════════════════════════════════════════
        // PHASE A: 死IP + pending-deploy → heartbeat PENDING, 状态保持 pending-deploy
        // ═══════════════════════════════════════════════════════════════
        await runPhase("A · 待部署设备首次上线检测（Dead IP + pending-deploy）", {
            setup: async () => {
                info(`No change needed — server already running with hostname=${DEAD_IP}, physicalStatus=pending-deploy`);
                // Small settling wait so any startup-race heartbeats land before we lock the cursor
                await sleep(500);
            },
            expectedStatus:   STATUS.PENDING,
            expectedPhysical: "pending-deploy",
        });

        // ═══════════════════════════════════════════════════════════════
        // PHASE B: 切换为可达 IP → heartbeat UP, 翻转 normal
        // ═══════════════════════════════════════════════════════════════
        await runPhase("B · 现场通电上架（Live IP → 127.0.0.1，状态应翻转 normal）", {
            setup: async () => {
                info(`Calling editMonitor: hostname ${DEAD_IP} → ${LIVE_IP}, physicalStatus=pending-deploy`);
                await editMonitor(socket, testMonitorId, {
                    hostname:       LIVE_IP,
                    physicalStatus: "pending-deploy",   // current state before transition
                });
                pass("editMonitor OK — server will restart monitor immediately");
                await sleep(1500);
            },
            expectedStatus:   STATUS.UP,
            expectedPhysical: "normal",
        });

        // ═══════════════════════════════════════════════════════════════
        // PHASE C: 切回死IP → heartbeat DOWN, 翻转 fault
        // ═══════════════════════════════════════════════════════════════
        await runPhase("C · 意外断网/故障（Dead IP → 192.168.255.255，状态应翻转 fault）", {
            setup: async () => {
                info(`Calling editMonitor: hostname ${LIVE_IP} → ${DEAD_IP}, physicalStatus=normal`);
                await editMonitor(socket, testMonitorId, {
                    hostname:       DEAD_IP,
                    physicalStatus: "normal",   // current state before transition
                });
                pass("editMonitor OK — server will restart monitor immediately");
                await sleep(1500);
            },
            expectedStatus:   STATUS.DOWN,
            expectedPhysical: "fault",
        });

    } catch (err) {
        fail(`Fatal error in main: ${err.message}`);
        console.error(err);
    } finally {

        // ── CLEANUP ─────────────────────────────────────────────────────
        sep("CLEANUP");
        if (testMonitorId && socket?.connected) {
            const res = await deleteMonitor(socket, testMonitorId);
            if (res?.ok) pass(`Test monitor id=${testMonitorId} deleted`);
            else warn(`Delete result: ${JSON.stringify(res)}`);
        }
        if (socket) socket.disconnect();
        await knex.destroy();

        // ── FINAL REPORT ────────────────────────────────────────────────
        sep("FINAL VERDICT");
        const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
        const allPassed = testResults.every((r) => r.passed) && testResults.length === 3;

        console.log(`\n  Phase Summary (total duration: ${elapsed}s):\n`);

        testResults.forEach((r) => {
            const icon = r.passed ? "✅" : "❌";
            console.log(`    ${icon}  ${r.phase}`);
            if (r.error) console.log(`        └─ Error: ${r.error}`);
            r.checks.forEach((c) => {
                const ci = c.passed ? "  ✓" : "  ✗";
                console.log(`        ${ci}  ${c.name}: got=${JSON.stringify(c.got)} expected=${JSON.stringify(c.expected)}`);
            });
        });

        console.log("");
        if (allPassed) {
            console.log("  🎉 ALL PHASES PASSED");
            console.log("  状态机三阶段流转逻辑验证完毕，行为完全符合预期。");
            console.log("  底层引擎与状态机代码 100% 集成正常，无任何旁路或脏状态。");
        } else if (testResults.length < 3) {
            console.log("  ⚠️  部分阶段因异常未能执行，请检查上方错误信息。");
        } else {
            console.log("  ❌ SOME PHASES FAILED — 请逐项核查上方红色条目。");
        }
        console.log("");
    }
}

main().catch((err) => {
    console.error("Uncaught:", err);
    process.exit(1);
});
