/**
 * Migration: Create monitor_topology_edges table to index topology edges and avoid slow LIKE queries.
 */
exports.up = async function (knex) {
    const hasTable = await knex.schema.hasTable("monitor_topology_edges");
    if (!hasTable) {
        await knex.schema.createTable("monitor_topology_edges", function (table) {
            table.increments("id").primary();
            table.integer("src_monitor_id").references("id").inTable("monitor").onDelete("CASCADE");
            table.integer("dst_monitor_id").references("id").inTable("monitor").onDelete("CASCADE");
            table.string("type").notNullable(); // 'data' or 'power'
            table.timestamp("created_at").defaultTo(knex.fn.now());
        });
    }

    // Migrate existing cables data
    const assets = await knex.select("monitor_id", "cables").from("monitor_assets").whereNotNull("cables");
    const edgesToInsert = [];
    for (const asset of assets) {
        if (!asset.cables) continue;
        try {
            const cables = JSON.parse(asset.cables);
            if (cables.upstream_data_id) {
                edgesToInsert.push({
                    src_monitor_id: Number(cables.upstream_data_id),
                    dst_monitor_id: Number(asset.monitor_id),
                    type: "data"
                });
            }
            if (cables.upstream_power_id) {
                edgesToInsert.push({
                    src_monitor_id: Number(cables.upstream_power_id),
                    dst_monitor_id: Number(asset.monitor_id),
                    type: "power"
                });
            }
        } catch (e) {
            // ignore JSON parse errors
        }
    }

    if (edgesToInsert.length > 0) {
        await knex("monitor_topology_edges").insert(edgesToInsert);
    }
};

exports.down = async function (knex) {
    await knex.schema.dropTableIfExists("monitor_topology_edges");
};
