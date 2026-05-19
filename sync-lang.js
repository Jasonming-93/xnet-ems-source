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
    "Link from Inventory": "Link from Inventory"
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
