import test from "node:test";
import assert from "node:assert";
import { toStandardDevice, buildStandardDeviceList } from "../../src/adapters/deviceAdapter.js";

test("toStandardDevice - basic mapping", (t) => {
    const rawMonitor = {
        id: 1,
        name: "Test Node",
        latitude: "1.23",
        longitude: "4.56",
        device_role: "switch",
        macAddress: "AA:BB:CC:DD:EE:FF",
        district: "Zone A"
    };
    
    const device = toStandardDevice(rawMonitor, 1, "2023-01-01", 100);
    
    assert.strictEqual(device.id, 1);
    assert.strictEqual(device.name, "Test Node");
    assert.strictEqual(device.lat, 1.23);
    assert.strictEqual(device.lng, 4.56);
    assert.strictEqual(device.status, 1);
    assert.strictEqual(device.role, "switch");
    assert.strictEqual(device.mac, "AA:BB:CC:DD:EE:FF");
    assert.strictEqual(device.district, "Zone A");
});

test("toStandardDevice - missing coordinates returns null", (t) => {
    const rawMonitor = { id: 1, name: "Test Node" };
    const device = toStandardDevice(rawMonitor, 1, null, null);
    assert.strictEqual(device, null);
});

test("toStandardDevice - upstream links and cables", (t) => {
    const rawMonitor = {
        id: 1,
        latitude: "0", longitude: "0",
        upstream_data_id: "2",
        data_cable_type: "cat6",
        upstream_power_id: "3",
        power_cable_type: "12v"
    };
    const device = toStandardDevice(rawMonitor, 1, null, null);
    assert.strictEqual(device.upstream.dataId, 2);
    assert.strictEqual(device.upstream.powerId, 3);
    assert.strictEqual(device.links.data, "cat6");
    assert.strictEqual(device.links.power, "12v");
});
