/**
 * Migration: Create regional_mikrotik_roots table
 * Stores per-region MikroTik root gateway nodes and admin-only remote access entries
 * (WinBox address & WebFig URL). Strictly isolated from public status pages and public JSON.
 */
exports.up = async function (knex) {
    const hasTable = await knex.schema.hasTable("regional_mikrotik_roots");
    if (!hasTable) {
        await knex.schema.createTable("regional_mikrotik_roots", function (table) {
            table.increments("id");
            table.string("region", 128).notNullable().unique();
            table.string("name", 150).notNullable();
            table.double("latitude").nullable();
            table.double("longitude").nullable();
            table.string("winbox_addr", 255).nullable();
            table.string("webfig_url", 500).nullable();
            table.integer("monitor_id").unsigned().nullable();
            table.timestamp("created_at").defaultTo(knex.fn.now());
            table.timestamp("updated_at").defaultTo(knex.fn.now());

            table.index(["monitor_id"], "idx_regional_mikrotik_monitor_id");
        });
    }
};

exports.down = async function (knex) {
    await knex.schema.dropTableIfExists("regional_mikrotik_roots");
};
