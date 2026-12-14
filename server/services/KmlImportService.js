/**
 * KmlImportService.js
 * ============================================================
 * X-NET EMS — Google Earth KML / KMZ Bulk Import & Coordinate Sync
 *
 * Supports:
 *   - .kml (UTF-8 XML text)
 *   - .kmz (ZIP archive containing doc.kml / *.kml, decompressed with Node built-in zlib)
 *   - Dry-run preview (no DB writes) + Commit execution
 *   - Matches existing inventory_assets in target region (by MAC -> IP -> asset_code)
 *     to batch-update coordinates (and sync deployed monitor coords via GISService),
 *     or batch-create new ONU inventory assets in the target region.
 */

const zlib = require("node:zlib");
const { R } = require("redbean-node");
const { log } = require("../../src/util");
const InventoryAssetService = require("./InventoryAssetService");
const GISService = require("./GISService");

const MAX_KMZ_BYTES = 10 * 1024 * 1024;       // 10 MB compressed
const MAX_KML_BYTES = 20 * 1024 * 1024;       // 20 MB uncompressed XML
const MAX_PLACEMARKS = 2000;

const IPV4_REGEX = /\b((?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3})\b/;
const MAC_REGEX = /\b([0-9A-Fa-f]{2}(?:[:-][0-9A-Fa-f]{2}){5})\b/;

function decodeXmlEntities(str) {
    if (!str) return "";
    return String(str)
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, "\"")
        .replace(/&#39;|&apos;/g, "'")
        .trim();
}

function stripHtmlTags(str) {
    return String(str || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function normalizeMac(raw) {
    if (!raw) return null;
    const clean = String(raw).trim().toUpperCase().replace(/-/g, ":");
    return /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(clean) ? clean : null;
}

/**
 * Extract the first .kml file (preferring doc.kml) from a KMZ (ZIP) Buffer using built-in zlib.
 * @param {Buffer} buf
 * @returns {string} KML XML text
 */
function extractKmlFromKmzBuffer(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 22) {
        throw new Error("Invalid KMZ archive.");
    }
    if (buf.length > MAX_KMZ_BYTES) {
        throw new Error("KMZ file is too large (max 10 MB).");
    }

    // Locate End of Central Directory (EOCD) signature 0x06054b50
    let eocdOffset = -1;
    const minOffset = Math.max(0, buf.length - 65557);
    for (let i = buf.length - 22; i >= minOffset; i--) {
        if (buf.readUInt32LE(i) === 0x06054b50) {
            eocdOffset = i;
            break;
        }
    }
    if (eocdOffset === -1) {
        throw new Error("Invalid KMZ file (ZIP directory not found).");
    }

    const totalEntries = buf.readUInt16LE(eocdOffset + 10);
    const cdSize = buf.readUInt32LE(eocdOffset + 12);
    const cdOffset = buf.readUInt32LE(eocdOffset + 16);

    if (cdOffset + cdSize > buf.length) {
        throw new Error("Corrupted KMZ archive.");
    }

    const kmlEntries = [];
    let ptr = cdOffset;
    for (let i = 0; i < totalEntries && ptr + 46 <= buf.length; i++) {
        if (buf.readUInt32LE(ptr) !== 0x02014b50) break;
        const method = buf.readUInt16LE(ptr + 10);
        const compressedSize = buf.readUInt32LE(ptr + 20);
        const uncompressedSize = buf.readUInt32LE(ptr + 24);
        const nameLen = buf.readUInt16LE(ptr + 28);
        const extraLen = buf.readUInt16LE(ptr + 30);
        const commentLen = buf.readUInt16LE(ptr + 32);
        const localHeaderOffset = buf.readUInt32LE(ptr + 42);
        const fileName = buf.toString("utf8", ptr + 46, ptr + 46 + nameLen);

        if (fileName.toLowerCase().endsWith(".kml") && !fileName.startsWith("__MACOSX/")) {
            kmlEntries.push({
                fileName,
                method,
                compressedSize,
                uncompressedSize,
                localHeaderOffset,
            });
        }
        ptr += 46 + nameLen + extraLen + commentLen;
    }

    if (kmlEntries.length === 0) {
        throw new Error("No .kml file found inside KMZ archive.");
    }

    // Prefer doc.kml if present
    kmlEntries.sort((a, b) => {
        const aDoc = a.fileName.toLowerCase().endsWith("doc.kml") ? 0 : 1;
        const bDoc = b.fileName.toLowerCase().endsWith("doc.kml") ? 0 : 1;
        return aDoc - bDoc;
    });

    const entry = kmlEntries[0];
    if (entry.uncompressedSize > MAX_KML_BYTES) {
        throw new Error("Extracted KML exceeds 20 MB limit.");
    }

    const lh = entry.localHeaderOffset;
    if (lh + 30 > buf.length || buf.readUInt32LE(lh) !== 0x04034b50) {
        throw new Error("Corrupted KMZ local file header.");
    }
    const lhNameLen = buf.readUInt16LE(lh + 26);
    const lhExtraLen = buf.readUInt16LE(lh + 28);
    const dataStart = lh + 30 + lhNameLen + lhExtraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > buf.length) {
        throw new Error("Corrupted KMZ entry bounds.");
    }

    const rawData = buf.subarray(dataStart, dataEnd);
    let outBuf;
    if (entry.method === 0) {
        outBuf = rawData;
    } else if (entry.method === 8) {
        outBuf = zlib.inflateRawSync(rawData, { maxOutputLength: MAX_KML_BYTES });
    } else {
        throw new Error(`Unsupported KMZ compression method: ${entry.method}`);
    }

    return outBuf.toString("utf8");
}

/**
 * Parse KML XML text into normalized point placemarks.
 * @param {string} kmlText
 * @returns {Array<object>}
 */
function parseKmlPlacemarks(kmlText) {
    if (typeof kmlText !== "string" || !kmlText.trim()) {
        throw new Error("KML content is empty.");
    }
    if (Buffer.byteLength(kmlText, "utf8") > MAX_KML_BYTES) {
        throw new Error("KML file is too large (max 20 MB).");
    }

    const placemarks = [];
    const pmRegex = /<Placemark\b[^>]*>([\s\S]*?)<\/Placemark>/gi;
    let match;
    let index = 0;

    while ((match = pmRegex.exec(kmlText)) !== null) {
        index++;
        if (index > MAX_PLACEMARKS) {
            throw new Error(`Too many placemarks (max ${MAX_PLACEMARKS}).`);
        }

        const block = match[1];
        const nameMatch = block.match(/<name\b[^>]*>([\s\S]*?)<\/name>/i);
        const descMatch = block.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i);
        const pointMatch = block.match(/<Point\b[^>]*>[\s\S]*?<coordinates\b[^>]*>([\s\S]*?)<\/coordinates>[\s\S]*?<\/Point>/i);

        // Skip non-Point placemarks (e.g. LineString/Polygon paths) silently
        if (!pointMatch) {
            continue;
        }

        const name = decodeXmlEntities(nameMatch ? nameMatch[1] : "").slice(0, 128);
        const description = stripHtmlTags(decodeXmlEntities(descMatch ? descMatch[1] : "")).slice(0, 500);
        const coordRaw = decodeXmlEntities(pointMatch[1]).trim().split(/\s+/)[0] || "";
        const parts = coordRaw.split(",").map((s) => Number(s.trim()));
        const lng = parts[0];
        const lat = parts[1];

        const combinedText = `${name} ${description}`;
        const ipMatch = combinedText.match(IPV4_REGEX);
        const macMatch = combinedText.match(MAC_REGEX);

        const ip = ipMatch ? ipMatch[1] : null;
        const mac = macMatch ? normalizeMac(macMatch[1]) : null;

        let error = null;
        if (!name && !ip) {
            error = "Missing placemark name";
        } else if (
            !Number.isFinite(lat) || !Number.isFinite(lng) ||
            lat < -90 || lat > 90 ||
            lng < -180 || lng > 180
        ) {
            error = `Invalid coordinates (${coordRaw})`;
        }

        placemarks.push({
            index,
            name: name || ip || `Point-${index}`,
            description,
            ip,
            mac,
            latitude: Number.isFinite(lat) ? Number(lat.toFixed(6)) : null,
            longitude: Number.isFinite(lng) ? Number(lng.toFixed(6)) : null,
            error,
        });
    }

    return placemarks;
}

class KmlImportService {
    static extractKmlFromKmzBuffer = extractKmlFromKmzBuffer;
    static parseKmlPlacemarks = parseKmlPlacemarks;

    /**
     * Preview or commit Google Earth KML/KMZ import into a target region.
     * @param {object} params
     * @param {string} params.region Target region name
     * @param {string} [params.kmlText] Raw KML XML text
     * @param {string} [params.kmzBase64] Base64-encoded KMZ file bytes
     * @param {boolean} [params.dryRun=true] Preview only if true
     * @param {number} [params.userId] Owner user ID for GIS sync
     * @param {string} [params.operator] Operator label
     * @param {string} [params.ip] Client IP
     */
    static async importKml({ region, kmlText, kmzBase64, dryRun = true, userId = 1, operator = "admin", ip = null }) {
        const cleanRegion = String(region || "").trim();
        if (!cleanRegion) {
            throw new Error("Target region is required.");
        }

        let xml = kmlText;
        if ((!xml || !String(xml).trim()) && kmzBase64) {
            const cleanB64 = String(kmzBase64).replace(/^data:[^;]+;base64,/, "").trim();
            const buf = Buffer.from(cleanB64, "base64");
            xml = extractKmlFromKmzBuffer(buf);
        }

        const placemarks = parseKmlPlacemarks(xml);
        if (placemarks.length === 0) {
            throw new Error("No valid Point placemarks found in KML/KMZ file.");
        }

        // Load existing non-PPPoE inventory assets in this region for matching (include NULL device_type)
        const allAssets = await R.getAll("SELECT * FROM inventory_assets WHERE (device_type IS NULL OR device_type != 'pppoe_customer')");
        const regionLower = cleanRegion.toLowerCase();
        const regionAssets = allAssets.filter((a) => {
            const wl = String(a.warehouse_location || "").trim().toLowerCase();
            if (wl === regionLower) return true;
            if (a.custom_json) {
                try {
                    const c = JSON.parse(a.custom_json);
                    if (String(c.region || c.district || "").trim().toLowerCase() === regionLower) return true;
                } catch { /* ignore */ }
            }
            return false;
        });

        const byMac = new Map();
        const byIp = new Map();
        const byCode = new Map();

        for (const a of regionAssets) {
            const mac = normalizeMac(a.mac_address);
            if (mac) byMac.set(mac, a);
            if (a.asset_code) byCode.set(String(a.asset_code).trim().toLowerCase(), a);
            if (a.custom_json) {
                try {
                    const c = JSON.parse(a.custom_json);
                    const aIp = String(c.ip || c.hostname || "").trim();
                    if (aIp) byIp.set(aIp, a);
                } catch { /* ignore */ }
            }
        }

        let created = 0;
        let updated = 0;
        let errorCount = 0;
        const rows = [];
        const updatedMonitorIds = [];

        for (const pm of placemarks) {
            if (pm.error) {
                errorCount++;
                rows.push({
                    index: pm.index,
                    name: pm.name,
                    ip: pm.ip,
                    mac: pm.mac,
                    latitude: pm.latitude,
                    longitude: pm.longitude,
                    action: "error",
                    reason: pm.error,
                });
                continue;
            }

            let matched = null;
            let matchBy = null;
            if (pm.mac && byMac.has(pm.mac)) {
                matched = byMac.get(pm.mac);
                matchBy = "mac";
            } else if (pm.ip && byIp.has(pm.ip)) {
                matched = byIp.get(pm.ip);
                matchBy = "ip";
            } else if (pm.name && byCode.has(pm.name.toLowerCase())) {
                matched = byCode.get(pm.name.toLowerCase());
                matchBy = "name";
            }

            if (matched) {
                if (!dryRun) {
                    try {
                        await InventoryAssetService.updateAsset(
                            matched.id,
                            {
                                latitude: pm.latitude,
                                longitude: pm.longitude,
                                ...(pm.description ? { notes: pm.description } : {}),
                            },
                            operator,
                            ip
                        );
                        if (matched.current_monitor_id) {
                            await GISService.updateCoords(matched.current_monitor_id, userId, pm.latitude, pm.longitude);
                            updatedMonitorIds.push(Number(matched.current_monitor_id));
                        }
                    } catch (e) {
                        errorCount++;
                        rows.push({
                            index: pm.index,
                            name: pm.name,
                            ip: pm.ip,
                            mac: pm.mac,
                            latitude: pm.latitude,
                            longitude: pm.longitude,
                            action: "error",
                            reason: e.message,
                        });
                        continue;
                    }
                }
                updated++;
                rows.push({
                    index: pm.index,
                    name: pm.name,
                    ip: pm.ip,
                    mac: pm.mac,
                    latitude: pm.latitude,
                    longitude: pm.longitude,
                    action: "update",
                    matchedAssetId: Number(matched.id),
                    matchedAssetCode: matched.asset_code || null,
                    matchBy,
                });
            } else {
                if (!dryRun) {
                    try {
                        const newBean = await InventoryAssetService.createAsset(
                            {
                                asset_code: pm.name,
                                device_type: "onu",
                                mac_address: pm.mac || null,
                                warehouse_location: cleanRegion,
                                latitude: pm.latitude,
                                longitude: pm.longitude,
                                notes: pm.description || `Imported from Google Earth KML/KMZ (${cleanRegion})`,
                                custom_json: {
                                    ip: pm.ip || null,
                                    hostname: pm.ip || null,
                                    district: cleanRegion,
                                    device_role: "standard",
                                    monitor_type: "push",
                                },
                            },
                            operator,
                            ip
                        );
                        // Add to lookup maps so duplicates inside the same KML update instead of failing
                        const saved = newBean.export ? newBean.export(false) : newBean;
                        if (pm.mac) byMac.set(pm.mac, saved);
                        if (pm.ip) byIp.set(pm.ip, saved);
                        byCode.set(pm.name.toLowerCase(), saved);
                    } catch (e) {
                        errorCount++;
                        rows.push({
                            index: pm.index,
                            name: pm.name,
                            ip: pm.ip,
                            mac: pm.mac,
                            latitude: pm.latitude,
                            longitude: pm.longitude,
                            action: "error",
                            reason: e.message,
                        });
                        continue;
                    }
                }
                created++;
                rows.push({
                    index: pm.index,
                    name: pm.name,
                    ip: pm.ip,
                    mac: pm.mac,
                    latitude: pm.latitude,
                    longitude: pm.longitude,
                    action: "create",
                });
            }
        }

        if (!dryRun) {
            log.info("kml-import", `KML/KMZ import region='${cleanRegion}' created=${created} updated=${updated} errors=${errorCount}`);
        }

        return {
            region: cleanRegion,
            dryRun: Boolean(dryRun),
            total: placemarks.length,
            created,
            updated,
            errors: errorCount,
            rows,
            updatedMonitorIds,
        };
    }
}

module.exports = KmlImportService;
