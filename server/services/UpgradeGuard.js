/**
 * UpgradeGuard.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — Phase 6: 升级安全锁
 */

const { R } = require("redbean-node");
const ReleaseSnapshotManager = require("./ReleaseSnapshotManager");

class UpgradeGuard {
    /**
     * 在数据库 Migration 之前运行预检
     */
    static async precheckAndSnapshot() {
        console.info("[UpgradeGuard] 正在执行系统升级/迁移预检...");
        
        try {
            // 检查必需核心表是否存在
            const hasMonitor = await R.getCell("SELECT name FROM sqlite_master WHERE type='table' AND name='monitor'");
            if (!hasMonitor) {
                console.warn("[UpgradeGuard] 未检测到 monitor 表，可能是全新安装跳过快照。");
                return true;
            }

            // 强制创建快照
            const snapshotOk = await ReleaseSnapshotManager.createSnapshot("pre_migration");
            if (!snapshotOk) {
                console.error("[UpgradeGuard] 致命错误：无法创建升级前置快照，为了数据安全，中止启动。");
                process.exit(1);
            }

            console.info("[UpgradeGuard] 预检通过，已锁定安全快照，允许系统继续启动...");
            return true;
        } catch (e) {
            console.error(`[UpgradeGuard] 预检异常: ${e.message}`);
            process.exit(1);
        }
    }
}

module.exports = UpgradeGuard;
