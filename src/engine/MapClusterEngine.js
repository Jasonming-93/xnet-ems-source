/**
 * MapClusterEngine.js
 * 
 * Wrapper for MapClusterEngine.worker.js to provide a clean asynchronous API
 * for the EMS UI overlay components.
 */

// Import worker via Vite worker syntax
import ClusterWorker from './MapClusterEngine.worker.js?worker';

class MapClusterEngine {
    constructor() {
        this.worker = new ClusterWorker();
        this.messageCounter = 0;
        this.callbacks = new Map();
        
        // Ensure only one active subscription for clusters updates
        this.onClustersUpdated = null;

        this.worker.onmessage = (e) => {
            const { type, payload } = e.data;
            if (type === "CLUSTERS") {
                if (this.onClustersUpdated) {
                    this.onClustersUpdated(payload);
                }
            } else if (type === "CLUSTER_CHILDREN") {
                const cb = this.callbacks.get(payload.clusterId);
                if (cb) {
                    cb(payload.children);
                    this.callbacks.delete(payload.clusterId);
                }
            }
        };
    }

    init(options = {}) {
        this.worker.postMessage({ type: "INIT", payload: { options } });
    }

    /**
     * Load initial markers and trigger an update
     */
    load(markers) {
        this.worker.postMessage({ type: "LOAD", payload: { markers } });
    }

    /**
     * Perform an incremental update (Object.assign) to an existing marker
     */
    patch(marker) {
        this.worker.postMessage({ type: "PATCH", payload: { marker } });
    }

    /**
     * Request clusters for current viewport
     */
    requestClusters(bbox, zoom) {
        this.worker.postMessage({ type: "GET_CLUSTERS", payload: { bbox, zoom } });
    }

    /**
     * Get leaves (children) of a cluster
     */
    getClusterChildren(clusterId, limit = 10, offset = 0) {
        return new Promise((resolve) => {
            this.callbacks.set(clusterId, resolve);
            this.worker.postMessage({ type: "GET_CLUSTER_CHILDREN", payload: { clusterId, limit, offset } });
        });
    }
    
    destroy() {
        this.worker.terminate();
    }
}

export const mapClusterEngine = new MapClusterEngine();
