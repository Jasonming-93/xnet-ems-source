const { describe, it, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const { EventEmitter } = require("node:events");
const { R } = require("redbean-node");

const Database = require("../../server/database");
const KmlImportService = require("../../server/services/KmlImportService");
const InventoryAssetService = require("../../server/services/InventoryAssetService");
const { inventorySocketHandler } = require("../../server/socket-handlers/inventory-socket-handler");
const { checkLogin } = require("../../server/util-server");

/** Build a valid minimal ZIP/KMZ buffer containing doc.kml (DEFLATE compressed) */
function buildKmzBuffer(kmlText, fileName = "doc.kml") {
    const nameBuf = Buffer.from(fileName, "utf8");
    const rawBuf = Buffer.from(kmlText, "utf8");
    const compBuf = zlib.deflateRawSync(rawBuf);

    // Local file header (30 bytes + name)
    const lh = Buffer.alloc(30 + nameBuf.length);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(8, 8); // DEFLATE
    lh.writeUInt32LE(compBuf.length, 18);
    lh.writeUInt32LE(rawBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(lh, 30);

    // Central directory header (46 bytes + name)
    const cd = Buffer.alloc(46 + nameBuf.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(8, 10); // DEFLATE
    cd.writeUInt32LE(compBuf.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(0, 42); // local header offset
    nameBuf.copy(cd, 46);

    const cdOffset = lh.length + compBuf.length;

    // End of Central Directory (22 bytes)
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 8);
    eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(cd.length, 12);
    eocd.writeUInt32LE(cdOffset, 16);

    return Buffer.concat([lh, compBuf, cd, eocd]);
}

function createMockSocket({ userID, actorUserId, actorUsername, actorRole, allowedRegions }) {
    const emitter = new EventEmitter();
    emitter.userID = userID;
    emitter.actorUserId = actorUserId;
    emitter.actorUsername = actorUsername;
    emitter.actorRole = actorRole;
    emitter.allowedRegions = allowedRegions;
    emitter.handshake = { address: "127.0.0.1" };
    emitter.call = (event, ...args) => new Promise((resolve) => {
        emitter.listeners(event)[0](...args, resolve);
    });
    return emitter;
}

describe("Google Earth KML / KMZ Bulk Import & Coordinate Sync", () => {
    let tmpDir;
    let adminId;
    let existingMonitorId;
    let existingAssetId;

    const sampleKml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <Placemark>
      <name>172.16.11.41</name>
      <description>Brookside Existing ONU</description>
      <Point><coordinates>36.805123,-1.261456,0</coordinates></Point>
    </Placemark>
    <Placemark>
      <name>ONU-New-42</name>
      <description>IP 172.16.11.42 MAC AA:BB:CC:11:22:42</description>
      <Point><coordinates>36.809999,-1.265555,0</coordinates></Point>
    </Placemark>
    <Placemark>
      <name>BadPoint</name>
      <Point><coordinates>999,999,0</coordinates></Point>
    </Placemark>
  </Document>
</kml>`;

    before(async () => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "xnet-kml-test-"));
        Database.initDataDir({ "data-dir": tmpDir });
        Database.writeDBConfig({ type: "sqlite" });
        await Database.connect(false, true, true);
        await Database.patch();

        await R.exec("INSERT INTO user (username, password, active, role) VALUES ('admin', 'hash', 1, 'admin')");
        adminId = Number(await R.getCell("SELECT id FROM user WHERE username = 'admin'"));

        await R.exec(
            "INSERT INTO monitor (name, active, user_id, type, hostname, url, interval) VALUES ('172.16.11.41', 1, ?, 'push', '172.16.11.41', 'http://172.16.11.41', 90)",
            [adminId]
        );
        existingMonitorId = Number(await R.getCell("SELECT last_insert_rowid()"));
        await R.exec(
            "INSERT INTO monitor_assets (monitor_id, lat, lng, district, role) VALUES (?, -1.25, 36.79, 'Brookside', 'standard')",
            [existingMonitorId]
        );

        const asset = await InventoryAssetService.createAsset({
            asset_code: "172.16.11.41",
            device_type: "onu",
            warehouse_location: "Brookside",
            latitude: -1.25,
            longitude: 36.79,
            custom_json: { ip: "172.16.11.41", district: "Brookside" },
        }, "admin");
        existingAssetId = Number(asset.id);
        await R.exec("UPDATE inventory_assets SET lifecycle_state = 'deployed', current_monitor_id = ? WHERE id = ?", [existingMonitorId, existingAssetId]);
    });

    after(async () => {
        try { await Database.close(); } catch { /* ignore */ }
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
    });

    it("1. Extracts KML from DEFLATE-compressed KMZ archive and previews dry-run without DB writes", async () => {
        const kmzB64 = buildKmzBuffer(sampleKml).toString("base64");
        const preview = await KmlImportService.importKml({
            region: "Brookside",
            kmzBase64: kmzB64,
            dryRun: true,
            userId: adminId,
            operator: "admin",
        });

        assert.strictEqual(preview.total, 3);
        assert.strictEqual(preview.updated, 1);
        assert.strictEqual(preview.created, 1);
        assert.strictEqual(preview.errors, 1);

        // Verify dry-run made NO DB changes
        const count = Number(await R.getCell("SELECT COUNT(*) FROM inventory_assets"));
        assert.strictEqual(count, 1);
        const oldCoords = await R.getRow("SELECT lat, lng FROM monitor_assets WHERE monitor_id = ?", [existingMonitorId]);
        assert.strictEqual(Number(oldCoords.lat), -1.25);
    });

    it("2. Commit creates new asset and updates existing asset + deployed monitor coordinates", async () => {
        const result = await KmlImportService.importKml({
            region: "Brookside",
            kmlText: sampleKml,
            dryRun: false,
            userId: adminId,
            operator: "admin",
        });

        assert.strictEqual(result.created, 1);
        assert.strictEqual(result.updated, 1);
        assert.strictEqual(result.errors, 1);
        assert.deepStrictEqual(result.updatedMonitorIds, [existingMonitorId]);

        const count = Number(await R.getCell("SELECT COUNT(*) FROM inventory_assets"));
        assert.strictEqual(count, 2);

        const syncedMon = await R.getRow("SELECT lat, lng FROM monitor_assets WHERE monitor_id = ?", [existingMonitorId]);
        assert.strictEqual(Number(syncedMon.lat), -1.261456);
        assert.strictEqual(Number(syncedMon.lng), 36.805123);

        const createdAsset = await R.getRow("SELECT * FROM inventory_assets WHERE asset_code = 'ONU-New-42'");
        assert.ok(createdAsset);
        assert.strictEqual(createdAsset.warehouse_location, "Brookside");
        assert.strictEqual(createdAsset.mac_address, "AA:BB:CC:11:22:42");
        assert.strictEqual(Number(createdAsset.latitude), -1.265555);
        assert.strictEqual(Number(createdAsset.longitude), 36.809999);
    });

    it("3. Socket handler enforces RBAC: viewer denied, cross-region operator denied, in-region operator allowed", async () => {
        const mockIo = { to: () => ({ emit: () => {} }), sockets: { sockets: new Map() } };
        const mockServer = { sendUpdateMonitorIntoList: async () => {} };

        const vwSock = createMockSocket({
            userID: adminId, actorUserId: 2, actorUsername: "vw", actorRole: "viewer", allowedRegions: ["Brookside"],
        });
        inventorySocketHandler(vwSock, mockServer, mockIo, { checkLogin });
        const vwRes = await vwSock.call("importInventoryKml", { region: "Brookside", kmlText: sampleKml, dryRun: true });
        assert.strictEqual(vwRes.ok, false);

        const opSock = createMockSocket({
            userID: adminId, actorUserId: 3, actorUsername: "op", actorRole: "operator", allowedRegions: ["Brookside"],
        });
        inventorySocketHandler(opSock, mockServer, mockIo, { checkLogin });
        const crossRes = await opSock.call("importInventoryKml", { region: "ATHI RIVER", kmlText: sampleKml, dryRun: true });
        assert.strictEqual(crossRes.ok, false);

        const okRes = await opSock.call("importInventoryKml", { region: "Brookside", kmlText: sampleKml, dryRun: true });
        assert.strictEqual(okRes.ok, true);
        assert.strictEqual(okRes.data.updated, 2); // Both existing now
    });

    it("4. P1-6: KML import matches existing assets whose device_type IS NULL instead of duplicating", async () => {
        await R.exec(
            `INSERT INTO inventory_assets (asset_code, mac_address, device_type, warehouse_location, lifecycle_state, custom_json)
             VALUES ('CSV-NULL-TYPE', 'AA:BB:CC:99:88:77', NULL, 'Brookside', 'inventory', '{}')`
        );
        const nullTypeKml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <Placemark><name>CSV-NULL-TYPE</name><description>MAC: AA:BB:CC:99:88:77</description><Point><coordinates>36.811111,-1.267777,0</coordinates></Point></Placemark>
</Document></kml>`;
        const res = await KmlImportService.importKml({
            region: "Brookside",
            kmlText: nullTypeKml,
            dryRun: false,
            userId: adminId,
        });
        assert.strictEqual(res.updated, 1);
        assert.strictEqual(res.created, 0);
        const row = await R.getRow("SELECT * FROM inventory_assets WHERE mac_address = 'AA:BB:CC:99:88:77'");
        assert.strictEqual(Number(row.latitude), -1.267777);
        assert.strictEqual(Number(row.longitude), 36.811111);
    });
});
