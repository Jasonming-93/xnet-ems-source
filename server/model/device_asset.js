const { BeanModel } = require("redbean-node/dist/bean-model");

class DeviceAsset extends BeanModel {
    /**
     * Return an object that ready to parse to JSON
     * @returns {object} Object ready to parse
     */
    toJSON() {
        return {
            id: this.id,
            monitor_id: this.monitor_id,
            asset_code: this.asset_code,
            serial_number: this.serial_number,
            model: this.model,
            vendor: this.vendor,
            install_date: this.install_date,
            customer_name: this.customer_name,
            contact: this.contact,
            location_note: this.location_note,
            maintenance_status: this.maintenance_status,
            warranty_expiry: this.warranty_expiry,
            notes: this.notes,
            tags_json: this.tags_json ? JSON.parse(this.tags_json) : [],
            custom_json: this.custom_json ? JSON.parse(this.custom_json) : {},
            created_at: this.created_at,
            updated_at: this.updated_at
        };
    }
}

module.exports = DeviceAsset;
