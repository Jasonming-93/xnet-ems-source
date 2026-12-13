const { R } = require("redbean-node");
const { log } = require("../../src/util");
// ─── [Domain Isolation — TASK 4] ───────────────────────────────────────────
// Inventory 领域不得直接 require Monitor 模型或操作 Monitor 表。
// 跨域删除操作通过 EventBus 发布事件，由 LifecycleOrchestrator 经由事件订阅执行。
const EventBus = require("../core/EventBus");
const RegionTagService = require("./RegionTagService");

/**
 * InventoryAssetService
 * 负责设备资产主表的增删改查、生命周期状态机控制以及与 monitor 的安全解耦绑定。
 */

const ALLOWED_LIFECYCLE_TRANSITIONS = {
    inventory: ["staging", "deployed", "retired"],
    staging: ["inventory", "deployed", "retired"],
    deployed: ["maintenance", "retired"],
    maintenance: ["deployed", "retired"],
    retired: [] // No transitions out of retired
};

function normalizeMac(mac) {
    if (!mac) return null;
    return String(mac).trim().toUpperCase().replace(/-/g, ":");
}

function parseOptionalCoord(value, type) {
    if (value === null || value === undefined || value === "") {
        return null;
    }
    const str = typeof value === "string" ? value.trim() : String(value);
    if (!str) {
        return null;
    }
    const num = Number(str);
    if (!Number.isFinite(num)) {
        throw new Error(`Invalid ${type === "lat" ? "latitude" : "longitude"}: "${value}"`);
    }
    if (type === "lat" && (num < -90 || num > 90)) {
        throw new Error(`Invalid latitude: ${num} (must be between -90 and 90)`);
    }
    if (type === "lng" && (num < -180 || num > 180)) {
        throw new Error(`Invalid longitude: ${num} (must be between -180 and 180)`);
    }
    return num;
}

function validateLifecycleTransition(current, next) {
    if (current === next) return true;
    const allowed = ALLOWED_LIFECYCLE_TRANSITIONS[current] || [];
    if (!allowed.includes(next)) {
        throw new Error(`Invalid lifecycle transition from '${current}' to '${next}'`);
    }
    return true;
}

async function logAudit(inventoryId, action, before, after, operator, ip) {
    await R.exec(
        "INSERT INTO inventory_asset_audit_log (inventory_asset_id, action, before, after, operator, ip) VALUES (?, ?, ?, ?, ?, ?)",
        [
            inventoryId,
            action,
            before ? JSON.stringify(before) : null,
            after ? JSON.stringify(after) : null,
            operator || "system",
            ip || null
        ]
    );
}

class InventoryAssetService {
    static async createAsset(data, operator = null, ip = null) {
        let bean = R.dispense("inventory_assets");
        
        bean.asset_code = data.asset_code || null;
        bean.serial_number = data.serial_number || null;
        bean.mac_address = normalizeMac(data.mac_address);
        bean.device_model = data.device_model || null;
        bean.vendor = data.vendor || null;
        bean.device_type = data.device_type || null;
        bean.lifecycle_state = data.lifecycle_state || "inventory";
        bean.zone_id = data.zone_id || null;
        bean.warehouse_location = data.warehouse_location || null;
        bean.latitude = parseOptionalCoord(data.latitude, "lat");
        bean.longitude = parseOptionalCoord(data.longitude, "lng");
        bean.current_monitor_id = data.current_monitor_id || null;
        bean.purchase_date = data.purchase_date || null;
        bean.warranty_expiry = data.warranty_expiry || null;
        bean.notes = data.notes || null;
        bean.tags_json = data.tags_json ? JSON.stringify(data.tags_json) : null;
        bean.custom_json = data.custom_json ? JSON.stringify(data.custom_json) : null;

        try {
            await R.store(bean);
        } catch (e) {
            if (e.message.includes("UNIQUE constraint failed: inventory_assets.mac_address")) {
                throw new Error("MAC address already exists in the inventory.");
            }
            throw e;
        }
        await logAudit(bean.id, "create", null, bean.export(), operator, ip);
        try {
            await RegionTagService.syncAssetRegionTag(bean.id);
        } catch (tagErr) {
            log.warn("inventory", `Auto region tag on create failed for asset ${bean.id}: ${tagErr.message}`);
        }
        if (bean.device_type !== "pppoe_customer" && bean.mac_address && bean.serial_number) {
            try {
                await InventoryAssetService.syncOnuSnToMatchingPppoeCustomers(bean.mac_address, bean.serial_number);
            } catch (snErr) {
                log.warn("inventory", `Auto SN sync to PPPoE customers failed on create asset ${bean.id}: ${snErr?.message || snErr}`);
            }
        }
        return bean;
    }

    static async updateAsset(id, data, operator = null, ip = null) {
        let bean = await R.findOne("inventory_assets", " id = ? ", [id]);
        if (!bean) throw new Error("Inventory asset not found");

        const beforeState = bean.export();
        const oldRegion = await RegionTagService.resolveAssetRegion(bean.export(false));

        if (data.asset_code !== undefined) bean.asset_code = data.asset_code;
        if (data.serial_number !== undefined) bean.serial_number = data.serial_number;
        if (data.device_type !== undefined) bean.device_type = data.device_type;
        if (data.mac_address !== undefined) {
            const normMac = normalizeMac(data.mac_address);
            if (bean.device_type === "pppoe_customer") {
                // Keep inventory_assets.mac_address = null for pppoe_customer so physical ONUs
                // never hit UNIQUE(mac_address); caller-id MAC lives in custom_json.pppoe_caller_id.
                bean.mac_address = null;
            } else {
                bean.mac_address = normMac;
            }
        }
        if (data.device_model !== undefined) bean.device_model = data.device_model;
        if (data.vendor !== undefined) bean.vendor = data.vendor;
        if (data.zone_id !== undefined) bean.zone_id = data.zone_id;
        if (data.warehouse_location !== undefined) bean.warehouse_location = data.warehouse_location;
        if (data.latitude !== undefined) bean.latitude = parseOptionalCoord(data.latitude, "lat");
        if (data.longitude !== undefined) bean.longitude = parseOptionalCoord(data.longitude, "lng");
        if (data.purchase_date !== undefined) bean.purchase_date = data.purchase_date;
        if (data.warranty_expiry !== undefined) bean.warranty_expiry = data.warranty_expiry;
        if (data.notes !== undefined) bean.notes = data.notes;
        if (data.tags_json !== undefined) bean.tags_json = data.tags_json ? JSON.stringify(data.tags_json) : null;
        if (data.custom_json !== undefined) bean.custom_json = data.custom_json ? JSON.stringify(data.custom_json) : null;
        
        // Ensure lifecycle and monitor changes go through designated methods
        bean.updated_at = R.isoDateTimeMillis(new Date());

        try {
            await R.store(bean);
        } catch (e) {
            if (e.message.includes("UNIQUE constraint failed: inventory_assets.mac_address")) {
                throw new Error("MAC address already exists in the inventory.");
            }
            throw e;
        }
        await logAudit(bean.id, "update", beforeState, bean.export(), operator, ip);
        try {
            await RegionTagService.syncAssetRegionTag(bean.id, { oldRegion });
        } catch (tagErr) {
            log.warn("inventory", `Auto region tag on update failed for asset ${bean.id}: ${tagErr.message}`);
        }
        if (bean.device_type !== "pppoe_customer" && bean.mac_address && bean.serial_number) {
            try {
                await InventoryAssetService.syncOnuSnToMatchingPppoeCustomers(bean.mac_address, bean.serial_number);
            } catch (snErr) {
                log.warn("inventory", `Auto SN sync to PPPoE customers failed on update asset ${bean.id}: ${snErr?.message || snErr}`);
            }
        }
        return bean;
    }

    static async getAsset(id) {
        let bean = await R.findOne("inventory_assets", " id = ? ", [id]);
        return bean ? bean.export(false) : null;
    }

    static async getAssetByMonitorId(monitorId) {
        let bean = await R.findOne("inventory_assets", " current_monitor_id = ? ", [monitorId]);
        return bean ? bean.export(false) : null;
    }

    static async listAssets(filters = {}) {
        let sql = "SELECT * FROM inventory_assets WHERE 1=1";
        let params = [];

        if (filters.lifecycle_state) {
            sql += " AND lifecycle_state = ?";
            params.push(filters.lifecycle_state);
        }
        if (filters.zone_id) {
            sql += " AND zone_id = ?";
            params.push(filters.zone_id);
        }
        
        sql += " ORDER BY created_at DESC";
        return await R.getAll(sql, params);
    }

    static async bindMonitor(inventoryId, monitorId, operator = null, ip = null) {
        let bean = await R.findOne("inventory_assets", " id = ? ", [inventoryId]);
        if (!bean) throw new Error("Inventory asset not found");

        const beforeState = bean.export();
        
        // Security principle: NEVER delete/cascade monitor. Just bind.
        bean.current_monitor_id = monitorId;
        // Auto-migrate state if binding monitor
        if (bean.lifecycle_state === "inventory" || bean.lifecycle_state === "staging") {
            bean.lifecycle_state = "deployed";
        }

        bean.updated_at = R.isoDateTimeMillis(new Date());
        await R.store(bean);
        await logAudit(bean.id, "bind", beforeState, bean.export(), operator, ip);
        try {
            await RegionTagService.syncAssetRegionTag(bean.id);
        } catch (tagErr) {
            log.warn("inventory", `Auto region tag on bind failed for asset ${bean.id}: ${tagErr.message}`);
        }
        return bean;
    }

    static async unbindMonitor(inventoryId, operator = null, ip = null) {
        let bean = await R.findOne("inventory_assets", " id = ? ", [inventoryId]);
        if (!bean) throw new Error("Inventory asset not found");

        const beforeState = bean.export();
        
        // Security principle: UNBIND ONLY. Never delete inventory or GIS coordinates.
        bean.current_monitor_id = null;
        if (bean.lifecycle_state === "deployed" || bean.lifecycle_state === "maintenance") {
            bean.lifecycle_state = "staging"; // Fallback to staging/inventory instead of total deletion
        }

        bean.updated_at = R.isoDateTimeMillis(new Date());
        await R.store(bean);
        await logAudit(bean.id, "unbind", beforeState, bean.export(), operator, ip);
        return bean;
    }

    static async changeLifecycle(inventoryId, nextState, operator = null, ip = null) {
        let bean = await R.findOne("inventory_assets", " id = ? ", [inventoryId]);
        if (!bean) throw new Error("Inventory asset not found");

        validateLifecycleTransition(bean.lifecycle_state, nextState);

        const beforeState = bean.export();
        bean.lifecycle_state = nextState;
        
        // Integrity check: if retired, must unbind
        if (nextState === "retired" && bean.current_monitor_id !== null) {
            bean.current_monitor_id = null;
        }

        bean.updated_at = R.isoDateTimeMillis(new Date());
        await R.store(bean);
        await logAudit(bean.id, "lifecycle_change", beforeState, bean.export(), operator, ip);
        return bean;
    }

    static async deleteAsset(inventoryId, operator = null, ip = null) {
        let bean = await R.findOne("inventory_assets", " id = ? ", [inventoryId]);
        if (!bean) throw new Error("Inventory asset not found");

        const beforeState = bean.export();
        const linkedMonitorId = bean.current_monitor_id;

        // ── [TASK 4 — Domain Isolation] ────────────────────────────────────────
        // 废除居巡：资产服务不再直接 require Monitor 并执行跨域删除。
        // 改为通过 EventBus 发布 inventory.deleted 事件，
        // LifecycleOrchestrator 订阅此事件并按需执行 Monitor 删除管线。
        //
        // 如果业务需要同步删除（非异步），应使用：
        //   await LifecycleOrchestrator.deleteAssetOrchestrated(inventoryId, operator)
        // 而非本函数。
        if (linkedMonitorId) {
            // [CRITICAL TASK 2] 使用 emitAsync 保证非阻塞最终一致性
            // [CRITICAL TASK 6] 统一使用领域事件命名格式
            EventBus.emitAsync("inventory.asset.deleted", {
                assetId: inventoryId,
                linkedMonitorId,
                userId: operator,
                ip,
                fromOrchestrator: false // 标记非编排器入口，需订阅者处理关联 Monitor 清理
            });
            log.warn("inventory",
                `[Domain Isolation] Monitor ${linkedMonitorId} linked to asset ${inventoryId} — ` +
                `Emitted 'inventory.asset.deleted' for Orchestrator to handle. ` +
                `If sync deletion is required, use LifecycleOrchestrator.deleteAssetOrchestrated() instead.`
            );
        }

        await R.trash(bean);
        await logAudit(inventoryId, "delete", beforeState, null, operator, ip);
        return true;
    }

    /**
     * Called automatically when the linked monitor is deleted.
     * Finds the inventory asset bound to this monitor and reverts it to staging.
     * Never throws — failure is silent to avoid blocking monitor deletion flow.
     */
    static async unbindMonitorByMonitorId(monitorId, operator = null, ip = null) {
        try {
            let bean = await R.findOne("inventory_assets", " current_monitor_id = ? ", [monitorId]);
            if (!bean) return null; // No asset linked — nothing to do

            const beforeState = bean.export();
            bean.current_monitor_id = null;
            // Revert lifecycle to staging so the asset can be redeployed
            if (bean.lifecycle_state === "deployed" || bean.lifecycle_state === "maintenance") {
                bean.lifecycle_state = "staging";
            }
            bean.updated_at = R.isoDateTimeMillis(new Date());
            await R.store(bean);
            await logAudit(bean.id, "auto_unbind_monitor_deleted", beforeState, bean.export(), operator || "system", ip);
            return bean;
        } catch (e) {
            // Log but never throw — monitor deletion must not be blocked by inventory errors
            log.error("inventory", `unbindMonitorByMonitorId failed for monitor ${monitorId}: ${e.message}`);
            return null;
        }
    }
    /**
     * When an operator edits a deployed monitor's URL/hostname/type, sync the
     * corresponding fields back into the linked inventory asset's custom_json.
     * Never throws — failure is silent to avoid blocking monitor save flow.
     */
    static async syncFromMonitor(monitorId, monitorData, operator = null, ip = null) {
        try {
            let bean = await R.findOne("inventory_assets", " current_monitor_id = ? ", [monitorId]);
            if (!bean) return null;

            const isHttp = ["http", "keyword", "real-browser", "websocket-upgrade"].includes(monitorData.type);
            const hostname = isHttp
                ? (monitorData.url || monitorData.hostname || "")
                : (monitorData.hostname || "");

            let cfg = {};
            try {
                const raw = bean.custom_json;
                if (raw && typeof raw === "object") cfg = raw;
                else if (raw && typeof raw === "string") cfg = JSON.parse(raw);
            } catch { /* ignore */ }

            if (monitorData.type) cfg.monitor_type = monitorData.type;
            if (hostname) cfg.hostname = hostname;

            const beforeState = bean.export();
            bean.custom_json = JSON.stringify(cfg);
            if (monitorData.name) bean.asset_code = monitorData.name;
            if (monitorData.latitude !== undefined) {
                try { bean.latitude = parseOptionalCoord(monitorData.latitude, "lat"); } catch { /* ignore invalid */ }
            }
            if (monitorData.longitude !== undefined) {
                try { bean.longitude = parseOptionalCoord(monitorData.longitude, "lng"); } catch { /* ignore invalid */ }
            }
            bean.updated_at = R.isoDateTimeMillis(new Date());
            await R.store(bean);
            await logAudit(bean.id, "sync_from_monitor_edit", beforeState, bean.export(), operator || "system", ip);
            return bean;
        } catch (e) {
            log.error("inventory", `syncFromMonitor failed for monitor ${monitorId}: ${e.message}`);
            return null;
        }
    }

    /**
     * Reverse MAC -> SN sync: when an ONU asset (non-pppoe_customer) gains or updates
     * its `serial_number`, propagate that SN to all `pppoe_customer` assets whose
     * normalized MAC (`mac_address` or `custom_json.pppoe_caller_id`) matches.
     *
     * @param {string|null|undefined} macAddress
     * @param {string|null|undefined} serialNumber
     * @returns {Promise<{ updated: number, assetIds: number[], monitorIds: number[] }>}
     */
    static async syncOnuSnToMatchingPppoeCustomers(macAddress, serialNumber) {
        const normMac = normalizeMac(macAddress);
        const trimmedSn = serialNumber ? String(serialNumber).trim().slice(0, 128) : "";
        if (!normMac || !trimmedSn) {
            return { updated: 0, assetIds: [], monitorIds: [] };
        }

        const pppoeRows = await R.getAll(
            "SELECT id, mac_address, serial_number, current_monitor_id, custom_json FROM inventory_assets WHERE device_type = ?",
            ["pppoe_customer"]
        );

        const now = R.isoDateTime();
        const assetIds = [];
        const monitorIds = [];
        let updated = 0;

        for (const row of pppoeRows) {
            let cfg = {};
            try {
                cfg = row.custom_json ? JSON.parse(row.custom_json) : {};
                if (!cfg || typeof cfg !== "object") cfg = {};
            } catch {
                cfg = {};
            }
            const rowMac = normalizeMac(row.mac_address) || normalizeMac(cfg.pppoe_caller_id);
            if (rowMac !== normMac) {
                continue;
            }

            if (String(row.serial_number || "").trim() !== trimmedSn || String(cfg.pppoe_sn || "").trim() !== trimmedSn) {
                cfg.pppoe_sn = trimmedSn;
                await R.exec(
                    "UPDATE inventory_assets SET serial_number = ?, custom_json = ?, updated_at = ? WHERE id = ?",
                    [trimmedSn, JSON.stringify(cfg), now, row.id]
                );
                updated++;
                assetIds.push(Number(row.id));
                if (row.current_monitor_id) {
                    monitorIds.push(Number(row.current_monitor_id));
                }
            }
        }

        if (updated > 0) {
            log.info("inventory", `Synced ONU SN '${trimmedSn}' (MAC ${normMac}) to ${updated} PPPoE customer asset(s)`);
        }

        return { updated, assetIds, monitorIds };
    }

    /**
     * Find deployed monitor IDs of `pppoe_customer` assets matching a normalized MAC.
     *
     * @param {string|null|undefined} macAddress
     * @returns {Promise<number[]>}
     */
    static async getMatchingPppoeMonitorIdsByMac(macAddress) {
        const normMac = normalizeMac(macAddress);
        if (!normMac) {
            return [];
        }
        const rows = await R.getAll(
            "SELECT mac_address, current_monitor_id, custom_json FROM inventory_assets WHERE device_type = ? AND current_monitor_id IS NOT NULL",
            ["pppoe_customer"]
        );
        const ids = [];
        for (const row of rows) {
            let cfg = {};
            try {
                cfg = row.custom_json ? JSON.parse(row.custom_json) : {};
            } catch {
                cfg = {};
            }
            const rowMac = normalizeMac(row.mac_address) || normalizeMac(cfg?.pppoe_caller_id);
            if (rowMac === normMac) {
                ids.push(Number(row.current_monitor_id));
            }
        }
        return ids;
    }

    /**
     * Bulk import inventory assets from CSV text (docs/USER_MANUAL.md §5.1).
     * Supports dryRun pre-validation and skips duplicate MAC/SN with detailed reporting.
     *
     * @param {string} csvText
     * @param {object} [options]
     * @returns {Promise<object>}
     */
    static async importFromCsv(csvText, options = {}) {
        const InventoryCsvImporter = require("./InventoryCsvImporter");
        return await InventoryCsvImporter.importCsv(csvText, options);
    }
}

const { createAssetDeleteACL } = require("../core/acl/MonitorDeleteACL");
InventoryAssetService.rawDeleteAsset = InventoryAssetService.deleteAsset;
InventoryAssetService.deleteAsset = createAssetDeleteACL(InventoryAssetService.deleteAsset);

module.exports = InventoryAssetService;
