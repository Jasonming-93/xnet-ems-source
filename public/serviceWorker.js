self.addEventListener("install", function (event) {
    self.skipWaiting();
});

// Clear old caches from vite-plugin-pwa
self.addEventListener("activate", function (event) {
    event.waitUntil(
        (async function () {
            const cacheNames = await caches.keys();
            for (const cacheName of cacheNames) {
                await caches.delete(cacheName);
            }
            await self.clients.claim();
        })()
    );
});

// Receive push notifications
self.addEventListener("push", function (event) {
    if (self.Notification?.permission !== "granted") {
        console.error("Notifications aren't supported or permission not granted!");
        return;
    }

    if (event.data) {
        let message = event.data.json();
        try {
            self.registration.showNotification(message.title, {
                body: message.body,
            });
        } catch (error) {
            console.error("Failed to show notification:", error);
        }
    }
});

// [P5] 离线地图瓦片机制：拦截并缓存 Leaflet 地图切片
const MAP_CACHE_NAME = "xnet-map-tiles-v1";
self.addEventListener("fetch", function (event) {
    const url = new URL(event.request.url);
    
    // 判断是否为地图瓦片请求 (OSM 或 ArcGIS)
    const isMapTile = 
        url.hostname.includes("tile.openstreetmap.org") || 
        url.hostname.includes("arcgisonline.com");

    if (isMapTile && event.request.method === "GET") {
        event.respondWith(
            caches.match(event.request).then((cachedResponse) => {
                if (cachedResponse) {
                    return cachedResponse; // 命中缓存，直接返回（支持断网）
                }
                // 未命中，去网络请求，成功后存入缓存
                return fetch(event.request).then((networkResponse) => {
                    // 只缓存成功的请求
                    if (networkResponse && networkResponse.status === 200) {
                        const responseToCache = networkResponse.clone();
                        caches.open(MAP_CACHE_NAME).then((cache) => {
                            cache.put(event.request, responseToCache);
                        });
                    }
                    return networkResponse;
                }).catch(() => {
                    // 如果断网且没有缓存，返回一个透明占位图或让其走浏览器默认失败机制
                    return new Response();
                });
            })
        );
    }
});
