/**
 * Migration: Add district field to monitor table
 * New field: district (text, nullable)
 * Existing databases missing this column will be patched safely.
 */
exports.up = async function (knex) {
    const hasDistrict = await knex.schema.hasColumn("monitor", "district");

    if (!hasDistrict) {
        await knex.schema.alterTable("monitor", function (table) {
            table.text("district").nullable().defaultTo(null);
        });
    }
};

exports.down = async function (knex) {
    await knex.schema.alterTable("monitor", function (table) {
        table.dropColumn("district");
    });
};
