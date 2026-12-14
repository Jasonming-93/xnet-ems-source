exports.up = async function (knex) {
    // 1. Add role & allowed_regions columns to user table (existing admins default to 'admin' / null = all regions)
    const hasRole = await knex.schema.hasColumn("user", "role");
    const hasAllowedRegions = await knex.schema.hasColumn("user", "allowed_regions");
    if (!hasRole || !hasAllowedRegions) {
        await knex.schema.alterTable("user", function (table) {
            if (!hasRole) {
                table.string("role", 32).notNullable().defaultTo("admin");
            }
            if (!hasAllowedRegions) {
                table.text("allowed_regions").nullable();
            }
        });
    }

    // 2. Create employee_audit_log table for recording who changed what
    const hasAudit = await knex.schema.hasTable("employee_audit_log");
    if (!hasAudit) {
        await knex.schema.createTable("employee_audit_log", function (table) {
            table.increments("id");
            table.integer("actor_user_id").nullable();
            table.string("actor_username", 100).notNullable();
            table.string("actor_role", 32).notNullable();
            table.string("action", 64).notNullable();
            table.string("target_type", 64).nullable();
            table.string("target_id", 64).nullable();
            table.string("region", 120).nullable();
            table.string("summary", 500).nullable();
            table.text("before_json").nullable();
            table.text("after_json").nullable();
            table.timestamp("created_at").defaultTo(knex.fn.now());

            table.index(["created_at"], "idx_emp_audit_created_at");
            table.index(["actor_user_id"], "idx_emp_audit_actor_user_id");
            table.index(["action"], "idx_emp_audit_action");
        });
    }
};

exports.down = async function (knex) {
    await knex.schema.dropTableIfExists("employee_audit_log");
};
