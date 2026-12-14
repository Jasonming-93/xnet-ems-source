exports.up = async function (knex) {
    const hasPermissions = await knex.schema.hasColumn("user", "permissions");
    if (!hasPermissions) {
        await knex.schema.alterTable("user", function (table) {
            table.text("permissions").nullable();
        });
    }
};

exports.down = async function (knex) {
    const hasPermissions = await knex.schema.hasColumn("user", "permissions");
    if (hasPermissions) {
        await knex.schema.alterTable("user", function (table) {
            table.dropColumn("permissions");
        });
    }
};
