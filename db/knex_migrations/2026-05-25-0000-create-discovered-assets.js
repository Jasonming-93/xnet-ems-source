/**
 * Migration: Create discovered_assets table
 * Stores auto-discovered ONU/network hosts reported by MikroTik probes
 * for admin review (pending / confirmed / ignored) and IP->MAC swap alerts.
 */
exports.up = async function (knex) {
    const hasTable = await knex.schema.hasTable("discovered_assets");
    if (!hasTable) {
        await knex.schema.createTable("discovered_assets", function (table) {
            table.increments("id").primary();
            table.string("mac_address", 32).notNullable().unique();
            table.string("ip_address", 64).notNullable();
            table.string("region", 128).nullable();

            // pending | confirmed | ignored
            table.string("status", 32).notNullable().defaultTo("pending");
            // new_device | mac_changed
            table.string("change_type", 32).notNullable().defaultTo("new_device");

            // Populated when change_type === 'mac_changed' (same IP, different MAC)
            table.integer("previous_asset_id").unsigned().nullable();
            table.string("previous_mac", 32).nullable();

            // Populated when status === 'confirmed'
            table.integer("confirmed_asset_id").unsigned().nullable();

            table.datetime("first_seen_at").notNullable();
            table.datetime("last_seen_at").notNullable();
            table.integer("seen_count").notNullable().defaultTo(1);

            table.text("raw_meta_json").nullable();
            table.string("reviewed_by", 64).nullable();
            table.datetime("reviewed_at").nullable();

            table.index(["status"], "idx_discovered_assets_status");
            table.index(["ip_address"], "idx_discovered_assets_ip");
            table.index(["region"], "idx_discovered_assets_region");
        });
    }
};

exports.down = async function (knex) {
    await knex.schema.dropTableIfExists("discovered_assets");
};
