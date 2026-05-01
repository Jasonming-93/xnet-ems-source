/**
 * Migration: Add physical topology and device role fields to monitor table
 * New fields: device_role, upstream_data_id, data_cable_type, upstream_power_id, power_cable_type
 */
exports.up = async function (knex) {
    const hasDeviceRole = await knex.schema.hasColumn('monitor', 'device_role');
    if (!hasDeviceRole) {
        await knex.schema.alterTable('monitor', function (table) {
            table.string('device_role').defaultTo('standard');
            table.integer('upstream_data_id').nullable();
            table.string('data_cable_type').nullable();
            table.integer('upstream_power_id').nullable();
            table.string('power_cable_type').nullable();
        });
    }
};

exports.down = async function (knex) {
    // 向下兼容回滚逻辑
    await knex.schema.alterTable('monitor', function (table) {
        table.dropColumn('device_role');
        table.dropColumn('upstream_data_id');
        table.dropColumn('data_cable_type');
        table.dropColumn('upstream_power_id');
        table.dropColumn('power_cable_type');
    });
};
