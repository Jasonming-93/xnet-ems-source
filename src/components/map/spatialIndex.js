import RBush from 'rbush';

/**
 * 空间索引管理器
 * 用于大规模 Canvas Markers 的视口剔除与点击检测
 */
export class SpatialIndex {
    constructor() {
        this.tree = new RBush(9); // 节点大小 9，平衡查找与插入性能
        this.markerMap = new Map(); // id -> item
    }

    /**
     * 全量构建索引
     * @param {Array} markers 
     */
    buildIndex(markers) {
        this.tree.clear();
        this.markerMap.clear();

        const items = markers.map(m => {
            const item = {
                minX: m.lng,
                minY: m.lat,
                maxX: m.lng,
                maxY: m.lat,
                data: m
            };
            this.markerMap.set(String(m.id), item);
            return item;
        });

        this.tree.load(items);
    }

    /**
     * 更新单个 marker (支持局部刷新架构)
     * @param {Object} m marker 数据 
     */
    updateMarker(m) {
        const idStr = String(m.id);
        const existing = this.markerMap.get(idStr);
        if (existing) {
            this.tree.remove(existing);
        }
        const item = {
            minX: m.lng,
            minY: m.lat,
            maxX: m.lng,
            maxY: m.lat,
            data: m
        };
        this.markerMap.set(idStr, item);
        this.tree.insert(item);
    }

    removeMarker(id) {
        const idStr = String(id);
        const existing = this.markerMap.get(idStr);
        if (existing) {
            this.tree.remove(existing);
            this.markerMap.delete(idStr);
        }
    }

    /**
     * 获取视口内的 markers (Viewport Culling)
     * @param {Object} bounds Leaflet LatLngBounds
     */
    findInBounds(bounds) {
        const result = this.tree.search({
            minX: bounds.getWest(),
            minY: bounds.getSouth(),
            maxX: bounds.getEast(),
            maxY: bounds.getNorth()
        });
        return result.map(item => item.data);
    }

    /**
     * 查找最近的 marker (用于点击/Hover检测)
     * @param {Number} lat 
     * @param {Number} lng 
     * @param {Number} tolerance 容差范围 (度)
     */
    findNearest(lat, lng, tolerance = 0.001) {
        // 创建一个小 bounding box 进行搜索
        const results = this.tree.search({
            minX: lng - tolerance,
            minY: lat - tolerance,
            maxX: lng + tolerance,
            maxY: lat + tolerance
        });

        if (results.length === 0) return null;

        // 在搜索结果中找欧氏距离最近的点 (对于小范围，近似计算即可)
        let nearest = null;
        let minDist = Infinity;

        for (const item of results) {
            const dx = item.data.lng - lng;
            const dy = item.data.lat - lat;
            const dist = dx * dx + dy * dy;
            if (dist < minDist) {
                minDist = dist;
                nearest = item.data;
            }
        }

        return nearest;
    }

    clear() {
        this.tree.clear();
        this.markerMap.clear();
    }
}
