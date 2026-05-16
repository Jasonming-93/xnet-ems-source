import { chromium } from 'playwright';

(async () => {
    console.log("🚀 Starting Phase P4-B Interaction Profiling...");
    
    const browser = await chromium.launch({ 
        headless: true,
        args: ['--enable-precise-memory-info'] 
    });
    const page = await browser.newPage();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');

    const getMetrics = async () => {
        const perf = await cdp.send('Performance.getMetrics');
        const getM = (name) => perf.metrics.find(m => m.name === name)?.value || 0;
        return {
            jsHeapMb: (getM('JSHeapUsedSize') / 1024 / 1024).toFixed(2),
            nodes: getM('Nodes'),
            eventListeners: getM('JSEventListeners')
        };
    };

    const loadWithDevices = async (count) => {
        console.log(`\n[Loading] Injecting ${count} devices...`);
        await page.route('**/api/status-page/*', async route => {
            const groups = [];
            for(let i=0; i<count; i++) {
                groups.push({
                    id: 10000 + i,
                    name: "Device " + i,
                    type: "http",
                    // spread across a reasonable viewport to test culling
                    latitude: 30 + (Math.random() - 0.5) * 2,
                    longitude: 120 + (Math.random() - 0.5) * 2,
                    role: "router",
                    status: 1
                });
            }
            
            await route.fulfill({ 
                status: 200,
                contentType: 'application/json',
                json: {
                    config: { showMap: true, showTags: true },
                    publicGroupList: [{ name: "StressGroup", monitorList: groups }],
                    maintenanceList: [],
                    incident: null
                }
            });
        });

        await page.route('**/api/status-page/heartbeat/*', async route => {
            await route.fulfill({ 
                status: 200,
                contentType: 'application/json',
                json: { heartbeatList: {} }
            });
        });

        await page.goto('http://localhost:3000/status/default', { waitUntil: 'networkidle' });
        
        // Force the app to use canvas mode
        await page.evaluate(() => {
            if (!window.__vite_plugin_react_preamble_installed__) {
                try { Object.defineProperty(import.meta.env, 'VITE_GIS_RENDER_MODE', { value: 'canvas', writable: true }); } catch(e) {}
            }
        });

        await page.waitForFunction(() => window.app !== undefined);
        
        await page.evaluate(() => {
            const geomap = window.app.proxy.$root.$children?.find(c => c.$options.name === 'GeoMap') || 
                           Array.from(document.querySelectorAll('*'))
                                .find(el => el.__vueParentComponent?.type?.name === 'GeoMap')?.__vueParentComponent?.ctx;
            if (geomap && geomap.markerRenderer && geomap.markerRenderer.constructor.name !== 'CanvasRenderer') {
                geomap.markerRenderer.destroy();
            }
            window._geomap = geomap;
        });

        await page.waitForTimeout(3000); 
    };

    // ----------------------------------------------------
    // Test A: 5000 devices mousemove spam
    // ----------------------------------------------------
    await loadWithDevices(5000);
    console.log("\n[Test A] 5000 devices mousemove spam...");
    
    const testA = await page.evaluate(async () => {
        const layer = window._geomap.markerRenderer.canvasLayer;
        const start = performance.now();
        let hitCount = 0;
        
        // Simulate 1000 mousemoves
        for (let i = 0; i < 1000; i++) {
            // we simulate the spatial query directly to measure its isolated CPU cost
            const lat = 30 + (Math.random() - 0.5) * 2;
            const lng = 120 + (Math.random() - 0.5) * 2;
            const hit = layer.spatialIndex.findNearest(lat, lng, 0.005);
            if (hit) hitCount++;
        }
        
        const end = performance.now();
        return { totalMs: end - start, avgMs: (end - start)/1000, hitCount };
    });
    console.log(`[Result A] Nearest Query Time: ${testA.avgMs.toFixed(4)} ms/op (Total: ${testA.totalMs.toFixed(2)}ms for 1000 queries)`);

    // ----------------------------------------------------
    // Test B: 5000 devices zoom in/out torture
    // ----------------------------------------------------
    console.log("\n[Test B] 5000 devices viewport culling & redraw torture...");
    const testB = await page.evaluate(async () => {
        const layer = window._geomap.markerRenderer.canvasLayer;
        const map = window._geomap.map;
        
        let totalRedrawMs = 0;
        let totalCullMs = 0;
        let visibleCountSum = 0;
        
        for (let i = 0; i < 50; i++) {
            const zoom = 10 + Math.floor(Math.random() * 8);
            map.setZoom(zoom, { animate: false });
            
            const startCull = performance.now();
            const padBounds = map.getBounds().pad(0.1);
            const visibleMarkers = layer.spatialIndex.findInBounds(padBounds);
            const cullTime = performance.now() - startCull;
            
            totalCullMs += cullTime;
            visibleCountSum += visibleMarkers.length;
            
            // force redraw synchronously for profiling
            const startRedraw = performance.now();
            layer._redraw();
            totalRedrawMs += (performance.now() - startRedraw);
        }
        
        return { 
            avgCullMs: totalCullMs / 50, 
            avgRedrawMs: totalRedrawMs / 50,
            avgVisible: visibleCountSum / 50
        };
    });
    console.log(`[Result B] Viewport Cull: ${testB.avgCullMs.toFixed(3)} ms/op | Redraw Time: ${testB.avgRedrawMs.toFixed(3)} ms/op | Avg Visible: ${Math.round(testB.avgVisible)}`);

    // ----------------------------------------------------
    // Test C: 10000 mock devices
    // ----------------------------------------------------
    await loadWithDevices(10000);
    console.log("\n[Test C] 10000 mock devices scale limit...");
    
    let metrics10k = await getMetrics();
    console.log(`[10k Devices] Memory: ${metrics10k.jsHeapMb}MB | DOM Nodes: ${metrics10k.nodes} | Listeners: ${metrics10k.eventListeners}`);
    
    const testC = await page.evaluate(async () => {
        const layer = window._geomap.markerRenderer.canvasLayer;
        const map = window._geomap.map;
        
        const startCull = performance.now();
        const padBounds = map.getBounds().pad(0.1);
        const visibleMarkers = layer.spatialIndex.findInBounds(padBounds);
        const cullTime = performance.now() - startCull;
        
        const startQuery = performance.now();
        layer.spatialIndex.findNearest(30, 120, 0.005);
        const queryTime = performance.now() - startQuery;
        
        return { cullTime, queryTime, visibleCount: visibleMarkers.length };
    });
    console.log(`[Result C] 10K Culling: ${testC.cullTime.toFixed(3)} ms | 10K Nearest Query: ${testC.queryTime.toFixed(3)} ms`);

    console.log("\n✅ Profiling Complete.");
    await browser.close();
})();
