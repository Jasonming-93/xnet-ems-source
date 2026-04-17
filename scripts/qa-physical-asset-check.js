/**
 * QA Script: Physical Asset Fields — Data Consistency & Backward Compatibility Check
 * Usage: node scripts/qa-physical-asset-check.js
 */

"use strict";

const path = require("path");
// Replicate the exact driver-patching pattern from server/database.js
const Dialect = require("knex/lib/dialects/sqlite3/index.js");
Dialect.prototype._driver = () => require("@louislam/sqlite3");

const knex = require("knex")({
    client: "sqlite3",
    connection: {
        filename: path.join(__dirname, "../data/kuma.db"),
    },
    useNullAsDefault: true,
});

const PHYSICAL_FIELDS = ["latitude", "longitude", "mac_address", "physical_status"];
// 'status' lives in the heartbeat table, not in monitor — only check monitor columns here
const CORE_FIELDS     = ["id", "name", "type", "url", "hostname", "active", "manual_status"];

// ─────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────
function printSeparator(title) {
    const line = "─".repeat(60);
    console.log(`\n${line}`);
    if (title) console.log(`  ${title}`);
    console.log(line);
}

function pass(msg)  { console.log(`  ✅ PASS  ${msg}`); }
function fail(msg)  { console.log(`  ❌ FAIL  ${msg}`); }
function info(msg)  { console.log(`  ℹ️  INFO  ${msg}`); }
function warn(msg)  { console.log(`  ⚠️  WARN  ${msg}`); }

// ─────────────────────────────────────────────
// Step 0: Schema Verification
// ─────────────────────────────────────────────
async function checkSchema() {
    printSeparator("STEP 0 · Schema Verification");

    const results = {};
    for (const col of PHYSICAL_FIELDS) {
        const exists = await knex.schema.hasColumn("monitor", col);
        results[col] = exists;
        if (exists) {
            pass(`Column 'monitor.${col}' EXISTS in schema`);
        } else {
            fail(`Column 'monitor.${col}' MISSING — migration may not have run!`);
        }
    }
    return Object.values(results).every(Boolean);
}

// ─────────────────────────────────────────────
// Step 1: Physical Device Record (Target Row)
// ─────────────────────────────────────────────
async function checkTargetDevice() {
    printSeparator("STEP 1 · Physical Device Record (172.16.0.2 / 'test')");

    // Find by hostname or name
    const rows = await knex("monitor")
        .where("hostname", "172.16.0.2")
        .orWhere("name", "test")
        .select([...CORE_FIELDS, ...PHYSICAL_FIELDS]);

    if (rows.length === 0) {
        warn("No monitor found matching hostname=172.16.0.2 or name='test'.");
        warn("Falling back to ANY monitor that has physical_status set...");

        const fallback = await knex("monitor")
            .whereNotNull("physical_status")
            .select([...CORE_FIELDS, ...PHYSICAL_FIELDS])
            .first();

        if (!fallback) {
            fail("No physical device found in DB at all. Did you save one via the UI?");
            return false;
        }
        rows.push(fallback);
    }

    let allPassed = true;
    for (const row of rows) {
        console.log(`\n  📦 Monitor Record  [id=${row.id}]`);
        console.log("  " + "·".repeat(50));

        // Print all selected fields
        for (const key of [...CORE_FIELDS, ...PHYSICAL_FIELDS]) {
            const val = row[key];
            console.log(`     ${String(key).padEnd(20)} = ${JSON.stringify(val)}`);
        }

        console.log("");

        // Type assertions for physical fields
        const { latitude, longitude, mac_address, physical_status } = row;

        // latitude
        if (latitude === null || typeof latitude === "number") {
            pass(`latitude is valid  (${latitude === null ? "NULL" : `number: ${latitude}`})`);
        } else {
            fail(`latitude has unexpected type: ${typeof latitude} → ${latitude}`);
            allPassed = false;
        }

        // longitude
        if (longitude === null || typeof longitude === "number") {
            pass(`longitude is valid (${longitude === null ? "NULL" : `number: ${longitude}`})`);
        } else {
            fail(`longitude has unexpected type: ${typeof longitude} → ${longitude}`);
            allPassed = false;
        }

        // mac_address
        if (mac_address === null || typeof mac_address === "string") {
            pass(`mac_address is valid (${mac_address === null ? "NULL" : `"${mac_address}"`})`);
        } else {
            fail(`mac_address unexpected type: ${typeof mac_address} → ${mac_address}`);
            allPassed = false;
        }

        // physical_status — must be one of the expected enum values or null
        const VALID_STATUSES = [null, "pending-deploy", "normal", "fault"];
        if (VALID_STATUSES.includes(physical_status)) {
            pass(`physical_status is valid ("${physical_status}")`);
        } else {
            fail(`physical_status out of range: "${physical_status}"`);
            allPassed = false;
        }

        // Fetch latest heartbeat status (separate table)
        const hb = await knex("heartbeat")
            .where("monitor_id", row.id)
            .orderBy("time", "desc")
            .select(["status", "time", "msg"])
            .first();
        if (!hb) {
            warn(`No heartbeat row yet for [id=${row.id}] — normal for pending-deploy or brand-new monitor`);
        } else if (typeof hb.status === "number" && [0, 1, 2, 3].includes(hb.status)) {
            pass(`heartbeat.status is clean integer: ${hb.status}  (at ${hb.time})`);
        } else {
            fail(`heartbeat.status is unexpected: ${JSON.stringify(hb.status)}`);
            allPassed = false;
        }
    }

    return allPassed;
}

// ─────────────────────────────────────────────
// Step 2: Backward Compatibility — Legacy Rows
// ─────────────────────────────────────────────
async function checkLegacyDevices() {
    printSeparator("STEP 2 · Backward Compatibility (Legacy Monitors)");

    // Pick monitors where ALL four physical fields are NULL
    const legacyRows = await knex("monitor")
        .whereNull("latitude")
        .whereNull("longitude")
        .whereNull("mac_address")
        .whereNull("physical_status")
        .select([...CORE_FIELDS, ...PHYSICAL_FIELDS])
        .limit(5);

    if (legacyRows.length === 0) {
        warn("No legacy monitors found (all monitors have physical fields set). Skipping.");
        return true;
    }

    info(`Found ${legacyRows.length} legacy monitor(s) to test. Checking each...`);

    let allPassed = true;
    for (const row of legacyRows) {
        console.log(`\n  📝 Legacy Monitor  [id=${row.id} name="${row.name}" type="${row.type}"]`);
        console.log("  " + "·".repeat(50));

        for (const key of [...CORE_FIELDS, ...PHYSICAL_FIELDS]) {
            const val = row[key];
            console.log(`     ${String(key).padEnd(20)} = ${JSON.stringify(val)}`);
        }

        console.log("");

        let rowPassed = true;

        // All four physical fields MUST be NULL for legacy rows
        for (const f of PHYSICAL_FIELDS) {
            if (row[f] === null) {
                pass(`'${f}' is safely NULL — no pollution`);
            } else {
                fail(`'${f}' unexpectedly has value "${row[f]}" on a legacy monitor!`);
                rowPassed = false;
            }
        }

        // Fetch latest heartbeat status for this legacy monitor
        const hb = await knex("heartbeat")
            .where("monitor_id", row.id)
            .orderBy("time", "desc")
            .select(["status", "time"])
            .first();
        if (!hb) {
            warn(`No heartbeat yet for legacy monitor [id=${row.id}]`);
        } else if (typeof hb.status === "number" && [0, 1, 2, 3].includes(hb.status)) {
            pass(`heartbeat.status is clean integer: ${hb.status}  (at ${hb.time})`);
        } else {
            fail(`heartbeat.status unexpected: ${JSON.stringify(hb.status)}`);
            rowPassed = false;
        }

        if (!rowPassed) allPassed = false;
    }

    return allPassed;
}

// ─────────────────────────────────────────────
// Step 3: Global Dirty-Data Scan
// ─────────────────────────────────────────────
async function dirtyScan() {
    printSeparator("STEP 3 · Global Dirty-Data Scan");

    // Any physical_status value that is NOT in our allowed set
    const VALID = ["pending-deploy", "normal", "fault"];
    const dirt = await knex("monitor")
        .whereNotNull("physical_status")
        .whereNotIn("physical_status", VALID)
        .select(["id", "name", "physical_status"]);

    if (dirt.length === 0) {
        pass("No dirty physical_status values found across all monitors");
    } else {
        fail(`Found ${dirt.length} row(s) with invalid physical_status:`);
        dirt.forEach(r => console.log(`     id=${r.id} name="${r.name}" physical_status="${r.physical_status}"`));
        return false;
    }

    // Check heartbeat table for any status values outside 0-3
    const badHbStatus = await knex("heartbeat")
        .whereNotNull("status")
        .whereNotIn("status", [0, 1, 2, 3])
        .select(["monitor_id", "status", "time"])
        .limit(10);

    if (badHbStatus.length === 0) {
        pass("No dirty heartbeat.status values found across all heartbeat records");
    } else {
        fail(`Found ${badHbStatus.length} heartbeat row(s) with invalid status values:`);
        badHbStatus.forEach(r => console.log(`     monitor_id=${r.monitor_id} status=${r.status} time=${r.time}`));
        return false;
    }

    return true;
}

// ─────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────
async function main() {
    console.log("\n╔══════════════════════════════════════════════════════════╗");
    console.log("║   QA: Physical Asset Fields — DB Consistency Report      ║");
    console.log("╚══════════════════════════════════════════════════════════╝");
    console.log(`  DB   : ${path.resolve(__dirname, "../data/kuma.db")}`);
    console.log(`  Time : ${new Date().toISOString()}`);

    try {
        const s0 = await checkSchema();
        if (!s0) {
            console.log("\n🚨 Schema check failed — migration may not have run. Aborting further tests.");
            process.exit(1);
        }

        const s1 = await checkTargetDevice();
        const s2 = await checkLegacyDevices();
        const s3 = await dirtyScan();

        const allPassed = s0 && s1 && s2 && s3;

        printSeparator("FINAL VERDICT");
        if (allPassed) {
            console.log("  🎉 ALL CHECKS PASSED");
            console.log("  底层存取与原版代码 100% 兼容，不存在脏数据。");
        } else {
            console.log("  ❌ SOME CHECKS FAILED — see details above.");
            console.log("  存在潜在数据不一致问题，请核查上方红色条目。");
        }
        console.log("");

    } catch (err) {
        console.error("\n💥 Script error:", err.message);
        throw err;
    } finally {
        await knex.destroy();
    }
}

main().catch(err => {
    console.error(err);
    process.exit(1);
});
