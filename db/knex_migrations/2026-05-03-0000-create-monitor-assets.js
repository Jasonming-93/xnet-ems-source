/**
 * Migration: Decouple extended asset fields into a dedicated monitor_assets table
 */
exports.up = async function (knex) {
    // 1. Create table
    const hasTable = await knex.schema.hasTable("monitor_assets");
    if (!hasTable) {
        await knex.schema.createTable("monitor_assets", function (table) {
            table.integer("monitor_id").primary().references("id").inTable("monitor").onDelete("CASCADE");
            table.float("lat").nullable();
            table.float("lng").nullable();
            table.string("role").nullable();
            table.text("cables").nullable();
            table.text("mac_address").nullable();
            table.text("physical_status").nullable();
            table.text("district").nullable();
            table.string("pppoe_username").nullable();
            table.text("line_path").nullable();
        });
    }

    // 2. Migrate data
    const monitors = await knex.select("*").from("monitor");
    const assetsToInsert = [];
    for (const monitor of monitors) {
        const cables = {
            upstream_data_id: monitor.upstream_data_id || null,
            data_cable_type: monitor.data_cable_type || null,
            upstream_power_id: monitor.upstream_power_id || null,
            power_cable_type: monitor.power_cable_type || null
        };
        assetsToInsert.push({
            monitor_id: monitor.id,
            lat: monitor.latitude ?? null,
            lng: monitor.longitude ?? null,
            role: monitor.device_role || 'standard',
            cables: JSON.stringify(cables),
            mac_address: monitor.mac_address ?? null,
            physical_status: monitor.physical_status ?? null,
            district: monitor.district ?? null,
            pppoe_username: monitor.pppoe_username ?? null
        });
    }
    
    // SQLite might have issues with batchInsert on empty arrays, so check length
    if (assetsToInsert.length > 0) {
        // Insert chunks to avoid too many variables in SQLite
        const chunkSize = 100;
        for (let i = 0; i < assetsToInsert.length; i += chunkSize) {
            const chunk = assetsToInsert.slice(i, i + chunkSize);
            await knex("monitor_assets").insert(chunk);
        }
    }

    // 3. Drop columns
    await knex.schema.alterTable("monitor", function (table) {
        const colsToDrop = [
            "latitude", "longitude", "device_role", "upstream_data_id", "data_cable_type", 
            "upstream_power_id", "power_cable_type", "mac_address", "physical_status", 
            "district", "pppoe_username"
        ];
        // Note: SQLite doesn't strictly support multiple dropColumn in older versions, 
        // but knex attempts to handle it. In the down of previous migrations it was used.
        for (let col of colsToDrop) {
            if (monitors.length > 0 && typeof monitors[0][col] !== 'undefined') {
                table.dropColumn(col);
            }
        }
    });
};

exports.down = async function (knex) {
    // Add columns back
    await knex.schema.alterTable("monitor", function (table) {
        table.float("latitude").nullable();
        table.float("longitude").nullable();
        table.string("device_role").defaultTo("standard");
        table.integer("upstream_data_id").nullable();
        table.string("data_cable_type").nullable();
        table.integer("upstream_power_id").nullable();
        table.string("power_cable_type").nullable();
        table.text("mac_address").nullable();
        table.text("physical_status").nullable();
        table.text("district").nullable();
        table.string("pppoe_username").nullable();
    });

    // We don't restore data in down migration for simplicity
    await knex.schema.dropTableIfExists("monitor_assets");
};
