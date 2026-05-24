const knex = require("knex")({
    client: "sqlite3",
    connection: {
        filename: ":memory:"
    },
    useNullAsDefault: true
});

async function test() {
    await knex.schema.createTable("test_table", t => {
        t.increments("id");
        t.string("asset_code").unique();
    });

    try {
        await knex.schema.alterTable("test_table", t => {
            t.dropUnique("asset_code");
        });
        console.log("dropUnique WORKED!");
    } catch (e) {
        console.log("dropUnique FAILED:", e.message);
    }
    process.exit(0);
}
test();
