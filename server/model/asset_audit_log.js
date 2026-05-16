const { BeanModel } = require("redbean-node/dist/bean-model");

class AssetAuditLog extends BeanModel {
    toJSON() {
        return {
            id: this.id,
            monitor_id: this.monitor_id,
            user_id: this.user_id,
            username: this.username,
            old_values: this.old_values_json ? JSON.parse(this.old_values_json) : null,
            new_values: this.new_values_json ? JSON.parse(this.new_values_json) : null,
            ip_address: this.ip_address,
            source: this.source,
            created_at: this.created_at
        };
    }
}

module.exports = AssetAuditLog;
