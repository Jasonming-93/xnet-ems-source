/**
 * Migration: Create inventory_assets table
 * 真正的设备资产主表，解耦生命周期与在线监控实例
 */
exports.up = async function (knex) {
    const hasTable = await knex.schema.hasTable("inventory_assets");
    if (!hasTable) {
        await knex.schema.createTable("inventory_assets", function (table) {
            table.increments("id").primary();
            table.string("asset_code").unique().nullable();
            table.string("serial_number").nullable();
            table.string("mac_address").unique().nullable();
            table.string("device_model").nullable();
            table.string("vendor").nullable();
            table.string("device_type").nullable();

            table.string("lifecycle_state").defaultTo("inventory"); // inventory/staging/deployed/maintenance/retired

            table.integer("zone_id").nullable();
            table.string("warehouse_location").nullable();

            // Nullable 关联到当前的监控实例
            table.integer("current_monitor_id").nullable();

            table.date("purchase_date").nullable();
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
    await knex.schema.dropTableIfExists("inventory_assets");
};
