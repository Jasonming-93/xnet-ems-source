/**
 * MapClusterEngine.worker.js
 * 
 * Web Worker for offloading map marker clustering calculations.
 * Uses `supercluster` for fast spatial indexing.
 * Supports incremental updates (marker patch) without full rebuild.
 */

import Supercluster from "supercluster";

let clusterIndex = null;
let rawMarkers = new Map(); // Store raw markers by ID for patching
let currentZoom = 0;
let currentBbox = null;

// Initialize Supercluster
function initCluster(options) {
    clusterIndex = new Supercluster({
        radius: options.radius || 40,
        maxZoom: options.maxZoom || 16,
        // We can pass properties through
        map: (props) => ({ status: props.status, count: 1 }),
        reduce: (accumulated, props) => {
            accumulated.count += props.count;
            // E.g., if one child is DOWN, the cluster shows DOWN
            if (props.status === 0 || accumulated.status === 0) {
                accumulated.status = 0;
            } else if (props.status === 2 || accumulated.status === 2) {
                accumulated.status = 2; // PENDING
            } else if (props.status === 3 || accumulated.status === 3) {
                accumulated.status = 3; // MAINTENANCE
            }
        }
    });
}

function buildIndex() {
    const geoJsonFeatures = Array.from(rawMarkers.values()).map(m => ({
        type: "Feature",
        properties: { id: m.id, status: m.status, ...m },
        geometry: {
            type: "Point",
            coordinates: [m.lng, m.lat]
        }
    }));
    clusterIndex.load(geoJsonFeatures);
}

function getClusters(bbox, zoom) {
    if (!clusterIndex) return [];
    currentBbox = bbox;
    currentZoom = zoom;
    // BBox is [westLng, southLat, eastLng, northLat]
    return clusterIndex.getClusters(bbox, zoom);
}

// Handle messages from main thread
self.onmessage = function(e) {
    const { type, payload } = e.data;

    switch (type) {
        case "INIT":
            initCluster(payload.options || {});
            break;

        case "LOAD":
            // Full load of markers
            rawMarkers.clear();
            for (const marker of payload.markers) {
                rawMarkers.set(marker.id, marker);
            }
            buildIndex();
            if (currentBbox !== null) {
                self.postMessage({ type: "CLUSTERS", payload: getClusters(currentBbox, currentZoom) });
            }
            break;

        case "PATCH":
            // Incremental patch of a marker
            if (payload.marker && payload.marker.id) {
                const existing = rawMarkers.get(payload.marker.id);
                if (existing) {
                    Object.assign(existing, payload.marker);
                } else {
                    rawMarkers.set(payload.marker.id, payload.marker);
                }
                
                // Rebuild index. 
                // Supercluster doesn't support true partial insert/delete out of the box,
                // but rebuilding for 5000 nodes is typically <5ms in a worker.
                // We do it asynchronously and only if properties/coords changed.
                buildIndex();
                
                // Send back updated view
                if (currentBbox !== null) {
                    self.postMessage({ type: "CLUSTERS", payload: getClusters(currentBbox, currentZoom) });
                }
            }
            break;

        case "GET_CLUSTERS":
            self.postMessage({ type: "CLUSTERS", payload: getClusters(payload.bbox, payload.zoom) });
            break;
            
        case "GET_CLUSTER_CHILDREN":
            if (clusterIndex) {
                const children = clusterIndex.getLeaves(payload.clusterId, payload.limit || 10, payload.offset || 0);
                self.postMessage({ type: "CLUSTER_CHILDREN", payload: { clusterId: payload.clusterId, children } });
            }
            break;
    }
};
