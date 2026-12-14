exports.up = async function (knex) {
    const hasCol = await knex.schema.hasColumn("user", "preferred_language");
    if (!hasCol) {
        await knex.schema.alterTable("user", function (table) {
            table.string("preferred_language", 16).nullable();
        });
    }
};

exports.down = async function (knex) {
    const hasCol = await knex.schema.hasColumn("user", "preferred_language");
    if (hasCol) {
        await knex.schema.alterTable("user", function (table) {
            table.dropColumn("preferred_language");
        });
    }
};
