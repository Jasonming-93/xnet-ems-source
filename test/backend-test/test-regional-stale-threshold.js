const { describe, it, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const os = require("os");
const dayjs = require("dayjs");
const utc = require("dayjs/plugin/utc");
const { R } = require("redbean-node");
const Database = require("../../server/database");
const { UP, DOWN } = require("../../src/util");
const InventoryAssetService = require("../../server/services/InventoryAssetService");
const DiscoveryHeartbeatService = require("../../server/services/DiscoveryHeartbeatService");
const MonitoringOverviewService = require("../../server/services/MonitoringOverviewService");
const { Settings } = require("../../server/settings");

dayjs.extend(utc);

describe("Per-Region ONU Stale Thresholds (Brookside=90s, Others=660s)", () => {
    let tmpDir;
    let userId;
    let monitoringHelpers;

    before(async () => {
        monitoringHelpers = await import("../../src/utils/monitoringHelpers.js");

        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "xnet-stale-region-"));
        Database.initDataDir({ "data-dir": tmpDir });
        Database.writeDBConfig({ type: "sqlite" });
        await Database.connect(false, true, true);
        await Database.patch();

        await R.exec("INSERT INTO user (username, password, active) VALUES ('admin', 'hash', 1)");
        userId = await R.getCell("SELECT id FROM user WHERE username = 'admin'");
    });

    after(async () => {
        DiscoveryHeartbeatService.stopWatchdog();
        try {
            await Database.close();
        } catch {
            // ignore
        }
        if (tmpDir && fs.existsSync(tmpDir)) {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    async function createDeployedOnu({ ip, mac, region, type = "ping", interval = 60, lastSeenIso }) {
        await R.exec(
            `INSERT INTO monitor (name, active, user_id, type, hostname, url, interval, retry_interval, maxretries, timeout)
             VALUES (?, 1, ?, ?, ?, ?, ?, ?, 0, 10)`,
            [ip, userId, type, ip, `http://${ip}`, interval, interval]
        );
        const monitorId = await R.getCell("SELECT id FROM monitor WHERE hostname = ? ORDER BY id DESC", [ip]);

        const asset = await InventoryAssetService.createAsset({
            asset_code: ip,
            mac_address: mac,
            warehouse_location: region,
            lifecycle_state: "deployed",
            current_monitor_id: monitorId,
            custom_json: {
                ip,
                hostname: ip,
                region,
                discovery_region: region,
                discovery_online: true,
                last_seen_at: lastSeenIso,
            },
        }, String(userId));

        return { monitorId: Number(monitorId), assetId: Number(asset.id) };
    }

    it("watchdog sweep interval is <= 30s and region threshold helpers return 90s for Brookside & KAWANGWARE, 660s for others", async () => {
        assert.ok(
            DiscoveryHeartbeatService.WATCHDOG_INTERVAL_MS <= 30_000,
            `WATCHDOG_INTERVAL_MS must be <= 30000ms, got ${DiscoveryHeartbeatService.WATCHDOG_INTERVAL_MS}`
        );
        assert.strictEqual(await DiscoveryHeartbeatService.getRegionStaleThresholdSeconds("Brookside"), 90);
        assert.strictEqual(await DiscoveryHeartbeatService.getRegionStaleThresholdSeconds("brookside"), 90);
        assert.strictEqual(await DiscoveryHeartbeatService.getRegionStaleThresholdSeconds("KAWANGWARE"), 90);
        assert.strictEqual(await DiscoveryHeartbeatService.getRegionStaleThresholdSeconds("kawangware"), 90);
        assert.strictEqual(await DiscoveryHeartbeatService.getRegionStaleThresholdSeconds("ATHI RIVER"), 660);
        assert.strictEqual(await DiscoveryHeartbeatService.getRegionStaleThresholdSeconds(""), 660);

        // Frontend helper parity
        assert.strictEqual(monitoringHelpers.getRegionStaleThresholdMs("Brookside"), 90_000);
        assert.strictEqual(monitoringHelpers.getRegionStaleThresholdMs("KAWANGWARE"), 90_000);
        assert.strictEqual(monitoringHelpers.getRegionStaleThresholdMs("ATHI RIVER"), 660_000);
    });

    it("Brookside: 89s does NOT mark down, 91s marks DOWN; Athi River: 91s does NOT mark down, 661s marks DOWN", async () => {
        const baseTime = dayjs.utc("2026-12-14T10:00:00.000Z");
        const baseIso = R.isoDateTime(baseTime);

        const brookside = await createDeployedOnu({
            ip: "172.16.11.41",
            mac: "AA:BB:CC:11:00:41",
            region: "Brookside",
            type: "ping",
            interval: 60,
            lastSeenIso: baseIso,
        });
        const athi = await createDeployedOnu({
            ip: "172.16.10.41",
            mac: "AA:BB:CC:10:00:41",
            region: "ATHI RIVER",
            type: "ping",
            interval: 60,
            lastSeenIso: baseIso,
        });

        // Drive both online via recordOnuDiscoveryOnline -> converts ping -> push with region-specific intervals
        const bAsset = await R.getRow("SELECT * FROM inventory_assets WHERE id = ?", [brookside.assetId]);
        const aAsset = await R.getRow("SELECT * FROM inventory_assets WHERE id = ?", [athi.assetId]);

        await DiscoveryHeartbeatService.recordOnuDiscoveryOnline(
            bAsset,
            { ip: "172.16.11.41", mac: "AA:BB:CC:11:00:41", region: "Brookside" },
            { now: baseTime.toDate() }
        );
        await DiscoveryHeartbeatService.recordOnuDiscoveryOnline(
            aAsset,
            { ip: "172.16.10.41", mac: "AA:BB:CC:10:00:41", region: "ATHI RIVER" },
            { now: baseTime.toDate() }
        );

        const bMon = await R.getRow("SELECT type, interval FROM monitor WHERE id = ?", [brookside.monitorId]);
        const aMon = await R.getRow("SELECT type, interval FROM monitor WHERE id = ?", [athi.monitorId]);
        assert.strictEqual(bMon.type, "push");
        assert.strictEqual(Number(bMon.interval), 90, "Brookside push monitor interval must be 90s");
        assert.strictEqual(aMon.type, "push");
        assert.strictEqual(Number(aMon.interval), 660, "ATHI RIVER push monitor interval must stay 660s");

        // At +89s: NEITHER Brookside NOR Athi River should be marked DOWN
        const sweep89 = await DiscoveryHeartbeatService.sweepStaleMonitors({
            now: baseTime.add(89, "second").toDate(),
        });
        assert.strictEqual(sweep89.markedDown, 0, "At 89s, Brookside must NOT be marked DOWN");

        // At +91s: Brookside MUST be marked DOWN, Athi River MUST stay UP
        const sweep91 = await DiscoveryHeartbeatService.sweepStaleMonitors({
            now: baseTime.add(91, "second").toDate(),
        });
        assert.strictEqual(sweep91.markedDown, 1, "At 91s, only Brookside should be marked DOWN");
        assert.deepStrictEqual(sweep91.monitorIds, [brookside.monitorId]);

        const bBeat91 = await R.getRow(
            "SELECT status FROM heartbeat WHERE monitor_id = ? ORDER BY id DESC LIMIT 1",
            [brookside.monitorId]
        );
        const aBeat91 = await R.getRow(
            "SELECT status FROM heartbeat WHERE monitor_id = ? ORDER BY id DESC LIMIT 1",
            [athi.monitorId]
        );
        assert.strictEqual(Number(bBeat91.status), DOWN, "Brookside must be DOWN at 91s");
        assert.strictEqual(Number(aBeat91.status), UP, "ATHI RIVER must still be UP at 91s");

        // At +659s: Athi River STILL UP
        const sweep659 = await DiscoveryHeartbeatService.sweepStaleMonitors({
            now: baseTime.add(659, "second").toDate(),
        });
        assert.strictEqual(sweep659.markedDown, 0, "ATHI RIVER must still be UP at 659s");

        // At +661s: Athi River MUST be marked DOWN
        const sweep661 = await DiscoveryHeartbeatService.sweepStaleMonitors({
            now: baseTime.add(661, "second").toDate(),
        });
        assert.strictEqual(sweep661.markedDown, 1, "ATHI RIVER must be marked DOWN at 661s");
        assert.deepStrictEqual(sweep661.monitorIds, [athi.monitorId]);

        const aBeat661 = await R.getRow(
            "SELECT status FROM heartbeat WHERE monitor_id = ? ORDER BY id DESC LIMIT 1",
            [athi.monitorId]
        );
        assert.strictEqual(Number(aBeat661.status), DOWN);
    });

    it("startup backfill lowers existing Brookside push monitor interval to 90 without lowering other regions", async () => {
        const nowIso = R.isoDateTime(dayjs.utc());
        const existingBrookside = await createDeployedOnu({
            ip: "172.16.11.88",
            mac: "AA:BB:CC:11:00:88",
            region: "Brookside",
            type: "push",
            interval: 660,
            lastSeenIso: nowIso,
        });
        const existingAthi = await createDeployedOnu({
            ip: "172.16.10.88",
            mac: "AA:BB:CC:10:00:88",
            region: "ATHI RIVER",
            type: "push",
            interval: 720,
            lastSeenIso: nowIso,
        });

        const res = await DiscoveryHeartbeatService.backfillDiscoveryDrivenMonitors();
        assert.ok(res.alignedIntervals >= 1);

        const bInterval = await R.getCell("SELECT interval FROM monitor WHERE id = ?", [existingBrookside.monitorId]);
        const aInterval = await R.getCell("SELECT interval FROM monitor WHERE id = ?", [existingAthi.monitorId]);
        assert.strictEqual(Number(bInterval), 90, "Existing Brookside push monitor must be adjusted to 90s on startup");
        assert.strictEqual(Number(aInterval), 720, "Other region push monitor interval must NOT be lowered");
    });

    it("MonitoringOverviewService & frontend monitoringHelpers apply per-region thresholds (90s Brookside, 660s others)", () => {
        const baseMs = Date.parse("2026-12-14T10:00:00.000Z");
        const baseIso = "2026-12-14 10:00:00";
        const assets = [
            {
                id: 1,
                warehouse_location: "Brookside",
                lifecycle_state: "deployed",
                current_monitor_id: 1,
                custom_json: JSON.stringify({ last_seen_at: baseIso }),
            },
            {
                id: 2,
                warehouse_location: "ATHI RIVER",
                lifecycle_state: "deployed",
                current_monitor_id: 2,
                custom_json: JSON.stringify({ last_seen_at: baseIso }),
            },
        ];

        // At +91s: only Brookside is stale in both backend & frontend helpers
        const staleAt91 = MonitoringOverviewService.computeStaleRegions(assets, { nowMs: baseMs + 91_000 });
        assert.deepStrictEqual(staleAt91.map((s) => s.region), ["Brookside"]);

        const feStaleAt91 = monitoringHelpers.computeStaleRegionsFromAssets(assets, { nowMs: baseMs + 91_000 });
        assert.deepStrictEqual(feStaleAt91.map((s) => s.region), ["Brookside"]);

        // Relative report time helper respects region
        assert.strictEqual(
            monitoringHelpers.formatRelativeReportTime(baseIso, { nowMs: baseMs + 89_000, region: "Brookside" }).stale,
            false
        );
        assert.strictEqual(
            monitoringHelpers.formatRelativeReportTime(baseIso, { nowMs: baseMs + 91_000, region: "Brookside" }).stale,
            true
        );
        assert.strictEqual(
            monitoringHelpers.formatRelativeReportTime(baseIso, { nowMs: baseMs + 91_000, region: "ATHI RIVER" }).stale,
            false
        );
        assert.strictEqual(
            monitoringHelpers.formatRelativeReportTime(baseIso, { nowMs: baseMs + 661_000, region: "ATHI RIVER" }).stale,
            true
        );
    });

    it("respects user-edited monitor.interval (never overwrites) and applies dynamic Settings immediately without restart", async () => {
        const baseTime = dayjs.utc("2026-12-14T12:00:00.000Z");
        const baseIso = R.isoDateTime(baseTime);

        // 1) User manually edited a Brookside push monitor's interval to 180s
        const customMon = await createDeployedOnu({
            ip: "172.16.11.77",
            mac: "AA:BB:CC:11:00:77",
            region: "Brookside",
            type: "push",
            interval: 180,
            lastSeenIso: baseIso,
        });
        const customAsset = await R.getRow("SELECT * FROM inventory_assets WHERE id = ?", [customMon.assetId]);

        // Discovery report & startup backfill MUST NOT overwrite user's 180s interval
        await DiscoveryHeartbeatService.recordOnuDiscoveryOnline(
            customAsset,
            { ip: "172.16.11.77", mac: "AA:BB:CC:11:00:77", region: "Brookside" },
            { now: baseTime.toDate() }
        );
        await DiscoveryHeartbeatService.backfillDiscoveryDrivenMonitors();

        const intervalAfter = await R.getCell("SELECT interval FROM monitor WHERE id = ?", [customMon.monitorId]);
        assert.strictEqual(Number(intervalAfter), 180, "User-edited monitor.interval must NOT be overwritten");

        // Sweep must follow this monitor's own 180s interval: 179s UP, 181s DOWN
        const sweep179 = await DiscoveryHeartbeatService.sweepStaleMonitors({
            now: baseTime.add(179, "second").toDate(),
        });
        assert.strictEqual(sweep179.monitorIds.includes(customMon.monitorId), false, "179s < 180s must stay UP");

        const sweep181 = await DiscoveryHeartbeatService.sweepStaleMonitors({
            now: baseTime.add(181, "second").toDate(),
        });
        assert.strictEqual(sweep181.monitorIds.includes(customMon.monitorId), true, "181s > 180s must mark DOWN");

        // 2) Dynamic Settings update takes effect immediately without restart
        await Settings.set("xnetStaleDefaultSeconds", 300, "general");
        await Settings.set("xnetStaleRegionOverrides", { Brookside: 120, "ATHI RIVER": 240 }, "general");

        assert.strictEqual(await DiscoveryHeartbeatService.getRegionStaleThresholdSeconds("Brookside"), 120);
        assert.strictEqual(await DiscoveryHeartbeatService.getRegionStaleThresholdSeconds("ATHI RIVER"), 240);
        assert.strictEqual(await DiscoveryHeartbeatService.getRegionStaleThresholdSeconds("KAWANGWARE"), 300);

        const overview = await MonitoringOverviewService.getOverview({ nowMs: baseTime.valueOf() });
        assert.strictEqual(overview.staleConfig.defaultSeconds, 300);
        assert.strictEqual(overview.staleConfig.regionOverrides.Brookside, 120);
        assert.strictEqual(overview.staleConfig.regionOverrides["ATHI RIVER"], 240);

        // Frontend helper honors dynamic staleConfig
        assert.strictEqual(
            monitoringHelpers.getRegionStaleThresholdMs("ATHI RIVER", overview.staleConfig),
            240_000
        );
        assert.strictEqual(
            monitoringHelpers.getRegionStaleThresholdMs("KAWANGWARE", overview.staleConfig),
            300_000
        );
    });
});
