/**
 * ReleaseSnapshotManager.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — Phase 6: Release 快照管理
 */

const fs = require("fs");
const path = require("path");
const Database = require("../database");

class ReleaseSnapshotManager {
    /**
     * 创建系统全局快照（数据库、配置参数、特性开关）
     * @param {string} reason 触发原因 (upgrade, migration, import)
     */
    static async createSnapshot(reason = "manual") {
        if (Database.dbConfig.type !== "sqlite") {
            console.warn("[ReleaseSnapshot] 仅支持 SQLite 的自动快照");
            return false;
        }

        try {
            const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
            const snapshotDir = path.join(Database.dataDir, "snapshots", `${timestamp}_${reason}`);
            
            if (!fs.existsSync(snapshotDir)) {
                fs.mkdirSync(snapshotDir, { recursive: true });
            }

            // 1. DB Snapshot
            const dbPath = Database.sqlitePath;
            if (fs.existsSync(dbPath)) {
                fs.copyFileSync(dbPath, path.join(snapshotDir, "kuma_snapshot.db"));
            }

            // 2. Config & Flags Snapshot (这里将 settings 直接导出一份)
            // Uptime Kuma 将配置存在 setting 表，也直接被包含在 DB 快照中。
            // 但为了语义明确，我们可以额外导出一份标识 JSON。
            const metaInfo = {
                reason,
                timestamp,
                version: "Phase 6 Final Release",
            };
            fs.writeFileSync(path.join(snapshotDir, "release_meta.json"), JSON.stringify(metaInfo, null, 2));

            console.info(`[ReleaseSnapshot] 快照创建成功: ${snapshotDir}`);
            return true;
        } catch (e) {
            console.error(`[ReleaseSnapshot] 快照创建失败: ${e.message}`);
            return false;
        }
    }
}

module.exports = ReleaseSnapshotManager;
