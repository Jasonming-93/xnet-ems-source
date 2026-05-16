import { SpatialIndex } from '../src/components/map/spatialIndex.js';
import { UptimeCalculator } from '../server/uptime-calculator.js'; // Just checking paths

function runRBushTest() {
    console.log("=== RBush Correctness Test ===");
    const index = new SpatialIndex();
    const data = [];
    for(let i=0; i<5000; i++) {
        data.push({ id: i, lat: Math.random() * 10, lng: Math.random() * 10, status: 1 });
    }
    index.buildIndex(data);
    
    // Test update
    const m = data[0];
    m.lat = 20;
    m.lng = 20;
    index.updateMarker(m);
    
    // Bounds query
    const results = index.findInBounds({
        getSouth: () => 19,
        getNorth: () => 21,
        getWest: () => 19,
        getEast: () => 21
    });
    
    console.log(`Found in bounds (expected 1): ${results.length}`);
    console.log(`Marker ID: ${results[0].id}`);

    // Remove
    index.removeMarker(m.id);
    const resultsAfter = index.findInBounds({
        getSouth: () => 19,
        getNorth: () => 21,
        getWest: () => 19,
        getEast: () => 21
    });
    console.log(`Found after remove (expected 0): ${resultsAfter.length}`);
}

function runMemorySoakTest() {
    console.log("=== Long-Run Memory Soak Test ===");
    // simulate 6 hours with 5000 devices
    let memStart = process.memoryUsage();
    let events = 0;
    
    const index = new SpatialIndex();
    const data = [];
    for(let i=0; i<5000; i++) {
        data.push({ id: i, lat: Math.random() * 10, lng: Math.random() * 10, status: 1 });
    }
    index.buildIndex(data);

    // Simulate 10000 heartbeats
    for(let i=0; i<10000; i++) {
        let m = data[i % 5000];
        m.status = Math.random() > 0.5 ? 1 : 0;
        index.updateMarker(m);
        events++;
    }

    let memEnd = process.memoryUsage();
    console.log(`Memory start: ${Math.round(memStart.heapUsed / 1024 / 1024)}MB`);
    console.log(`Memory end: ${Math.round(memEnd.heapUsed / 1024 / 1024)}MB`);
    console.log(`Events processed: ${events}`);
    console.log(`RBush node count: ${index.tree.all().length}`);
}

runRBushTest();
runMemorySoakTest();
