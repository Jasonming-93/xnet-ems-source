/**
 * Migration: Deduplicate monitor_tag rows and add unique constraint on (monitor_id, tag_id)
 */
exports.up = async function (knex) {
    // 1. Deduplicate existing rows in monitor_tag by keeping only one row per (monitor_id, tag_id)
    await knex.raw(`
        DELETE FROM monitor_tag
        WHERE id NOT IN (
            SELECT MIN(id)
            FROM monitor_tag
            GROUP BY monitor_id, tag_id
        )
    `);

    // 2. Add a unique index/constraint on (monitor_id, tag_id)
    await knex.schema.alterTable("monitor_tag", function (table) {
        table.unique(["monitor_id", "tag_id"], "unique_monitor_id_tag_id");
    });
};

exports.down = async function (knex) {
    await knex.schema.alterTable("monitor_tag", function (table) {
        table.dropUnique(["monitor_id", "tag_id"], "unique_monitor_id_tag_id");
    });
};
