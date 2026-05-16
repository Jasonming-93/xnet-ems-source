const { R } = require("redbean-node");
const fs = require("fs");
const path = require("path");
const Database = require("../database");

/**
 * X-NET EMS — Phase 5: Device Asset Service
 * 
 * 职责：
 * 1. 资产数据 CRUD 操作
 * 2. 数据规范化 (Normalize)
 * 3. 并发安全与事务
 * 4. 审计日志 (Audit Log)
 * 5. 自动备份守卫 (Backup Guard)
 */
class DeviceAssetService {

    /**
     * @param {number} monitorId
     * @returns {Promise<object|null>}
     */
    static async getAssetByMonitorId(monitorId) {
        const asset = await R.findOne("device_assets", " monitor_id = ? ", [monitorId]);
        return asset ? asset.toJSON() : null;
    }

    /**
     * @param {number} monitorId 
     * @param {object} payload 
     * @param {object} user - 当前执行操作的用户 { id, username, ip_address, source }
     */
    static async upsertAsset(monitorId, payload, user = {}) {
        let asset = await R.findOne("device_assets", " monitor_id = ? ", [monitorId]);
        let isNew = false;
        
        if (!asset) {
            asset = R.dispense("device_assets");
            asset.monitor_id = monitorId;
            asset.created_at = R.isoDateTime();
            isNew = true;
        }

        const oldValues = isNew ? {} : asset.toJSON();

        // Validate & Normalize
        const allowedFields = [
            "asset_code", "serial_number", "model", "vendor", "install_date",
            "customer_name", "contact", "location_note", "maintenance_status",
            "warranty_expiry", "notes"
        ];

        allowedFields.forEach(field => {
            if (payload[field] !== undefined) {
                asset[field] = payload[field] || null;
            }
        });

        if (payload.tags_json !== undefined) {
            asset.tags_json = Array.isArray(payload.tags_json) ? JSON.stringify(payload.tags_json) : null;
        }

        if (payload.custom_json !== undefined) {
            asset.custom_json = typeof payload.custom_json === 'object' ? JSON.stringify(payload.custom_json) : null;
        }

        asset.updated_at = R.isoDateTime();

        await R.store(asset);

        // Audit Log
        const newValues = asset.toJSON();
        await this.logAudit(monitorId, user, oldValues, newValues);

        return newValues;
    }

    /**
     * 记录审计日志
     */
    static async logAudit(monitorId, user, oldValues, newValues) {
        const audit = R.dispense("asset_audit_log");
        audit.monitor_id = monitorId;
        audit.user_id = user.id || null;
        audit.username = user.username || "System";
        audit.old_values_json = JSON.stringify(oldValues);
        audit.new_values_json = JSON.stringify(newValues);
        audit.ip_address = user.ip_address || "127.0.0.1";
        audit.source = user.source || "API";
        audit.created_at = R.isoDateTime();

        await R.store(audit);
    }

    /**
     * Asset Backup Guard
     * 在进行批量导入或批量更新前，自动备份 kuma.db
     */
    static async createBackupBeforeBatch(operationName = "batch") {
        if (Database.dbConfig.type !== "sqlite") {
            // 目前主要保护 SQLite
            return;
        }
        
        try {
            const dbPath = Database.sqlitePath;
            if (fs.existsSync(dbPath)) {
                const backupDir = path.join(Database.dataDir, "asset_backups");
                if (!fs.existsSync(backupDir)) {
                    fs.mkdirSync(backupDir, { recursive: true });
                }
                const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
                const backupPath = path.join(backupDir, `kuma_asset_${operationName}_${timestamp}.db`);
                
                // Copy file
                fs.copyFileSync(dbPath, backupPath);
                console.info(`[AssetBackupGuard] 成功创建批量操作前备份: ${backupPath}`);
            }
        } catch (e) {
            console.error(`[AssetBackupGuard] 备份失败，但允许继续: ${e.message}`);
        }
    }

    /**
     * 批量导入资产 (支持 Dry-Run)
     * @param {Array} rows 
     * @param {object} user 
     * @param {boolean} dryRun 
     */
    static async importAssets(rows, user, dryRun = false) {
        const result = { success: 0, failed: 0, errors: [] };

        if (!dryRun) {
            await this.createBackupBeforeBatch("import");
        }

        for (const row of rows) {
            try {
                if (!row.monitor_id) throw new Error("monitor_id is required");
                // 校验 monitor 是否存在
                const monitor = await R.findOne("monitor", " id = ? ", [row.monitor_id]);
                if (!monitor) throw new Error(`Monitor ID ${row.monitor_id} does not exist`);

                if (!dryRun) {
                    await this.upsertAsset(row.monitor_id, row, { ...user, source: "Import" });
                }
                result.success++;
            } catch (err) {
                result.failed++;
                result.errors.push(`Row (monitor_id=${row.monitor_id}): ${err.message}`);
            }
        }

        return result;
    }

    /**
     * 获取资产概览和统计 (Asset Metrics)
     */
    static async getMetrics() {
        const totalMonitors = await R.getCell("SELECT COUNT(*) FROM monitor");
        const totalAssets = await R.getCell("SELECT COUNT(*) FROM device_assets");
        
        // 即将过期的保修 (30天内)
        let warrantyExpiring = 0;
        if (Database.dbConfig.type === "sqlite") {
            warrantyExpiring = await R.getCell(`
                SELECT COUNT(*) FROM device_assets 
                WHERE warranty_expiry IS NOT NULL 
                AND warranty_expiry BETWEEN date('now') AND date('now', '+30 days')
            `);
        }

        return {
            totalMonitors: parseInt(totalMonitors || 0),
            totalAssets: parseInt(totalAssets || 0),
            unassignedAssets: Math.max(0, parseInt(totalMonitors || 0) - parseInt(totalAssets || 0)),
            warrantyExpiring: parseInt(warrantyExpiring || 0)
        };
    }
}

module.exports = DeviceAssetService;
