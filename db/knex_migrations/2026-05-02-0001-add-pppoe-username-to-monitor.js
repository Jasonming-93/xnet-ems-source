/**
 * Migration: Add pppoe_username field to monitor table
 * Used to store the ISP username for PPPoE ONU devices.
 */
exports.up = async function (knex) {
    const hasColumn = await knex.schema.hasColumn('monitor', 'pppoe_username');
    if (!hasColumn) {
        await knex.schema.alterTable('monitor', function (table) {
            table.string('pppoe_username').nullable();
        });
    }
};

exports.down = async function (knex) {
    await knex.schema.alterTable('monitor', function (table) {
        table.dropColumn('pppoe_username');
    });
};
