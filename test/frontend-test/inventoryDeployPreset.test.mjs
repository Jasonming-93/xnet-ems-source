import { describe, test } from "node:test";
import assert from "node:assert";
import { buildInventoryDeployPreset } from "../../src/services/InventoryDeployPreset.js";

describe("InventoryDeployPreset — /add?inventoryAssetId= auto-fill", () => {
    test("generates IP-only name '<IP>', http://<IP>, type='ping', hostname='<IP>' even when region is present", () => {
        const asset = {
            id: 7,
            asset_code: "172.16.11.41",
            mac_address: "AA:BB:CC:11:00:41",
            device_type: "standard",
            warehouse_location: "Brookside",
            latitude: -1.2921,
            longitude: 36.8219,
            custom_json: JSON.stringify({
                monitor_type: "http",
                hostname: "http://172.16.11.41",
                last_known_ip: "172.16.11.41",
                region: "Brookside",
            }),
        };

        const preset = buildInventoryDeployPreset(asset, [{ id: 12, name: "Brookside" }]);
        assert.strictEqual(preset.type, "ping");
        assert.strictEqual(preset.name, "172.16.11.41");
        assert.strictEqual(preset.hostname, "172.16.11.41");
        assert.strictEqual(preset.url, "http://172.16.11.41");
        assert.strictEqual(preset.district, "Brookside");
        assert.strictEqual(preset.parent, 12);
        assert.strictEqual(preset.macAddress, "AA:BB:CC:11:00:41");
        assert.strictEqual(preset.device_role, "standard");
        assert.strictEqual(preset.interval, 60);
        assert.strictEqual(preset.maxretries, 2);
        assert.strictEqual(preset.timeout, 10);
        assert.strictEqual(preset.resendInterval, 0);
        assert.strictEqual(preset.latitude, -1.2921);
        assert.strictEqual(preset.longitude, 36.8219);
    });

    test("uses only IP for name when region is empty or 'default'", () => {
        const asset = {
            id: 8,
            asset_code: "172.16.10.25",
            mac_address: "AA:BB:CC:10:00:25",
            warehouse_location: null,
            custom_json: JSON.stringify({
                last_known_ip: "172.16.10.25",
                discovery_region: "default",
            }),
        };

        const preset = buildInventoryDeployPreset(asset, []);
        assert.strictEqual(preset.type, "ping");
        assert.strictEqual(preset.name, "172.16.10.25");
        assert.strictEqual(preset.hostname, "172.16.10.25");
        assert.strictEqual(preset.url, "http://172.16.10.25");
        assert.strictEqual(preset.district, "");
        assert.strictEqual(preset.parent, null);
        assert.strictEqual(preset.interval, 60);
        assert.strictEqual(preset.maxretries, 2);
        assert.strictEqual(preset.timeout, 10);
        assert.strictEqual(preset.resendInterval, 0);
    });

    test("extracts IP-only name when legacy asset_code has region prefix", () => {
        const asset = {
            id: 9,
            asset_code: "Brookside 172.16.11.42",
            warehouse_location: "Brookside",
            custom_json: JSON.stringify({ last_known_ip: "172.16.11.42" }),
        };

        const preset = buildInventoryDeployPreset(asset, []);
        assert.strictEqual(preset.name, "172.16.11.42");
        assert.strictEqual(preset.hostname, "172.16.11.42");
        assert.strictEqual(preset.url, "http://172.16.11.42");
        assert.strictEqual(preset.interval, 60);
        assert.strictEqual(preset.maxretries, 2);
        assert.strictEqual(preset.timeout, 10);
        assert.strictEqual(preset.resendInterval, 0);
    });

    test("returns standard monitor parameter defaults when asset is null", () => {
        const preset = buildInventoryDeployPreset(null, []);
        assert.strictEqual(preset.type, "ping");
        assert.strictEqual(preset.interval, 60);
        assert.strictEqual(preset.maxretries, 2);
        assert.strictEqual(preset.timeout, 10);
        assert.strictEqual(preset.resendInterval, 0);
        assert.strictEqual(preset.latitude, null);
        assert.strictEqual(preset.longitude, null);
    });

    test("ignores out-of-range coordinates gracefully", () => {
        const preset = buildInventoryDeployPreset({
            asset_code: "172.16.11.50",
            latitude: 95.5,
            longitude: -200,
        }, []);
        assert.strictEqual(preset.latitude, null);
        assert.strictEqual(preset.longitude, null);
    });

    test("uses PPPoE username (not IP) and push monitor type for pppoe_customer assets", () => {
        const asset = {
            id: 21,
            asset_code: "alice.ndungu",
            device_type: "pppoe_customer",
            warehouse_location: "Brookside",
            latitude: -1.2602,
            longitude: 36.8012,
            custom_json: JSON.stringify({
                pppoe_username: "alice.ndungu",
                last_known_ip: "192.168.185.11",
                pppoe_caller_id: "AA:BB:CC:B1:01:01",
                region: "Brookside",
            }),
        };

        const preset = buildInventoryDeployPreset(asset, []);
        assert.strictEqual(preset.type, "push");
        assert.strictEqual(preset.name, "alice.ndungu");
        assert.strictEqual(preset.hostname, "192.168.185.11");
        assert.strictEqual(preset.device_role, "pppoe_customer");
        assert.strictEqual(preset.macAddress, "AA:BB:CC:B1:01:01");
        assert.strictEqual(preset.district, "Brookside");
        assert.strictEqual(preset.latitude, -1.2602);
        assert.strictEqual(preset.longitude, 36.8012);
    });
});
