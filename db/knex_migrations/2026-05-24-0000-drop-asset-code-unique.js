/**
 * Migration: Drop unique constraint on asset_code
 */
exports.up = async function (knex) {
    await knex.schema.alterTable("inventory_assets", function (table) {
        table.dropUnique("asset_code");
    });
};

exports.down = async function (knex) {
    await knex.schema.alterTable("inventory_assets", function (table) {
        table.unique("asset_code");
    });
};
