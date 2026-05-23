/**
 * Migration: Create event_outbox table for transactional event outbox.
 */
exports.up = async function (knex) {
    const hasTable = await knex.schema.hasTable("event_outbox");
    if (!hasTable) {
        await knex.schema.createTable("event_outbox", function (table) {
            table.increments("id").primary();
            table.string("event_name").notNullable();
            table.text("payload").notNullable(); // JSON string
            table.string("trace_id");
            table.integer("processed").defaultTo(0); // 0 = pending, 1 = processed
            table.timestamp("created_at").defaultTo(knex.fn.now());

            // Add a compound index on processed & created_at for fast cleanup
            table.index(["processed", "created_at"], "idx_outbox_cleanup");
        });
    }
};

exports.down = async function (knex) {
    await knex.schema.dropTableIfExists("event_outbox");
};
