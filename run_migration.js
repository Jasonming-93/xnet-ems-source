const Database = require("./server/database");
const { R } = require("redbean-node");

async function migrate() {
    Database.initDataDir({"data-dir": "./data"});
    await Database.connect(false, false, false);
    console.log("Running migrations...");
    await R.knex.migrate.latest({
        directory: Database.knexMigrationsPath,
    });
    console.log("Migrations applied.");
    process.exit(0);
}

migrate().catch(e => {
    console.error(e);
    process.exit(1);
});
