const fs = require('fs');
const path = require('path');

const langDir = path.join(__dirname, 'src/lang');

const keysToAdd = {
    "Inventory Center": "Inventory Center",
    "Pre-configured Monitor Pool — devices staged for deployment": "Pre-configured Monitor Pool — devices staged for deployment",
    "Register Device": "Register Device",
    "Register Device to Inventory": "Register Device to Inventory",
    "In Stock": "In Stock",
    "Name / MAC": "Name / MAC",
    "Role": "Role",
    "Action": "Action",
    "Deploy": "Deploy",
    "Unbind": "Unbind",
    "Search name, MAC, hostname, type...": "Search name, MAC, hostname, type…",
    "No assets matching the criteria.": "No assets matching the criteria.",
    "Loading inventory...": "Loading inventory…",
    "Failed to load inventory.": "Failed to load inventory.",
    "registered. Ready for next device.": "registered. Ready for next device.",
    "confirmUnbindAsset": "Unbind \"{name}\" from its Monitor? The Monitor will NOT be deleted.",
    "Link from Inventory": "Link from Inventory",
    "Region": "Region",
    "inv_no_region": "— No Region —",
    "inv_no_tags": "— No Tags —",
    "inv_all_regions": "All Regions",
    "inv_select_region": "Select Region...",
    "inv_click_to_expand": "Click to expand and select device...",
    "inv_search_ip_suffix": "Search Intranet IP suffix...",
    "inv_state_inventory": "In Inventory",
    "inv_state_deployed": "Deployed",
    "inv_state_maintenance": "Maintenance",
    "inv_state_retired": "Retired",
    "inv_unassigned": "Unassigned / In-Stock",
    "no_upstream_node": "No Upstream / Root",
    "not_configured": "Not Configured",
    "no_upstream_power": "Independent / Local Power",
    "Ungrouped": "Ungrouped",
    "geoCoordinates": "Coordinates",
    "Latitude": "Latitude",
    "Longitude": "Longitude",
    "map_ip_rough_location": "📍 IP rough location (approx 10km). Please manual fine-tune.",
    "map_auto_locate_hint": "Auto-locate and fine-tune",
    "navigate_here": "Navigate",
    "admin_dashboard": "Admin Dashboard",
    "map_edit_mode_on": "Drag-to-edit mode enabled",
    "map_edit_mode_off": "Exited edit mode",
    "map_save_success": "Saved successfully ✓",
    "map_save_fail": "Save failed",
    "auto_add_by_tags": "Auto-add Devices by Tags",
    "Default Group": "Default Group",
    "auto_add_success": "Successfully added {count} monitors!",
    "auto_add_none_found": "No matching tags found for unadded monitors.",
    "confirmDeleteAssetAndMonitor": "⚠️ WARNING: Deleting this asset will also remove its map markers and all associated monitor configurations!"
};

const files = fs.readdirSync(langDir).filter(f => f.endsWith('.json') && f !== 'zh-CN.json' && f !== 'en.json');

for (const file of files) {
    const filePath = path.join(langDir, file);
    try {
        const content = fs.readFileSync(filePath, 'utf8');
        const json = JSON.parse(content);
        
        let modified = false;
        for (const [key, value] of Object.entries(keysToAdd)) {
            if (!(key in json)) {
                json[key] = value;
                modified = true;
            }
        }
        
        if (modified) {
            fs.writeFileSync(filePath, JSON.stringify(json, null, 4) + '\n', 'utf8');
            console.log(`Updated ${file}`);
        }
    } catch (e) {
        console.error(`Error processing ${file}: ${e.message}`);
    }
}
console.log('Done!');
