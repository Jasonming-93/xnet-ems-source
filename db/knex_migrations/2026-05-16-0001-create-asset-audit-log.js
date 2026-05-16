/**
 * Migration: Create asset_audit_log table for tracking asset modifications
 */
exports.up = async function (knex) {
    const hasTable = await knex.schema.hasTable("asset_audit_log");
    if (!hasTable) {
        await knex.schema.createTable("asset_audit_log", function (table) {
            table.increments("id").primary();
            table.integer("monitor_id").references("id").inTable("monitor").onDelete("CASCADE");
            table.integer("user_id").nullable(); // ID of the user making the change
            table.string("username").nullable();
            table.text("old_values_json").nullable();
            table.text("new_values_json").nullable();
            table.string("ip_address").nullable();
            table.string("source").nullable(); // UI, API, Import
            table.datetime("created_at").defaultTo(knex.fn.now());
        });
    }
};

exports.down = async function (knex) {
    await knex.schema.dropTableIfExists("asset_audit_log");
};
