/**
 * Migration: Add latitude and longitude columns to inventory_assets
 * Enables storing physical asset coordinates in inventory and propagating them to monitor_assets / GeoMap.
 */
exports.up = async function (knex) {
    const hasTable = await knex.schema.hasTable("inventory_assets");
    if (!hasTable) {
        return;
    }

    const hasLat = await knex.schema.hasColumn("inventory_assets", "latitude");
    const hasLng = await knex.schema.hasColumn("inventory_assets", "longitude");

    if (!hasLat || !hasLng) {
        await knex.schema.alterTable("inventory_assets", function (table) {
            if (!hasLat) {
                table.double("latitude").nullable();
            }
            if (!hasLng) {
                table.double("longitude").nullable();
            }
        });
    }
};

exports.down = async function (knex) {
    const hasTable = await knex.schema.hasTable("inventory_assets");
    if (!hasTable) {
        return;
    }

    const hasLat = await knex.schema.hasColumn("inventory_assets", "latitude");
    const hasLng = await knex.schema.hasColumn("inventory_assets", "longitude");

    if (hasLat || hasLng) {
        await knex.schema.alterTable("inventory_assets", function (table) {
            if (hasLat) {
                table.dropColumn("latitude");
            }
            if (hasLng) {
                table.dropColumn("longitude");
            }
        });
    }
};
