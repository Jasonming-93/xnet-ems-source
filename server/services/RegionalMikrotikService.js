/**
 * RegionalMikrotikService.js
 * ============================================================
 * X-NET EMS — Per-Region MikroTik Root Node & Admin-Only Remote Access Service
 *
 * Responsibilities:
 *   1. CRUD for per-region MikroTik root nodes (`regional_mikrotik_roots`):
 *      region, name, coordinates (lat/lng), WinBox address, WebFig URL.
 *   2. Links each root node to an internal `manual` + `router` monitor (with `monitor_assets`
 *      coordinates & district, plus region tag) so the topology map & upstream selector can draw
 *      MikroTik -> ONU -> ONU chains cleanly.
 *   3. SECURITY BOUNDARY:
 *      - `winbox_addr` and `webfig_url` are NEVER stored on `monitor.url`, `monitor.hostname`,
 *        or `monitor_assets`.
 *      - Root monitors are NOT added to public status page groups.
 *      - `Monitor.toPublicJSON()` NEVER reads `regional_mikrotik_roots`.
 *   4. Idempotent startup seed for ATHI RIVER (XNET3-Mikrotik).
 */

const { R } = require("redbean-node");
const dayjs = require("dayjs");
const { log, UP } = require("../../src/util");
const RegionTagService = require("./RegionTagService");

const DEFAULT_SEEDS = [
    {
        region: "ATHI RIVER",
        name: "XNET3-Mikrotik",
        latitude: -1.432803,
        longitude: 36.980792,
        winbox_addr: "mikrotik.ispledger.com:19179",
        webfig_url: "http://mikrotik.ispledger.com:19180",
    },
];

function parseCoord(val, kind) {
    if (val === null || val === undefined || val === "") {
        return null;
    }
    const num = Number(val);
    if (!Number.isFinite(num)) {
        throw new Error(`Invalid ${kind}: must be a finite number`);
    }
    if (kind === "latitude" && (num < -90 || num > 90)) {
        throw new Error("Invalid latitude: must be between -90 and 90");
    }
    if (kind === "longitude" && (num < -180 || num > 180)) {
        throw new Error("Invalid longitude: must be between -180 and 180");
    }
    return num;
}

function normalizeWinbox(val) {
    if (val === null || val === undefined) {
        return null;
    }
    const trimmed = String(val).trim();
    if (!trimmed) {
        return null;
    }
    if (/\s/.test(trimmed)) {
        throw new Error("Invalid WinBox address: whitespace is not allowed");
    }
    if (trimmed.length > 255) {
        throw new Error("Invalid WinBox address: too long");
    }
    return trimmed;
}

function normalizeWebfig(val) {
    if (val === null || val === undefined) {
        return null;
    }
    const trimmed = String(val).trim();
    if (!trimmed) {
        return null;
    }
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
    try {
        const parsed = new URL(withProto);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            throw new Error("Unsupported protocol");
        }
    } catch {
        throw new Error("Invalid WebFig URL: must be a valid http(s) URL");
    }
    if (withProto.length > 500) {
        throw new Error("Invalid WebFig URL: too long");
    }
    return withProto;
}

function formatRootRow(row) {
    if (!row) {
        return null;
    }
    return {
        id: Number(row.id),
        region: String(row.region || "").trim(),
        name: String(row.name || "").trim(),
        latitude: row.latitude != null ? Number(row.latitude) : null,
        longitude: row.longitude != null ? Number(row.longitude) : null,
        winbox_addr: row.winbox_addr || null,
        webfig_url: row.webfig_url || null,
        monitor_id: row.monitor_id != null ? Number(row.monitor_id) : null,
        created_at: row.created_at || null,
        updated_at: row.updated_at || null,
    };
}

class RegionalMikrotikService {
    static async ensureTableExists() {
        const knex = R.knex;
        const hasTable = await knex.schema.hasTable("regional_mikrotik_roots");
        if (!hasTable) {
            await knex.schema.createTable("regional_mikrotik_roots", function (table) {
                table.increments("id");
                table.string("region", 128).notNullable().unique();
                table.string("name", 150).notNullable();
                table.double("latitude").nullable();
                table.double("longitude").nullable();
                table.string("winbox_addr", 255).nullable();
                table.string("webfig_url", 500).nullable();
                table.integer("monitor_id").unsigned().nullable();
                table.timestamp("created_at").defaultTo(knex.fn.now());
                table.timestamp("updated_at").defaultTo(knex.fn.now());
                table.index(["monitor_id"], "idx_regional_mikrotik_monitor_id");
            });
        }
    }

    static async _resolveOwnerUserId(preferredUserId = null) {
        if (preferredUserId != null && Number.isFinite(Number(preferredUserId))) {
            return Number(preferredUserId);
        }
        const row = await R.getRow("SELECT id FROM user ORDER BY id ASC LIMIT 1");
        return row?.id ? Number(row.id) : null;
    }

    /**
     * Ensure a regional MikroTik root has an internal `manual` + `router` monitor
     * (strictly without winbox/webfig URLs on monitor table, and NOT added to public status pages).
     * @param {object} root
     * @param {number|null} userId
     * @returns {Promise<number|null>} linked monitor ID
     */
    static async ensureMonitorForRoot(root, userId = null) {
        const ownerId = await RegionalMikrotikService._resolveOwnerUserId(userId);
        if (!ownerId) {
            return root.monitor_id ? Number(root.monitor_id) : null;
        }

        let monitorId = root.monitor_id ? Number(root.monitor_id) : null;
        let existingMonitor = null;
        if (monitorId) {
            existingMonitor = await R.getRow("SELECT id, name, type, parent FROM monitor WHERE id = ?", [monitorId]);
            if (!existingMonitor) {
                monitorId = null;
            }
        }

        // Ensure a region Group Monitor exists so the region always shows in sidebar/lists
        // even with 0 ONUs, and later discovered/deployed ONUs in this region join the same group.
        let regionGroupId = null;
        if (root.region) {
            const existingGroup = await R.getRow(
                "SELECT id FROM monitor WHERE type = 'group' AND LOWER(name) = LOWER(?) ORDER BY id ASC LIMIT 1",
                [root.region]
            );
            if (existingGroup?.id) {
                regionGroupId = Number(existingGroup.id);
            } else {
                await R.exec(
                    `INSERT INTO monitor
                     (name, active, user_id, interval, url, type, weight, maxretries, retry_interval, timeout, resend_interval, accepted_statuscodes_json)
                     VALUES (?, 1, ?, 60, NULL, 'group', 2000, 0, 60, 10, 0, '["200-299"]')`,
                    [root.region, ownerId]
                );
                const createdGroup = await R.getRow(
                    "SELECT id FROM monitor WHERE type = 'group' AND LOWER(name) = LOWER(?) ORDER BY id DESC LIMIT 1",
                    [root.region]
                );
                regionGroupId = createdGroup?.id ? Number(createdGroup.id) : null;
            }
        }

        if (!existingMonitor) {
            // Create manual router monitor (NO winbox/webfig stored on monitor table!)
            await R.exec(
                `INSERT INTO monitor
                 (name, active, user_id, interval, url, type, weight, parent, hostname, maxretries, retry_interval, timeout, resend_interval, manual_status, accepted_statuscodes_json)
                 VALUES (?, 1, ?, 60, NULL, 'manual', 2000, ?, NULL, 0, 60, 10, 0, 1, '["200-299"]')`,
                [root.name, ownerId, regionGroupId]
            );
            const row = await R.getRow(
                "SELECT id FROM monitor WHERE user_id = ? AND name = ? AND type = 'manual' ORDER BY id DESC LIMIT 1",
                [ownerId, root.name]
            );
            monitorId = row?.id ? Number(row.id) : null;

            if (monitorId) {
                await R.exec(
                    "UPDATE regional_mikrotik_roots SET monitor_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                    [monitorId, root.id]
                );

                // Write an initial UP heartbeat so the root marker renders green on the topology map
                try {
                    const nowUtc = dayjs.utc().format("YYYY-MM-DD HH:mm:ss.SSS");
                    await R.exec(
                        `INSERT INTO heartbeat (monitor_id, status, msg, time, important, duration, retries)
                         VALUES (?, ?, ?, ?, 1, 0, 0)`,
                        [monitorId, UP, "Regional MikroTik Root", nowUtc]
                    );
                } catch (hbErr) {
                    log.debug("mikrotik", `Initial heartbeat skipped for monitor ${monitorId}: ${hbErr.message}`);
                }
            }
        } else {
            // Keep monitor name & parent region group in sync, NEVER writing winbox/webfig into monitor columns
            await R.exec(
                "UPDATE monitor SET name = ?, parent = ?, url = NULL, hostname = NULL WHERE id = ?",
                [root.name, regionGroupId, monitorId]
            );
        }

        if (monitorId) {
            // Sync monitor_assets (role='router', lat, lng, district=region)
            const existingAsset = await R.getRow(
                "SELECT monitor_id FROM monitor_assets WHERE monitor_id = ?",
                [monitorId]
            );
            if (existingAsset) {
                await R.exec(
                    `UPDATE monitor_assets
                     SET role = 'router', lat = ?, lng = ?, district = ?
                     WHERE monitor_id = ?`,
                    [root.latitude, root.longitude, root.region, monitorId]
                );
            } else {
                await R.exec(
                    `INSERT INTO monitor_assets (monitor_id, role, lat, lng, district, cables)
                     VALUES (?, 'router', ?, ?, ?, '{}')`,
                    [monitorId, root.latitude, root.longitude, root.region]
                );
            }

            // Attach region auto-tag so region filtering works consistently
            try {
                const regionTag = await RegionTagService.ensureRegionTag(root.region);
                if (regionTag?.id) {
                    const hasTag = await R.getRow(
                        "SELECT id FROM monitor_tag WHERE monitor_id = ? AND tag_id = ?",
                        [monitorId, regionTag.id]
                    );
                    if (!hasTag) {
                        await R.exec(
                            "INSERT INTO monitor_tag (monitor_id, tag_id, value) VALUES (?, ?, '')",
                            [monitorId, regionTag.id]
                        );
                    }
                }
            } catch (tagErr) {
                log.debug("mikrotik", `Region tag sync skipped for monitor ${monitorId}: ${tagErr.message}`);
            }

            // Ensure default status page has a group for this MikroTik region (even with 0 ONUs)
            try {
                const StatusPageService = require("./StatusPageService");
                await StatusPageService.ensureRegionGroupOnDefaultStatusPage(root.region);
            } catch (spErr) {
                log.debug("mikrotik", `Status page region group ensure skipped for ${root.region}: ${spErr.message}`);
            }
        }

        return monitorId;
    }

    /**
     * Idempotent startup seed for ATHI RIVER (XNET3-Mikrotik).
     * Never overwrites existing admin edits if the region already exists.
     * @param {object} [opts]
     * @param {number|null} [opts.userId]
     * @returns {Promise<{ seeded: number, ensuredMonitors: number }>}
     */
    static async ensureDefaultSeeds({ userId = null } = {}) {
        await RegionalMikrotikService.ensureTableExists();
        let seeded = 0;
        let ensuredMonitors = 0;

        for (const seed of DEFAULT_SEEDS) {
            let existing = await R.getRow(
                "SELECT * FROM regional_mikrotik_roots WHERE LOWER(region) = LOWER(?)",
                [seed.region]
            );

            if (!existing) {
                await R.exec(
                    `INSERT INTO regional_mikrotik_roots
                     (region, name, latitude, longitude, winbox_addr, webfig_url, monitor_id)
                     VALUES (?, ?, ?, ?, ?, ?, NULL)`,
                    [
                        seed.region,
                        seed.name,
                        seed.latitude,
                        seed.longitude,
                        seed.winbox_addr,
                        seed.webfig_url,
                    ]
                );
                existing = await R.getRow(
                    "SELECT * FROM regional_mikrotik_roots WHERE LOWER(region) = LOWER(?)",
                    [seed.region]
                );
                seeded += 1;
            }

            if (existing) {
                const prevMonitorId = existing.monitor_id ? Number(existing.monitor_id) : null;
                const linkedId = await RegionalMikrotikService.ensureMonitorForRoot(formatRootRow(existing), userId);
                if (linkedId && linkedId !== prevMonitorId) {
                    ensuredMonitors += 1;
                }
            }
        }

        return { seeded, ensuredMonitors };
    }

    /**
     * List all regional MikroTik roots (admin-only).
     * Also ensures monitors exist for any seeded rows created before initial admin setup.
     * @param {object} [opts]
     * @param {number|null} [opts.ensureMonitorsForUserId]
     * @returns {Promise<{ list: Array<object>, createdMonitorIds: Array<number> }>}
     */
    static async listRoots({ ensureMonitorsForUserId = null } = {}) {
        await RegionalMikrotikService.ensureTableExists();
        const rows = await R.getAll("SELECT * FROM regional_mikrotik_roots ORDER BY region ASC");
        const createdMonitorIds = [];
        const list = [];

        for (const row of rows) {
            const formatted = formatRootRow(row);
            if (ensureMonitorsForUserId && !formatted.monitor_id) {
                const linkedId = await RegionalMikrotikService.ensureMonitorForRoot(formatted, ensureMonitorsForUserId);
                if (linkedId) {
                    formatted.monitor_id = linkedId;
                    createdMonitorIds.push(linkedId);
                }
            }
            list.push(formatted);
        }

        return { list, createdMonitorIds };
    }

    /**
     * Create or update a regional MikroTik root (by id or unique region).
     * @param {object} data
     * @param {number|null} userId
     * @returns {Promise<{ root: object, monitorId: number|null, isNew: boolean }>}
     */
    static async upsertRoot(data, userId = null) {
        await RegionalMikrotikService.ensureTableExists();

        const region = String(data?.region || "").trim();
        const name = String(data?.name || "").trim();
        if (!region) {
            throw new Error("Region is required");
        }
        if (!name) {
            throw new Error("MikroTik name is required");
        }

        const latitude = parseCoord(data?.latitude, "latitude");
        const longitude = parseCoord(data?.longitude, "longitude");
        if ((latitude === null) !== (longitude === null)) {
            throw new Error("Please provide both latitude and longitude, or leave both empty");
        }

        const winbox_addr = normalizeWinbox(data?.winbox_addr);
        const webfig_url = normalizeWebfig(data?.webfig_url);

        let existing = null;
        if (data?.id) {
            existing = await R.getRow("SELECT * FROM regional_mikrotik_roots WHERE id = ?", [Number(data.id)]);
        }
        if (!existing) {
            existing = await R.getRow(
                "SELECT * FROM regional_mikrotik_roots WHERE LOWER(region) = LOWER(?)",
                [region]
            );
        }

        // Prevent renaming region into a duplicate existing region
        if (existing && existing.region.toLowerCase() !== region.toLowerCase()) {
            const conflict = await R.getRow(
                "SELECT id FROM regional_mikrotik_roots WHERE LOWER(region) = LOWER(?) AND id != ?",
                [region, existing.id]
            );
            if (conflict) {
                throw new Error(`Region '${region}' already has a MikroTik root configured`);
            }
        }

        let isNew = false;
        let rootId;
        if (existing) {
            await R.exec(
                `UPDATE regional_mikrotik_roots
                 SET region = ?, name = ?, latitude = ?, longitude = ?, winbox_addr = ?, webfig_url = ?, updated_at = CURRENT_TIMESTAMP
                 WHERE id = ?`,
                [region, name, latitude, longitude, winbox_addr, webfig_url, existing.id]
            );
            rootId = Number(existing.id);
        } else {
            await R.exec(
                `INSERT INTO regional_mikrotik_roots
                 (region, name, latitude, longitude, winbox_addr, webfig_url, monitor_id)
                 VALUES (?, ?, ?, ?, ?, ?, NULL)`,
                [region, name, latitude, longitude, winbox_addr, webfig_url]
            );
            const inserted = await R.getRow(
                "SELECT id FROM regional_mikrotik_roots WHERE LOWER(region) = LOWER(?)",
                [region]
            );
            rootId = Number(inserted.id);
            isNew = true;
        }

        const savedRow = await R.getRow("SELECT * FROM regional_mikrotik_roots WHERE id = ?", [rootId]);
        const formatted = formatRootRow(savedRow);
        const monitorId = await RegionalMikrotikService.ensureMonitorForRoot(formatted, userId);
        formatted.monitor_id = monitorId;

        return { root: formatted, monitorId, isNew };
    }

    /**
     * Delete a regional MikroTik root and its linked manual router monitor (if any).
     * @param {number} id
     * @returns {Promise<{ deletedId: number, deletedMonitorId: number|null }>}
     */
    static async deleteRoot(id) {
        await RegionalMikrotikService.ensureTableExists();
        const existing = await R.getRow("SELECT * FROM regional_mikrotik_roots WHERE id = ?", [Number(id)]);
        if (!existing) {
            throw new Error("Regional MikroTik root not found");
        }

        const monitorId = existing.monitor_id ? Number(existing.monitor_id) : null;
        await R.exec("DELETE FROM regional_mikrotik_roots WHERE id = ?", [Number(id)]);

        let deletedMonitorId = null;
        if (monitorId) {
            const mon = await R.getRow("SELECT id, type FROM monitor WHERE id = ?", [monitorId]);
            if (mon && mon.type === "manual") {
                await R.exec("DELETE FROM monitor_assets WHERE monitor_id = ?", [monitorId]).catch(() => {});
                await R.exec("DELETE FROM monitor_tag WHERE monitor_id = ?", [monitorId]).catch(() => {});
                await R.exec("DELETE FROM heartbeat WHERE monitor_id = ?", [monitorId]).catch(() => {});
                await R.exec("DELETE FROM monitor WHERE id = ?", [monitorId]);
                deletedMonitorId = monitorId;
            }
        }

        return { deletedId: Number(id), deletedMonitorId };
    }
}

RegionalMikrotikService.DEFAULT_SEEDS = DEFAULT_SEEDS;
RegionalMikrotikService.normalizeWinbox = normalizeWinbox;
RegionalMikrotikService.normalizeWebfig = normalizeWebfig;

module.exports = RegionalMikrotikService;
