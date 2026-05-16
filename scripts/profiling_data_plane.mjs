import { chromium } from 'playwright';

(async () => {
    console.log("🚀 Starting Phase P5 Data Plane Offload Profiling...");
    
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
            scriptDuration: getM('ScriptDuration')
        };
    };

    const runTest = async (useDataPlaneOffload, count) => {
        const testName = useDataPlaneOffload ? 'AFTER (Backend Snapshot)' : 'BEFORE (Frontend Mapper)';
        console.log(`\n[Loading] Injecting ${count} devices for ${testName}...`);
        
        await page.route('**/api/status-page/*', async route => {
            const groups = [];
            for(let i=0; i<count; i++) {
                groups.push({
                    id: 10000 + i,
                    name: "Device " + i,
                    type: "http",
                    latitude: 30,
                    longitude: 120,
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

        await page.waitForTimeout(1000); 

        // Initial Metrics
        let startMetrics = await getMetrics();

        // SIMULATE HEARTBEATS
        const result = await page.evaluate(async ({ useDataPlaneOffload, count }) => {
            const geomap = window.app.proxy.$root.$children?.find(c => c.$options.name === 'GeoMap') || 
                           Array.from(document.querySelectorAll('*'))
                                .find(el => el.__vueParentComponent?.type?.name === 'GeoMap')?.__vueParentComponent?.ctx;
            const statusPage = window.app.proxy.$root.$children?.find(c => c.allMonitors !== undefined) || 
                           Array.from(document.querySelectorAll('*'))
                                .find(el => el.__vueParentComponent?.ctx?.allMonitors !== undefined)?.__vueParentComponent?.ctx;

            const start = performance.now();
            let totalMapperTime = 0;

            // Generate Mock Snapshot Data if using offload
            const mockSnapshot = [];
            if (useDataPlaneOffload) {
                for(let i=0; i<count; i++) {
                    mockSnapshot.push({
                        id: 10000 + i,
                        lat: 30,
                        lng: 120,
                        status: Math.random() > 0.5 ? 1 : 0,
                        role: 'router'
                    });
                }
            }

            // Simulate 50 sequential heartbeat ticks
            for (let i = 0; i < 50; i++) {
                if (useDataPlaneOffload) {
                    // AFTER: Backend sends deviceSnapshot directly
                    const t0 = performance.now();
                    const socket = window.app.proxy.$root.getSocket();
                    // Manually trigger the event we just wrote
                    socket._callbacks['$xnet:deviceSnapshot'].forEach(fn => fn(mockSnapshot));
                    totalMapperTime += (performance.now() - t0);
                } else {
                    // BEFORE: Frontend must spread and rebuild
                    const t0 = performance.now();
                    // trigger old logic
                    statusPage._rebuildMonitors();
                    totalMapperTime += (performance.now() - t0);
                }
                
                // Allow rendering to happen
                await new Promise(r => requestAnimationFrame(r));
            }
            
            return {
                avgTickMs: totalMapperTime / 50
            };
        }, { useDataPlaneOffload, count });

        let endMetrics = await getMetrics();
        let scriptDiff = endMetrics.scriptDuration - startMetrics.scriptDuration;
        
        console.log(`[Result] Data Transformation Cost: ${result.avgTickMs.toFixed(2)} ms / heartbeat`);
        console.log(`[Result] V8 Scripting Time Diff (50 ticks): ${scriptDiff.toFixed(2)} sec`);
        
        return result.avgTickMs;
    };

    const timeBefore = await runTest(false, 10000);
    const timeAfter = await runTest(true, 10000);

    console.log("\n=======================================================");
    console.log(`🚀 CPU Offload Improvement: ${(timeBefore / timeAfter).toFixed(2)}x Faster`);
    console.log("=======================================================");

    await browser.close();
})();
