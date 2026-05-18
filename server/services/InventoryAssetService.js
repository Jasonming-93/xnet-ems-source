const { R } = require("redbean-node");
const { log } = require("../../src/util");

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
        bean.current_monitor_id = data.current_monitor_id || null;
        bean.purchase_date = data.purchase_date || null;
        bean.warranty_expiry = data.warranty_expiry || null;
        bean.notes = data.notes || null;
        bean.tags_json = data.tags_json ? JSON.stringify(data.tags_json) : null;
        bean.custom_json = data.custom_json ? JSON.stringify(data.custom_json) : null;

        await R.store(bean);
        await logAudit(bean.id, "create", null, bean.export(), operator, ip);
        return bean;
    }

    static async updateAsset(id, data, operator = null, ip = null) {
        let bean = await R.findOne("inventory_assets", " id = ? ", [id]);
        if (!bean) throw new Error("Inventory asset not found");

        const beforeState = bean.export();

        if (data.asset_code !== undefined) bean.asset_code = data.asset_code;
        if (data.serial_number !== undefined) bean.serial_number = data.serial_number;
        if (data.mac_address !== undefined) bean.mac_address = normalizeMac(data.mac_address);
        if (data.device_model !== undefined) bean.device_model = data.device_model;
        if (data.vendor !== undefined) bean.vendor = data.vendor;
        if (data.device_type !== undefined) bean.device_type = data.device_type;
        if (data.zone_id !== undefined) bean.zone_id = data.zone_id;
        if (data.warehouse_location !== undefined) bean.warehouse_location = data.warehouse_location;
        if (data.purchase_date !== undefined) bean.purchase_date = data.purchase_date;
        if (data.warranty_expiry !== undefined) bean.warranty_expiry = data.warranty_expiry;
        if (data.notes !== undefined) bean.notes = data.notes;
        if (data.tags_json !== undefined) bean.tags_json = data.tags_json ? JSON.stringify(data.tags_json) : null;
        if (data.custom_json !== undefined) bean.custom_json = data.custom_json ? JSON.stringify(data.custom_json) : null;
        
        // Ensure lifecycle and monitor changes go through designated methods
        bean.updated_at = R.isoDateTimeMillis(new Date());

        await R.store(bean);
        await logAudit(bean.id, "update", beforeState, bean.export(), operator, ip);
        return bean;
    }

    static async getAsset(id) {
        let bean = await R.findOne("inventory_assets", " id = ? ", [id]);
        return bean ? bean.export() : null;
    }

    static async getAssetByMonitorId(monitorId) {
        let bean = await R.findOne("inventory_assets", " current_monitor_id = ? ", [monitorId]);
        return bean ? bean.export() : null;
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
}

module.exports = InventoryAssetService;
