import { chromium } from 'playwright';

async function run() {
    console.log("🚀 Starting Profiling Audit...");
    let browser;
    try {
        browser = await chromium.launch({ 
            headless: true,
            channel: 'chrome' // Use system chrome instead of bundled chromium
        });
    } catch(e) {
        console.error("Browser launch failed", e);
        return;
    }
    const page = await browser.newPage();
    page.on('console', msg => console.log('[BROWSER]', msg.text()));
    const client = await page.context().newCDPSession(page);
    await client.send('Performance.enable');

    const getMetrics = async () => {
        // Trigger GC to get accurate heap size
        await client.send('HeapProfiler.enable');
        await client.send('HeapProfiler.collectGarbage');
        await client.send('HeapProfiler.disable');

        const metrics = await client.send('Performance.getMetrics');
        const jsHeap = metrics.metrics.find(m => m.name === 'JSHeapUsedSize').value;
        const nodes = metrics.metrics.find(m => m.name === 'Nodes').value;
        const eventListeners = metrics.metrics.find(m => m.name === 'JSEventListeners').value;
        return {
            jsHeapMb: (jsHeap / 1024 / 1024).toFixed(2),
            nodes,
            eventListeners
        };
    };

    const loadWithDevices = async (count) => {
        console.log(`\n[Loading] Injecting ${count} devices via API intercept...`);
        await page.route('**/api/status-page/*', async route => {
            const groups = [];
            const heartbeats = {};
            for(let i=0; i<count; i++) {
                groups.push({
                    id: 10000 + i,
                    name: "Device " + i,
                    type: "http",
                    latitude: 30 + (Math.random() - 0.5) * 10,
                    longitude: 120 + (Math.random() - 0.5) * 10,
                    role: "router",
                    status: 1
                });
                heartbeats[10000 + i] = [{ status: 1, time: Date.now(), ping: 10 }];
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
            const heartbeats = {};
            for(let i=0; i<count; i++) {
                heartbeats[10000 + i] = [{ status: 1, time: Date.now(), ping: 10 }];
            }
            await route.fulfill({ 
                status: 200,
                contentType: 'application/json',
                json: { heartbeatList: heartbeats }
            });
        });

        await page.goto('http://localhost:3000/status/default', { waitUntil: 'networkidle' });
        
        // Force the app to use canvas mode in development
        await page.evaluate(() => {
            if (!window.__vite_plugin_react_preamble_installed__) {
                // If vite exposes env:
                try {
                    Object.defineProperty(import.meta.env, 'VITE_GIS_RENDER_MODE', { value: 'canvas', writable: true });
                } catch(e) {}
            }
        });
        // We will just patch the process.env natively by running the dev server with VITE_GIS_RENDER_MODE=canvas, but we can also mock it in the app if needed.
        await page.waitForFunction(() => window.app !== undefined);
        
        // Force the render mode to canvas dynamically
        await page.evaluate(() => {
            const geomap = window.app.proxy.$root.$children?.find(c => c.$options.name === 'GeoMap') || 
                           Array.from(document.querySelectorAll('*'))
                                .find(el => el.__vueParentComponent?.type?.name === 'GeoMap')?.__vueParentComponent?.ctx;
            if (geomap && geomap.markerRenderer && geomap.markerRenderer.constructor.name !== 'CanvasRenderer') {
                geomap.markerRenderer.destroy();
                // Dynamic import is hard here, so we must rely on env var.
            }
        });

        await page.waitForTimeout(5000); // let GeoMap render
    };

    // ----------------------------------------------------
    // Base Case (0 extra devices)
    // ----------------------------------------------------
    await page.goto('http://localhost:3000/status/default', { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.app !== undefined);
    await page.waitForTimeout(2000);
    const baseMetrics = await getMetrics();
    console.log(`[Base] Memory: ${baseMetrics.jsHeapMb}MB | DOM Nodes: ${baseMetrics.nodes} | Listeners: ${baseMetrics.eventListeners}`);

    // ----------------------------------------------------
    // Case A: 1000 devices idle
    // ----------------------------------------------------
    await loadWithDevices(1000);
    
    // Debug why nodes aren't increasing
    const geomapState = await page.evaluate(() => {
        const markers = document.querySelectorAll('.leaflet-marker-icon');
        return markers.length;
    });
    console.log(`[DEBUG] Leaflet Markers Rendered: ${geomapState}`);

    let metricsA = await getMetrics();
    console.log(`[Case A - 1000 Idle] Memory: ${metricsA.jsHeapMb}MB | DOM Nodes: ${metricsA.nodes} | Listeners: ${metricsA.eventListeners}`);

    // ----------------------------------------------------
    // Case B: Popup spam
    // ----------------------------------------------------
    console.log("\n[Case B] Simulating popup spam (200 times)...");
    await page.evaluate(async () => {
        // Find leaflet map instance if needed, or just mock popup clicks.
        // X-NET uses 'xnet:open-popup' or we can just trigger marker clicks.
        // Let's see if we can trigger leaflet popup
        const geomap = document.querySelector('.leaflet-container');
        if (geomap) {
            for(let i=0; i<200; i++) {
               const markers = document.querySelectorAll('.leaflet-marker-icon');
               if (markers.length > 0) {
                   markers[i % markers.length].click();
                   await new Promise(r => setTimeout(r, 10));
               }
            }
        }
    });
    // Force garbage collection if possible, or just wait
    await page.waitForTimeout(2000);
    let metricsB = await getMetrics();
    console.log(`[Case B - Popup Spam] Memory: ${metricsB.jsHeapMb}MB | DOM Nodes: ${metricsB.nodes} | Listeners: ${metricsB.eventListeners}`);

    // ----------------------------------------------------
    // Case C: Route switching torture
    // ----------------------------------------------------
    console.log("\n[Case C] Route switching torture (20 times)...");
    await page.evaluate(async () => {
        const router = window.app.proxy.$router;
        for(let i=0; i<20; i++) {
            router.push('/dashboard');
            await new Promise(r => setTimeout(r, 100));
            router.push('/status/default');
            await new Promise(r => setTimeout(r, 100));
        }
    });
    await page.waitForTimeout(2000);
    let metricsC = await getMetrics();
    console.log(`[Case C - Route Switch] Memory: ${metricsC.jsHeapMb}MB | DOM Nodes: ${metricsC.nodes} | Listeners: ${metricsC.eventListeners}`);

    // ----------------------------------------------------
    // Limits Test (3000 -> 5000)
    // ----------------------------------------------------
    await loadWithDevices(3000);
    let metrics3k = await getMetrics();
    console.log(`[3000 Devices] Memory: ${metrics3k.jsHeapMb}MB | DOM Nodes: ${metrics3k.nodes} | Listeners: ${metrics3k.eventListeners}`);

    await loadWithDevices(5000);
    let metrics5k = await getMetrics();
    console.log(`[5000 Devices] Memory: ${metrics5k.jsHeapMb}MB | DOM Nodes: ${metrics5k.nodes} | Listeners: ${metrics5k.eventListeners}`);

    await browser.close();
    console.log("✅ Done.");
}

run().catch(console.error);
