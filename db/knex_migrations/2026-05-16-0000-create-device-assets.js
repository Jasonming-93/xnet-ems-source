/**
 * Migration: Create device_assets table for Operational Layer
 */
exports.up = async function (knex) {
    const hasTable = await knex.schema.hasTable("device_assets");
    if (!hasTable) {
        await knex.schema.createTable("device_assets", function (table) {
            table.increments("id").primary();
            table.integer("monitor_id").unique().references("id").inTable("monitor").onDelete("CASCADE");
            table.string("asset_code").nullable();
            table.string("serial_number").nullable();
            table.string("model").nullable();
            table.string("vendor").nullable();
            table.date("install_date").nullable();
            table.string("customer_name").nullable();
            table.string("contact").nullable();
            table.string("location_note").nullable();
            table.string("maintenance_status").nullable();
            table.date("warranty_expiry").nullable();
            table.text("notes").nullable();
            table.text("tags_json").nullable();
            table.text("custom_json").nullable();
            table.datetime("created_at").defaultTo(knex.fn.now());
            table.datetime("updated_at").defaultTo(knex.fn.now());
        });
    }
};

exports.down = async function (knex) {
    await knex.schema.dropTableIfExists("device_assets");
};
