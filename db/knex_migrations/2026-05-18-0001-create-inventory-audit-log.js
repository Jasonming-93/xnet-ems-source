/**
 * Migration: Create inventory_asset_audit_log table
 * 用于记录资产生命周期、绑定与解绑操作的审计日志
 */
exports.up = async function (knex) {
    const hasTable = await knex.schema.hasTable("inventory_asset_audit_log");
    if (!hasTable) {
        await knex.schema.createTable("inventory_asset_audit_log", function (table) {
            table.increments("id").primary();
            table.integer("inventory_asset_id").notNullable();
            table.string("action").notNullable(); // bind/unbind/update/lifecycle change
            table.text("before").nullable(); // JSON representation of state before
            table.text("after").nullable();  // JSON representation of state after
            table.string("operator").nullable(); // Who performed the action (userID or system)
            table.string("ip").nullable();
            table.datetime("timestamp").defaultTo(knex.fn.now());
        });
    }
};

exports.down = async function (knex) {
    await knex.schema.dropTableIfExists("inventory_asset_audit_log");
};
