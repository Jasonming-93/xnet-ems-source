/**
 * Migration: Add physical asset fields to monitor table
 * New fields: latitude, longitude, mac_address, physical_status
 * All fields are nullable to ensure backward compatibility.
 */
exports.up = async function (knex) {
    const hasLatitude = await knex.schema.hasColumn("monitor", "latitude");
    const hasLongitude = await knex.schema.hasColumn("monitor", "longitude");
    const hasMacAddress = await knex.schema.hasColumn("monitor", "mac_address");
    const hasPhysicalStatus = await knex.schema.hasColumn("monitor", "physical_status");

    await knex.schema.alterTable("monitor", function (table) {
        if (!hasLatitude) {
            table.float("latitude").nullable().defaultTo(null);
        }
        if (!hasLongitude) {
            table.float("longitude").nullable().defaultTo(null);
        }
        if (!hasMacAddress) {
            table.text("mac_address").nullable().defaultTo(null);
        }
        if (!hasPhysicalStatus) {
            table.text("physical_status").nullable().defaultTo(null);
        }
    });
};

exports.down = async function (knex) {
    await knex.schema.alterTable("monitor", function (table) {
        table.dropColumn("latitude");
        table.dropColumn("longitude");
        table.dropColumn("mac_address");
        table.dropColumn("physical_status");
    });
};
