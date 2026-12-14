const { describe, test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { R } = require("redbean-node");
const TestDB = require("../mock-testdb");
const InventoryAssetService = require("../../server/services/InventoryAssetService");
const InventoryCsvImporter = require("../../server/services/InventoryCsvImporter");
const { inventorySocketHandler } = require("../../server/socket-handlers/inventory-socket-handler");

const TEST_DIR = "./data/test-csv-import";
const testDb = new TestDB(TEST_DIR);

describe("Inventory CSV Bulk Import (Manual §5.1)", () => {
    before(async () => {
        fs.rmSync(TEST_DIR, { recursive: true, force: true });
        await testDb.create();
    });

    after(async () => {
        await testDb.destroy();
        fs.rmSync(TEST_DIR, { recursive: true, force: true });
    });

    test("parses UTF-8 BOM, CRLF, quoted commas, and skips blank lines", () => {
        const csv = "\uFEFFasset_code,mac_address,serial_number,vendor,device_model,last_known_ip\r\n" +
            "\"ASSET,001\",00-11-22-33-44-55,SN-001,\"Cisco, Inc.\",C9200-24T,192.168.1.10\r\n" +
            "\r\n" +
            "ASSET-002,aa:bb:cc:dd:ee:ff,SN-002,Mikrotik,RB750Gr3,192.168.1.11\r\n";
        const records = InventoryCsvImporter._parseCsvRecords(csv);
        assert.strictEqual(records.length, 3);
        assert.strictEqual(records[1].lineNumber, 2);
        assert.strictEqual(records[1].fields[0], "ASSET,001");
        assert.strictEqual(records[1].fields[3], "Cisco, Inc.");
        assert.strictEqual(records[2].lineNumber, 4);
    });

    test("dry-run validates errors and duplicate MAC/SN without writing to DB", async () => {
        // Seed one existing asset in DB
        await InventoryAssetService.createAsset({
            asset_code: "EXISTING-01",
            mac_address: "AA:BB:CC:00:00:01",
            serial_number: "SN-EXIST-01",
            vendor: "Huawei",
            device_model: "S5735",
        }, "1");

        const csv = [
            "asset_code,mac_address,serial_number,vendor,device_model,last_known_ip",
            // Line 2: valid
            "ASSET-001,00-11-22-33-44-55,SN-998822,Cisco,C9200-24T,192.168.1.10",
            // Line 3: valid (http URL)
            "ASSET-002,00:11:22:33:44:66,SN-998823,Mikrotik,RB750Gr3,http://192.168.1.11:8080",
            // Line 4: invalid MAC
            "ASSET-BAD-MAC,INVALID-MAC,SN-998824,Cisco,C9200,192.168.1.12",
            // Line 5: missing all identifiers
            ",,,Cisco,C9200,192.168.1.13",
            // Line 6: duplicate MAC vs DB
            "ASSET-DUP-DB-MAC,aa:bb:cc:00:00:01,SN-NEW-01,Cisco,C9200,192.168.1.14",
            // Line 7: duplicate SN vs DB (case-insensitive)
            "ASSET-DUP-DB-SN,00:11:22:33:44:77,sn-exist-01,Cisco,C9200,192.168.1.15",
            // Line 8: duplicate MAC within CSV (same as line 2)
            "ASSET-DUP-CSV-MAC,00:11:22:33:44:55,SN-NEW-02,Cisco,C9200,192.168.1.16",
            // Line 9: duplicate SN within CSV (same as line 3)
            "ASSET-DUP-CSV-SN,00:11:22:33:44:88,SN-998823,Mikrotik,RB750Gr3,192.168.1.17",
        ].join("\n");

        const dryRes = await InventoryAssetService.importFromCsv(csv, { dryRun: true, operator: "1" });
        assert.strictEqual(dryRes.dryRun, true);
        assert.strictEqual(dryRes.totalRows, 8);
        assert.strictEqual(dryRes.validCount, 2);
        assert.strictEqual(dryRes.errorCount, 2);
        assert.strictEqual(dryRes.duplicateCount, 4);

        // Verify exact line numbers
        assert.deepStrictEqual(dryRes.errors.map((e) => e.rowNumber), [4, 5]);
        assert.deepStrictEqual(dryRes.duplicates.map((d) => d.rowNumber), [6, 7, 8, 9]);

        // Verify DB still has ONLY the 1 seeded row (dry-run wrote nothing)
        const countAfterDry = Number(await R.getCell("SELECT COUNT(*) FROM inventory_assets"));
        assert.strictEqual(countAfterDry, 1);

        // Now execute import (dryRun: false)
        const execRes = await InventoryAssetService.importFromCsv(csv, { dryRun: false, operator: "1", ip: "127.0.0.1" });
        assert.strictEqual(execRes.dryRun, false);
        assert.strictEqual(execRes.importedCount, 2);
        assert.strictEqual(execRes.skippedCount, 4);
        assert.strictEqual(execRes.errorCount, 2);
        assert.ok(execRes.backupFile && execRes.backupFile.startsWith("kuma_db_before_import_"));

        // Verify backup file exists on disk
        const backupFullPath = path.join(TEST_DIR, "asset_backups", execRes.backupFile);
        assert.strictEqual(fs.existsSync(backupFullPath), true);

        // Verify DB now has 3 rows total
        const countAfterExec = Number(await R.getCell("SELECT COUNT(*) FROM inventory_assets"));
        assert.strictEqual(countAfterExec, 3);

        // Verify fields persisted accurately
        const a1 = await R.findOne("inventory_assets", " mac_address = ? ", ["00:11:22:33:44:55"]);
        assert.ok(a1);
        assert.strictEqual(a1.asset_code, "ASSET-001");
        assert.strictEqual(a1.serial_number, "SN-998822");
        assert.strictEqual(a1.vendor, "Cisco");
        assert.strictEqual(a1.device_model, "C9200-24T");
        assert.strictEqual(a1.lifecycle_state, "inventory");
        const cfg1 = JSON.parse(a1.custom_json);
        assert.strictEqual(cfg1.hostname, "192.168.1.10");
        assert.strictEqual(cfg1.last_known_ip, "192.168.1.10");
        assert.strictEqual(cfg1.monitor_type, "ping");

        const a2 = await R.findOne("inventory_assets", " mac_address = ? ", ["00:11:22:33:44:66"]);
        const cfg2 = JSON.parse(a2.custom_json);
        assert.strictEqual(cfg2.monitor_type, "http");

        // Verify audit log recorded bulk_csv_import
        const auditRow = await R.findOne("inventory_asset_audit_log", " action = ? ", ["bulk_csv_import"]);
        assert.ok(auditRow);
        const auditAfter = JSON.parse(auditRow.after);
        assert.strictEqual(auditAfter.importedCount, 2);
        assert.strictEqual(auditAfter.skippedCount, 4);

        // Re-running the same CSV should skip all 6 non-error rows as duplicates
        const repeatRes = await InventoryAssetService.importFromCsv(csv, { dryRun: false, operator: "1" });
        assert.strictEqual(repeatRes.importedCount, 0);
        assert.strictEqual(repeatRes.skippedCount, 6);
        assert.strictEqual(repeatRes.errorCount, 2);
    });

    test("importInventoryAssetsCsv socket handler enforces login and runs dryRun + execute", async () => {
        const handlers = new Map();
        const mockSocket = {
            userID: null,
            actorRole: "admin",
            handshake: { address: "127.0.0.1" },
            on(event, fn) {
                handlers.set(event, fn);
            },
        };
        const checkLogin = (socket) => {
            if (!socket.userID) {
                throw new Error("You are not logged in.");
            }
        };

        inventorySocketHandler(mockSocket, {}, {}, { checkLogin });
        const importHandler = handlers.get("importInventoryAssetsCsv");
        assert.strictEqual(typeof importHandler, "function");

        const csv = [
            "asset_code,mac_address,serial_number,vendor,device_model,last_known_ip",
            "SOCKET-001,11:22:33:44:55:66,SN-SOCK-01,Ubiquiti,EdgeRouter-X,10.0.0.1",
            "SOCKET-DUP,00:11:22:33:44:55,SN-SOCK-02,Ubiquiti,EdgeRouter-X,10.0.0.2",
        ].join("\n");

        // 1. Unauthenticated must fail
        const unauthRes = await new Promise((resolve) => importHandler({ csvText: csv, dryRun: true }, resolve));
        assert.strictEqual(unauthRes.ok, false);

        // 2. Authenticated dry-run
        mockSocket.userID = 1;
        const dryRes = await new Promise((resolve) => importHandler({ csvText: csv, dryRun: true }, resolve));
        assert.strictEqual(dryRes.ok, true);
        assert.strictEqual(dryRes.data.dryRun, true);
        assert.strictEqual(dryRes.data.validCount, 1);
        assert.strictEqual(dryRes.data.duplicateCount, 1);

        // 3. Authenticated execute
        const execRes = await new Promise((resolve) => importHandler({ csvText: csv, dryRun: false }, resolve));
        assert.strictEqual(execRes.ok, true);
        assert.strictEqual(execRes.data.importedCount, 1);
        assert.strictEqual(execRes.data.skippedCount, 1);
    });
});
