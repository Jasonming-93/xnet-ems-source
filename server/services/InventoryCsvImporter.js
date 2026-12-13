/**
 * InventoryCsvImporter.js
 * ============================================================
 * X-NET EMS — Inventory Assets CSV Bulk Importer
 *
 * Implements the bulk CSV import workflow documented in docs/USER_MANUAL.md §5.1:
 *   Template columns:
 *     asset_code,mac_address,serial_number,vendor,device_model,last_known_ip
 *   Optional extra columns:
 *     device_type,monitor_type,warehouse_location,latitude,longitude,purchase_date,warranty_expiry,notes
 *
 *   1. Dry-Run pre-validation (no DB writes; reports valid, duplicate MAC/SN, and error rows)
 *   2. Pre-import SQLite backup into data/asset_backups/ (atomic VACUUM INTO for WAL safety)
 *   3. Transactional batch insert into inventory_assets (skipping duplicate MAC/SN) + audit log
 */

const fs = require("fs");
const path = require("path");
const { R } = require("redbean-node");
const Database = require("../database");
const { log } = require("../../src/util");
const RegionTagService = require("./RegionTagService");

const MAX_CSV_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_CSV_ROWS = 5000;
const PREVIEW_LIMIT = 200;

const KNOWN_COLUMNS = new Set([
    "asset_code",
    "mac_address",
    "serial_number",
    "vendor",
    "device_model",
    "last_known_ip",
    // Optional extended columns
    "device_type",
    "device_role",
    "monitor_type",
    "warehouse_location",
    "latitude",
    "longitude",
    "purchase_date",
    "warranty_expiry",
    "notes",
]);

const ALLOWED_MONITOR_TYPES = new Set(["ping", "http", "port", "tcp", "dns", "snmp", "manual"]);

const MAC_REGEX = /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Normalize MAC address to uppercase colon-separated format (AA:BB:CC:DD:EE:FF).
 * @param {string|null|undefined} mac
 * @returns {string|null}
 */
function normalizeMac(mac) {
    if (mac === null || mac === undefined) {
        return null;
    }
    const trimmed = String(mac).trim();
    if (!trimmed) {
        return null;
    }
    return trimmed.toUpperCase().replace(/-/g, ":");
}

/**
 * Normalize serial number for case-insensitive duplicate matching while keeping trimmed value.
 * @param {string|null|undefined} sn
 * @returns {{ raw: string|null, key: string|null }}
 */
function normalizeSn(sn) {
    if (sn === null || sn === undefined) {
        return { raw: null, key: null };
    }
    const trimmed = String(sn).trim();
    if (!trimmed) {
        return { raw: null, key: null };
    }
    return { raw: trimmed, key: trimmed.toUpperCase() };
}

/**
 * Validate last_known_ip (IPv4, IPv6, hostname, or http/https URL; rejects whitespace & unsafe schemes).
 * @param {string} val
 * @returns {boolean}
 */
function isValidHostOrIp(val) {
    if (!val) {
        return true;
    }
    if (/\s/.test(val)) {
        return false;
    }
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(val)) {
        try {
            const parsed = new URL(val);
            return (parsed.protocol === "http:" || parsed.protocol === "https:") && Boolean(parsed.host);
        } catch {
            return false;
        }
    }
    // Disallow non-http schemes like javascript: or data:
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(val) && !/^[0-9a-fA-F:]+$/.test(val)) {
        // Allow host:port (e.g., 192.168.1.10:8080 or router.local:443)
        if (!/^[a-zA-Z0-9.-]+:\d{1,5}$/.test(val)) {
            return false;
        }
    }
    return val.length <= 255;
}

/**
 * RFC 4180 CSV parser supporting UTF-8 BOM, CRLF/LF, quoted fields, and escaped quotes ("").
 * Returns an array of `{ lineNumber, fields }` skipping completely empty lines.
 *
 * @param {string} csvText
 * @returns {Array<{ lineNumber: number, fields: string[] }>}
 */
function parseCsvRecords(csvText) {
    if (typeof csvText !== "string") {
        throw new Error("CSV content must be a string.");
    }
    if (Buffer.byteLength(csvText, "utf8") > MAX_CSV_BYTES) {
        throw new Error(`CSV file exceeds maximum allowed size (${MAX_CSV_BYTES / (1024 * 1024)} MB).`);
    }

    // Strip UTF-8 BOM if present
    const text = csvText.charCodeAt(0) === 0xFEFF ? csvText.slice(1) : csvText;

    const records = [];
    let currentField = "";
    let currentRow = [];
    let inQuotes = false;
    let currentLine = 1;
    let rowStartLine = 1;

    for (let i = 0; i < text.length; i++) {
        const ch = text[i];

        if (inQuotes) {
            if (ch === "\"") {
                if (text[i + 1] === "\"") {
                    currentField += "\"";
                    i++;
                } else {
                    inQuotes = false;
                }
            } else {
                if (ch === "\n") {
                    currentLine++;
                } else if (ch === "\r") {
                    currentLine++;
                    if (text[i + 1] === "\n") {
                        i++;
                    }
                    currentField += "\n";
                    continue;
                }
                currentField += ch;
            }
        } else {
            if (ch === "\"") {
                if (currentField.length === 0) {
                    inQuotes = true;
                } else {
                    currentField += ch;
                }
            } else if (ch === ",") {
                currentRow.push(currentField);
                currentField = "";
            } else if (ch === "\r" || ch === "\n") {
                currentRow.push(currentField);
                if (currentRow.some((cell) => cell.trim() !== "")) {
                    records.push({ lineNumber: rowStartLine, fields: currentRow });
                }
                currentRow = [];
                currentField = "";
                if (ch === "\r" && text[i + 1] === "\n") {
                    i++;
                }
                currentLine++;
                rowStartLine = currentLine;
            } else {
                currentField += ch;
            }
        }
    }

    if (inQuotes) {
        throw new Error(`Malformed CSV: unclosed quote starting near line ${rowStartLine}.`);
    }

    if (currentField.length > 0 || currentRow.length > 0) {
        currentRow.push(currentField);
        if (currentRow.some((cell) => cell.trim() !== "")) {
            records.push({ lineNumber: rowStartLine, fields: currentRow });
        }
    }

    return records;
}

/**
 * Create a safe pre-import SQLite backup in data/asset_backups/.
 * Uses SQLite's atomic VACUUM INTO (WAL-safe) with a checkpointed copy fallback.
 *
 * @returns {Promise<string|null>} Backup filename (basename) or null if skipped/non-SQLite
 */
async function createPreImportBackup() {
    if (!Database.dbConfig || Database.dbConfig.type !== "sqlite") {
        return null;
    }

    const dbPath = Database.sqlitePath;
    if (!dbPath || !fs.existsSync(dbPath)) {
        return null;
    }

    const backupDir = path.join(Database.dataDir, "asset_backups");
    if (!fs.existsSync(backupDir)) {
        fs.mkdirSync(backupDir, { recursive: true });
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const filename = `kuma_db_before_import_${timestamp}.db`;
    const backupPath = path.join(backupDir, filename);

    try {
        await R.knex.raw("VACUUM INTO ?", [backupPath]);
        log.info("inventory", `[CSV Import] Created atomic SQLite pre-import backup: ${backupPath}`);
        return filename;
    } catch (vacuumErr) {
        log.warn("inventory", `[CSV Import] VACUUM INTO failed (${vacuumErr.message}), attempting checkpointed copy fallback.`);
        try {
            await R.knex.raw("PRAGMA wal_checkpoint(PASSIVE)");
            await fs.promises.copyFile(dbPath, backupPath);
            log.info("inventory", `[CSV Import] Created fallback SQLite pre-import backup: ${backupPath}`);
            return filename;
        } catch (copyErr) {
            log.error("inventory", `[CSV Import] Pre-import backup failed: ${copyErr.message}`);
            return null;
        }
    }
}

/**
 * Parse and validate CSV rows against existing inventory_assets MAC/SN records.
 *
 * @param {string} csvText
 * @param {Array<object>} existingAssets
 * @returns {object}
 */
function analyzeCsv(csvText, existingAssets) {
    const records = parseCsvRecords(csvText);
    if (records.length === 0) {
        throw new Error("CSV content is empty.");
    }

    const headerRecord = records[0];
    const headers = headerRecord.fields.map((h) => h.trim().toLowerCase());
    const recognizedHeaders = headers.filter((h) => KNOWN_COLUMNS.has(h));

    if (recognizedHeaders.length === 0) {
        throw new Error(
            "Invalid CSV header. Expected columns such as: asset_code,mac_address,serial_number,vendor,device_model,last_known_ip"
        );
    }

    const dataRecords = records.slice(1);
    if (dataRecords.length === 0) {
        throw new Error("CSV contains only headers and no data rows.");
    }
    if (dataRecords.length > MAX_CSV_ROWS) {
        throw new Error(`CSV exceeds maximum allowed row count (${MAX_CSV_ROWS} rows).`);
    }

    // Build lookup indexes of existing DB MAC & SN values
    const seenMacs = new Map();
    const seenSns = new Map();
    for (const existing of existingAssets) {
        const normMac = normalizeMac(existing.mac_address);
        if (normMac && !seenMacs.has(normMac)) {
            seenMacs.set(normMac, {
                source: "db",
                assetId: existing.id,
                assetCode: existing.asset_code || null,
            });
        }
        const { key: snKey } = normalizeSn(existing.serial_number);
        if (snKey && !seenSns.has(snKey)) {
            seenSns.set(snKey, {
                source: "db",
                assetId: existing.id,
                assetCode: existing.asset_code || null,
            });
        }
    }

    const validRows = [];
    const duplicateRows = [];
    const errorRows = [];
    const preview = [];

    for (const rec of dataRecords) {
        const rowNumber = rec.lineNumber;
        const rawObj = {};
        for (let i = 0; i < headers.length; i++) {
            const key = headers[i];
            if (key) {
                rawObj[key] = (rec.fields[i] ?? "").trim();
            }
        }

        const assetCode = rawObj.asset_code || null;
        const rawMac = rawObj.mac_address || "";
        const normMac = normalizeMac(rawMac);
        const { raw: serialNumber, key: snKey } = normalizeSn(rawObj.serial_number);
        const vendor = rawObj.vendor || null;
        const deviceModel = rawObj.device_model || null;
        const lastKnownIp = rawObj.last_known_ip || null;
        const deviceType = rawObj.device_type || rawObj.device_role || null;
        const warehouseLocation = rawObj.warehouse_location || null;
        const rawLatitude = rawObj.latitude || "";
        const rawLongitude = rawObj.longitude || "";
        const purchaseDate = rawObj.purchase_date || null;
        const warrantyExpiry = rawObj.warranty_expiry || null;
        const notes = rawObj.notes || null;
        const rawMonitorType = (rawObj.monitor_type || "").toLowerCase();

        const rowErrors = [];

        // Check extra unexpected columns beyond header length
        if (rec.fields.length > headers.length) {
            const trailingNonEmpty = rec.fields.slice(headers.length).some((c) => c.trim() !== "");
            if (trailingNonEmpty) {
                rowErrors.push(`Column count mismatch: expected ${headers.length}, got ${rec.fields.length}`);
            }
        }

        // At least one identifying field (asset_code or mac_address or serial_number) is required
        if (!assetCode && !normMac && !serialNumber) {
            rowErrors.push("Missing required identifier: provide at least asset_code, mac_address, or serial_number");
        }

        // Strict MAC format validation when provided
        if (normMac && !MAC_REGEX.test(normMac)) {
            rowErrors.push(`Invalid MAC address format: "${rawMac}" (expected AA:BB:CC:DD:EE:FF)`);
        }

        // Validate last_known_ip when provided
        if (lastKnownIp && !isValidHostOrIp(lastKnownIp)) {
            rowErrors.push(`Invalid last_known_ip value: "${lastKnownIp}"`);
        }

        // Validate optional monitor_type
        if (rawMonitorType && !ALLOWED_MONITOR_TYPES.has(rawMonitorType)) {
            rowErrors.push(`Invalid monitor_type: "${rawObj.monitor_type}"`);
        }

        // Validate optional dates
        if (purchaseDate && !DATE_REGEX.test(purchaseDate)) {
            rowErrors.push(`Invalid purchase_date format: "${purchaseDate}" (expected YYYY-MM-DD)`);
        }
        if (warrantyExpiry && !DATE_REGEX.test(warrantyExpiry)) {
            rowErrors.push(`Invalid warranty_expiry format: "${warrantyExpiry}" (expected YYYY-MM-DD)`);
        }

        // Validate optional latitude / longitude coordinates
        let parsedLat = null;
        let parsedLng = null;
        if ((rawLatitude && !rawLongitude) || (!rawLatitude && rawLongitude)) {
            rowErrors.push("Both latitude and longitude must be provided together");
        }
        if (rawLatitude) {
            const numLat = Number(rawLatitude);
            if (!Number.isFinite(numLat) || numLat < -90 || numLat > 90) {
                rowErrors.push(`Invalid latitude: "${rawLatitude}" (must be between -90 and 90)`);
            } else {
                parsedLat = numLat;
            }
        }
        if (rawLongitude) {
            const numLng = Number(rawLongitude);
            if (!Number.isFinite(numLng) || numLng < -180 || numLng > 180) {
                rowErrors.push(`Invalid longitude: "${rawLongitude}" (must be between -180 and 180)`);
            } else {
                parsedLng = numLng;
            }
        }

        const normalizedData = {
            asset_code: assetCode,
            mac_address: normMac,
            serial_number: serialNumber,
            vendor,
            device_model: deviceModel,
            last_known_ip: lastKnownIp,
            device_type: deviceType,
            monitor_type: rawMonitorType || (lastKnownIp && /^https?:\/\//i.test(lastKnownIp) ? "http" : "ping"),
            warehouse_location: warehouseLocation,
            latitude: parsedLat,
            longitude: parsedLng,
            purchase_date: purchaseDate,
            warranty_expiry: warrantyExpiry,
            notes,
        };

        if (rowErrors.length > 0) {
            const entry = {
                rowNumber,
                status: "error",
                asset_code: assetCode || "",
                mac_address: rawMac,
                serial_number: serialNumber || "",
                vendor: vendor || "",
                device_model: deviceModel || "",
                last_known_ip: lastKnownIp || "",
                reasons: rowErrors,
            };
            errorRows.push(entry);
            if (preview.length < PREVIEW_LIMIT) {
                preview.push(entry);
            }
            continue;
        }

        // Check duplicate MAC / SN against DB and earlier rows in this CSV
        const dupReasons = [];
        if (normMac && seenMacs.has(normMac)) {
            const conflict = seenMacs.get(normMac);
            dupReasons.push(
                conflict.source === "db"
                    ? `Duplicate MAC ${normMac} (already exists in inventory${conflict.assetCode ? `: ${conflict.assetCode}` : ` #${conflict.assetId}`})`
                    : `Duplicate MAC ${normMac} (duplicated with CSV line ${conflict.rowNumber})`
            );
        }
        if (snKey && seenSns.has(snKey)) {
            const conflict = seenSns.get(snKey);
            dupReasons.push(
                conflict.source === "db"
                    ? `Duplicate SN ${serialNumber} (already exists in inventory${conflict.assetCode ? `: ${conflict.assetCode}` : ` #${conflict.assetId}`})`
                    : `Duplicate SN ${serialNumber} (duplicated with CSV line ${conflict.rowNumber})`
            );
        }

        if (dupReasons.length > 0) {
            const entry = {
                rowNumber,
                status: "duplicate",
                asset_code: assetCode || "",
                mac_address: normMac || "",
                serial_number: serialNumber || "",
                vendor: vendor || "",
                device_model: deviceModel || "",
                last_known_ip: lastKnownIp || "",
                reasons: dupReasons,
            };
            duplicateRows.push(entry);
            if (preview.length < PREVIEW_LIMIT) {
                preview.push(entry);
            }
            continue;
        }

        // Valid and unique — register in seen maps to catch intra-CSV duplicates in subsequent rows
        if (normMac) {
            seenMacs.set(normMac, { source: "csv", rowNumber });
        }
        if (snKey) {
            seenSns.set(snKey, { source: "csv", rowNumber });
        }

        validRows.push({ rowNumber, data: normalizedData });
        if (preview.length < PREVIEW_LIMIT) {
            preview.push({
                rowNumber,
                status: "valid",
                asset_code: assetCode || "",
                mac_address: normMac || "",
                serial_number: serialNumber || "",
                vendor: vendor || "",
                device_model: deviceModel || "",
                last_known_ip: lastKnownIp || "",
                reasons: [],
            });
        }
    }

    return {
        headers,
        totalRows: dataRecords.length,
        validRows,
        duplicateRows,
        errorRows,
        preview,
        previewTruncated: dataRecords.length > PREVIEW_LIMIT,
    };
}

class InventoryCsvImporter {
    /**
     * Validate (dryRun=true) or execute (dryRun=false) a CSV bulk import into inventory_assets.
     *
     * @param {string} csvText
     * @param {object} [options]
     * @param {boolean} [options.dryRun=true]
     * @param {string|null} [options.operator=null]
     * @param {string|null} [options.ip=null]
     * @returns {Promise<object>}
     */
    static async importCsv(csvText, options = {}) {
        const dryRun = options.dryRun !== undefined ? Boolean(options.dryRun) : true;
        const operator = options.operator || "system";
        const ip = options.ip || null;

        if (dryRun) {
            const existingAssets = await R.knex("inventory_assets")
                .select("id", "asset_code", "mac_address", "serial_number")
                .whereNotNull("mac_address")
                .orWhereNotNull("serial_number");

            const analysis = analyzeCsv(csvText, existingAssets);

            return {
                dryRun: true,
                headers: analysis.headers,
                totalRows: analysis.totalRows,
                validCount: analysis.validRows.length,
                duplicateCount: analysis.duplicateRows.length,
                errorCount: analysis.errorRows.length,
                preview: analysis.preview,
                previewTruncated: analysis.previewTruncated,
                duplicates: analysis.duplicateRows,
                errors: analysis.errorRows,
            };
        }

        // Execute mode: pre-check before backup so empty/0-valid imports don't create unnecessary backups
        const preCheckExisting = await R.knex("inventory_assets")
            .select("id", "asset_code", "mac_address", "serial_number")
            .whereNotNull("mac_address")
            .orWhereNotNull("serial_number");
        const preAnalysis = analyzeCsv(csvText, preCheckExisting);

        if (preAnalysis.validRows.length === 0) {
            return {
                dryRun: false,
                headers: preAnalysis.headers,
                totalRows: preAnalysis.totalRows,
                importedCount: 0,
                skippedCount: preAnalysis.duplicateRows.length,
                errorCount: preAnalysis.errorRows.length,
                backupFile: null,
                imported: [],
                duplicates: preAnalysis.duplicateRows,
                errors: preAnalysis.errorRows,
            };
        }

        // Step 2 (Manual §5.1): Create safe pre-import SQLite backup
        const backupFile = await createPreImportBackup();

        // Step 3: Re-validate & insert atomically inside a transaction
        const imported = [];
        let finalAnalysis = preAnalysis;

        await R.knex.transaction(async (trx) => {
            const existingInTrx = await trx("inventory_assets")
                .select("id", "asset_code", "mac_address", "serial_number")
                .whereNotNull("mac_address")
                .orWhereNotNull("serial_number");

            finalAnalysis = analyzeCsv(csvText, existingInTrx);
            const now = R.isoDateTime();

            for (const item of finalAnalysis.validRows) {
                const d = item.data;
                const customObj = {
                    monitor_type: d.monitor_type === "tcp" ? "port" : d.monitor_type,
                    hostname: d.last_known_ip || "",
                    last_known_ip: d.last_known_ip || "",
                    notes: d.notes || "",
                };

                const insertPayload = {
                    asset_code: d.asset_code,
                    serial_number: d.serial_number,
                    mac_address: d.mac_address,
                    device_model: d.device_model,
                    vendor: d.vendor,
                    device_type: d.device_type,
                    lifecycle_state: "inventory",
                    zone_id: null,
                    warehouse_location: d.warehouse_location,
                    latitude: d.latitude,
                    longitude: d.longitude,
                    current_monitor_id: null,
                    purchase_date: d.purchase_date,
                    warranty_expiry: d.warranty_expiry,
                    notes: d.notes,
                    tags_json: null,
                    custom_json: JSON.stringify(customObj),
                    created_at: now,
                    updated_at: now,
                };

                const insertedIds = await trx("inventory_assets").insert(insertPayload);
                const newId = Array.isArray(insertedIds) ? insertedIds[0] : insertedIds;

                imported.push({
                    rowNumber: item.rowNumber,
                    id: typeof newId === "object" && newId !== null ? newId.id : newId,
                    asset_code: d.asset_code || "",
                    mac_address: d.mac_address || "",
                    serial_number: d.serial_number || "",
                    vendor: d.vendor || "",
                    device_model: d.device_model || "",
                    last_known_ip: d.last_known_ip || "",
                    latitude: d.latitude,
                    longitude: d.longitude,
                });
            }

            // Record batch import audit log entry via Knex (auto-quotes `before`/`after` across SQLite & MySQL)
            if (imported.length > 0) {
                await trx("inventory_asset_audit_log").insert({
                    inventory_asset_id: imported[0].id || 0,
                    action: "bulk_csv_import",
                    before: null,
                    after: JSON.stringify({
                        totalRows: finalAnalysis.totalRows,
                        importedCount: imported.length,
                        skippedCount: finalAnalysis.duplicateRows.length,
                        errorCount: finalAnalysis.errorRows.length,
                        importedIds: imported.map((r) => r.id),
                        backupFile,
                    }),
                    operator: String(operator),
                    ip,
                });
            }
        });

        // Auto-apply region tags to all newly imported assets that carry a region,
        // and reverse-sync ONU SN to any existing same-MAC PPPoE customers.
        const InventoryAssetService = require("./InventoryAssetService");
        for (const item of imported) {
            if (item.id) {
                try {
                    await RegionTagService.syncAssetRegionTag(item.id);
                } catch (tagErr) {
                    log.warn("inventory", `[CSV Import] Auto region tag failed for asset ${item.id}: ${tagErr.message}`);
                }
                if (item.mac_address && item.serial_number) {
                    try {
                        await InventoryAssetService.syncOnuSnToMatchingPppoeCustomers(item.mac_address, item.serial_number);
                    } catch (snErr) {
                        log.warn("inventory", `[CSV Import] Reverse SN sync failed for asset ${item.id}: ${snErr.message}`);
                    }
                }
            }
        }

        log.info(
            "inventory",
            `[CSV Import] Completed by operator=${operator}: imported=${imported.length}, skippedDuplicates=${finalAnalysis.duplicateRows.length}, errors=${finalAnalysis.errorRows.length}`
        );

        return {
            dryRun: false,
            headers: finalAnalysis.headers,
            totalRows: finalAnalysis.totalRows,
            importedCount: imported.length,
            skippedCount: finalAnalysis.duplicateRows.length,
            errorCount: finalAnalysis.errorRows.length,
            backupFile,
            imported,
            duplicates: finalAnalysis.duplicateRows,
            errors: finalAnalysis.errorRows,
        };
    }
}

module.exports = InventoryCsvImporter;
module.exports._parseCsvRecords = parseCsvRecords;
module.exports._analyzeCsv = analyzeCsv;
