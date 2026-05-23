/**
 * OutboxRepository.js
 * ============================================================
 * X-NET EMS — 事务性事件发件箱仓储层 (Outbox Repository)
 *
 * 职责：
 *   - 提供对 event_outbox 表的底层 DDL/DML 抽象
 *   - 自动检测并适配底层数据库（SQLite / PostgreSQL / MariaDB）
 *   - 针对 PostgreSQL 提供行级锁定 `SELECT FOR UPDATE SKIP LOCKED` 逻辑以支持多实例高并发
 */

const { R } = require("redbean-node");
const { log } = require("../../src/util");

class OutboxRepository {
    /**
     * 将事件写入发件箱表（与当前事务同生共死）
     * @param {string} eventName
     * @param {object} payload
     * @param {string} traceId
     * @param {object} [trx] - Knex 事务对象
     */
    static async enqueue(eventName, payload, traceId, trx = null) {
        const knexClient = trx || R.knex;
        const payloadStr = JSON.stringify(payload);

        await knexClient("event_outbox").insert({
            event_name: eventName,
            payload: payloadStr,
            trace_id: traceId,
            processed: 0,
            created_at: new Date().toISOString()
        });
        log.debug("OutboxRepository", `[enqueue] event='${eventName}' traceId=${traceId} stored`);
    }

    /**
     * 原子地拉取并锁定一批未处理的事件，并立即将其标记为已处理。
     * 这可以保证多实例部署下，没有任何两个 Node 进程可以并发拉取并消费相同的 outbox 事件。
     * 
     * 在 PostgreSQL 下，利用 `FOR UPDATE SKIP LOCKED` 提供高并发无阻塞锁。
     * 在 SQLite/MySQL 下，通过单事务内的普通 SELECT + UPDATE 保证串行安全。
     *
     * @param {number} limit
     * @returns {Promise<Array>} 返回拉取到的事件记录
     */
    static async fetchAndLockBatch(limit = 100) {
        const Database = require("../database");
        const dbType = Database.dbConfig ? Database.dbConfig.type : "sqlite";
        const isPG = dbType === "postgres" || dbType === "pg";

        return await R.knex.transaction(async (trx) => {
            let query = trx("event_outbox")
                .where({ processed: 0 })
                .orderBy("id", "asc")
                .limit(limit);

            if (isPG) {
                // PostgreSQL multi-instance safe lock
                query = query.forUpdate().skipLocked();
            }

            const rows = await query;
            if (rows.length === 0) {
                return [];
            }

            const ids = rows.map(r => r.id);
            await trx("event_outbox")
                .whereIn("id", ids)
                .update({ processed: 1 });

            return rows;
        });
    }

    /**
     * 清理已处理超过 N 天的旧数据（分片 limit 删除）
     * @param {number} days
     * @param {number} limit
     * @returns {Promise<number>} 被删除的行数
     */
    static async cleanupOldProcessed(days = 7, limit = 500) {
        const threshold = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

        // 查找符合条件的前 limit 个 ID
        const rows = await R.knex("event_outbox")
            .select("id")
            .where("processed", 1)
            .andWhere("created_at", "<", threshold)
            .limit(limit);

        if (rows.length === 0) {
            return 0;
        }

        const ids = rows.map(r => r.id);
        const deleted = await R.knex("event_outbox")
            .whereIn("id", ids)
            .del();

        return deleted;
    }
}

module.exports = OutboxRepository;
