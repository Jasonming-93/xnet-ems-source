# X-NET EMS: FINAL ARCHITECTURE

> 本文档标记了 X-NET EMS 系统的架构收口（Architecture Consolidation）。
> 此架构是**最终收敛态**，所有遗留代码、实验性分支、兼容性回退已被永久移除。
> 任何新功能的添加，**绝对禁止**破坏此单向、单一数据流架构。

---

## 1. 唯一数据流 (Single Data Pipeline)

整个地图与监控状态的流转被收敛至唯一路径，禁止绕过或二次封装：

```text
[Uptime Kuma Core] (Socket.io Emit)
       ↓
[src/mixins/socket.js] (WebSocket TCP 保证严格顺序 FIFO)
       ↓
$root.monitorList (Vuex / Root State)
       ↓
[GeoMap.vue] (Vue Watcher: 响应指纹变更)
       ↓
CanvasRenderer.render(monitorArray)
```

**Never Rule:** 绝对禁止在服务端二次聚合所谓的 "Projection Snapshot"，因为 TCP WebSocket 天然防乱序，且前端 `Object.entries` 覆盖合并时间复杂度为 $O(K)$（K 为增量变更数）。

---

## 2. 唯一渲染路径 (Single Render Path)

系统已经删除了 `DOMRenderer` 及其相关遗留代码，并移除了 `VITE_GIS_RENDER_MODE` 的环境变量回退逻辑。

```mermaid
graph TD
    A[GeoMap.vue] -->|Only Instantiates| B(CanvasRenderer)
    B -->|Diff Patch| C(CanvasMarkerLayer)
    B -->|Line Connect| D(TopologyLineSystem)
```

**Never Rule:** 绝对禁止引入第二套渲染逻辑（如基于 Leaflet 原生 DOM Marker 的渲染）。系统能力上限由 Canvas 与 RBush 承担（支持 5000+ 设备）。

---

## 3. 生命周期图 (Lifecycle)

```mermaid
sequenceDiagram
    participant GM as GeoMap.vue
    participant CR as CanvasRenderer
    participant CL as CanvasMarkerLayer
    participant RB as SpatialIndex

    GM->>CR: new CanvasRenderer(map)
    CR->>CL: new CanvasMarkerLayer().addTo(map)
    CL->>RB: new SpatialIndex()
    
    GM->>CR: updateMarkers(monitors)
    CR->>CL: render(monitors)
    CL->>RB: updateMarker(m) / tree.insert()
    CL->>CL: requestAnimationFrame(redraw)
```

---

## 4. Destroy 流程 (Garbage Collection)

内存泄漏的根源在于异步回调与分离 DOM（Detached DOM）。X-NET EMS 的销毁链路是同步强制链：

1. `GeoMap.beforeUnmount` 触发 `markerRenderer.destroy()`。
2. `CanvasRenderer.destroy()` 强制执行 `render(null, this._activePopupContainer)` 彻底销毁 Vue VNode。
3. `CanvasMarkerLayer.onRemove()` 强制 `cancelAnimationFrame(this._animationFrameId)`。
4. `SpatialIndex.clear()` 释放 RBush 树的所有对象引用。

**Never Rule:** 绝对禁止在全局 `window` 或 `document` 上挂载与地图节点直接相关的监听器（除 `xnet:coords-updated` 外，但必须在 `beforeUnmount` 解绑）。

---

## 5. Socket 流程

数据接收严格由 `mixins/socket.js` 管理。

* **事件1：`monitorList`** -> 全量覆盖
* **事件2：`updateMonitorIntoList`** -> 局部覆盖 `Object.entries(data).forEach(...)`

**Never Rule:** 绝对禁止在业务组件（如 `GeoMap` 或 `CanvasRenderer`）中自己监听 Socket 回调。所有的状态改变必须反映在全局 Store，再通过 Props 或 Watcher 流入渲染器。

---

## 6. Popup 流程 (Popup System)

Popup 被收敛为**单实例 VNode 挂载**：

1. 点击 Canvas 时，由 `SpatialIndex.findNearest` 找到节点。
2. 触发 `CanvasRenderer._openPopupForMonitor`。
3. Vue 组件 `MapPopup.vue` 被挂载到一个独立的、未脱离生命周期管理的 `div` 容器上（`_activePopupContainer`）。
4. 将该容器通过 Leaflet `setContent` 喂给唯一弹窗 `_leafletPopup`。
5. 弹窗关闭时触发 `render(null, container)` 强制回收。

**Never Rule:** 绝对禁止每个节点预先生成自己的 Popup DOM。全局只能同时存在 1 个正在 Render 的 Popup 容器。

---

## 7. Spatial Index 流程

`CanvasMarkerLayer` 是盲目的像素绘制器，所有逻辑判断下沉到 `SpatialIndex` (RBush)：

* **渲染剔除 (Viewport Culling):** `requestAnimationFrame` 中调用 `tree.search(bounds)`，可视区外节点**绝对不会**进入 `canvas.arc()` 绘制队列。
* **点击碰撞:** 用户点击地图时，将 `[x, y]` 转换为 `[lat, lng]`，以容差为半径调用 `tree.search()` 寻找欧氏距离最近点。

**Never Rule:** 绝对禁止在 `CanvasMarkerLayer` 内部进行 O(N) 的数组遍历过滤。

---

## 8. 绝对禁止事项（Never Rules Summary）

1. **禁止再造 DOM 渲染器**：Canvas 已经全覆盖。
2. **禁止深拷贝或大量数据克隆**：在 Heartbeat / 坐标刷新 Loop 中，禁止使用 `Object.spread`、`JSON.parse(JSON.stringify())` 或 `Array.find` 找对象，必须直接利用引用修改。
3. **禁止新增状态分发通道**：任何数据的接收只能由 `socket.js` 统一接管，不许在下层组件内自建 WebSocket。
4. **禁止临时修补**：不要再写 `if (legacy)` 或 `// TODO: refactor`。现在的代码即最终代码。
