# Monitor Online Lifecycle Audit（设备上线生命周期审计）

本文档依据对现有 X-NET EMS 系统的全面审计，完整梳理了设备从“创建 → 上线 → WebSocket 广播 → GIS 显示”的链路。这将作为未来剥离 Inventory 层以及实现自动部署的技术基线。

---

## 1. monitor 是如何创建的

- **创建入口**：当前系统主要通过 WebSocket 的 `add` 事件（`server/socket-handlers/monitor-socket-handler.js`）触发手动/API 创建。暂未发现成熟的自动发现（Auto-Discovery）直接持久化链路。
- **数据流向**：前端发送包含全量属性 of JSON → 后端拦截并提取物理资产字段（`extractPhysicalAssetData`） → 保存核心业务字段到 `monitor` 表 → `MonitorAssetsService.insertMonitorAsset()` 写入物理基建数据到 `monitor_assets` 表。

## 2. monitor 首次上线流程

- **上线引擎**：设备创建后，若 `active !== false`，直接调用 `startMonitor(socket.userID, bean.id)`，进而执行 `monitor.start(io)`（位于 `server/model/monitor.js`）。
- **Heartbeat 生成**：在 `beat()` 循环中，根据不同的探针类型（ping, http, snmp等）发起探测。首次探测生成第一条 `heartbeat` 记录。
- **状态流转**：探针的原始 `status` 为 `DOWN(0)`。若探测成功，`status` 翻转为 `UP(1)`。
- **广播触发**：通过 `server.sendUpdateMonitorIntoList(socket, bean.id)` 向前端推送最新结构。后续的探针心跳通过全量/Delta WebSocket 向前端抛出。

## 3. GIS 数据来源

- **GeoMap 数据流**：`GeoMap.vue` 的核心数据源依赖于 Vue 的根状态 `$root.monitorList`。后端通过 `sendMonitorList` 全量下发给前端。
- **生命周期**：前端接收到全量 `monitorList` 后，通过 Computed Property (`filteredMonitors`) 提取并附加主题色（Theme）数据，交给底层的 `CanvasMarkerLayer` 和 `TopologyLineSystem` 渲染。
- **增量刷新（Incremental Render）**：系统已经过 Phase 1 的增量渲染改造。直接监听 WebSocket 的 `xnet:position-delta` 和 `XNET_EVENTS`，绕过全量更新，通过 `CanvasRenderer.updateSingleMarkerStatus()` 在 Canvas 层就地更新设备状态。

## 4. monitor 与 GIS 坐标关系

- **存储位置**：所有设备的坐标和物理线路数据**不再**混杂于 `monitor` 表中，而是被分离至 `monitor_assets` 表（字段：`lat`, `lng`, `role`, `mac_address`, `cables`, `line_path`）。
- **合并机制**：在 API 吐出数据时，`monitor.toJSON()` 或 `monitor.toPublicJSON()` 会动态将 `monitor_assets` 的坐标、MAC 等字段挂载为虚拟字段（`latitude`, `longitude`），使前端对这层数据库解耦无感。

## 5. WebSocket 实时广播链路

- **全量链路**：`server.sendMonitorList(socket)` 会拉取数据库快照并发给前端。这是初始建立或强制刷新的手段。
- **状态 Delta**：心跳机（Status Engine/Heartbeat handler）定时 emit 心跳结果给所有在当前 User Room 内的客户端。
- **坐标/路径 Delta**：当拖拽设备或编辑线路时，后端调用 `updateMonitorCoords` 或 `updateLinePath`，随后通过 `io.to(socket.userID).emit("monitorPositionDelta")` / `"monitorPathDelta"` 发出增量指令。
- **触发 GIS**：前端 `GeoMap.vue` 监听这些 Delta 事件，直接调用 Canvas 引擎 of 局部重绘。

## 6. monitor 唯一识别字段

- **现状**：核心表中只信任自增主键 `monitor.id`。
- **物理标识**：`monitor_assets` 内存有 `mac_address`（已统一经过正则清洗和全大写转换）。`monitor` 表中有 `hostname`（可填 IP）和 `url`。
- **Auto-Bind 建议**：**MAC 地址** (`monitor_assets.mac_address`) 是唯一可靠的硬件防伪标识；如果某些设备无法取得 MAC，次选为 `hostname` (静态IP)。Inventory 系统未来必须以此作为与 Monitor 绑定的 Key。

## 7. monitor 删除与销毁链路

- **销毁流**：前端发出 `deleteMonitor` → 后端在 `monitor-socket-handler.js` 中调用 `Monitor.deleteMonitor()`。
- **级联灾难风险**：当前 `deleteMonitor()` 执行时，会同步调用 `deleteMonitorAsset(monitorID)` 删除对应的物理资产记录！
- **Inventory 警告**：这就是为什么直接写 Inventory 会带来灾难。目前“删监控 = 删资产”。未来重构时，资产（Asset/Inventory）必须独立存在，删除 Monitor 只能是“解绑（Unbind）”逻辑，绝不能连带删除资产本身。

## 8. zone 过滤实际生效层

- **SQL 级别过滤**：目前系统大量查询携带 `user_id = ?`（如 `server/socket-handlers/monitor-socket-handler.js` 中的查询），这是租户（Zone/User）隔离的第一道防线。
- **WebSocket Room 广播**：后端实时广播严格使用了 `io.to(socket.userID).emit()`。这意味着前端只会收到当前用户所属 Zone 下的数据。
- **前端处理**：前端 `GeoMap` 直接消费拿到的数据，无需在前端再进行 Zone 隔离。

## 9. GIS 设备显示条件

- **真实条件**：目前在 `GeoMap.vue` 的 `filteredMonitors` computed 属性中：
  1. 必须具备有效坐标：`if (!m.lat || !m.lng) return false;`
  2. （若开启告警视图）必须处于非 UP 状态：`if (this.showOnlyAlerts && m.status === 1) return false;`
  3. 必须符合搜索栏 `searchQuery`（模糊匹配 name, hostname, district）。
- **结论**：当前并没有严格的 `deployed` 状态过滤，只要填了坐标、能拉取到 monitorList，设备就会直接上地图。

---

## 10. 架构总结与 Inventory 推荐 Hook 点

### 链路图总结

**Monitor Lifecycle**:
`Create(Web/API)` → `Extract Assets` → `Insert monitor & monitor_assets` → `Start Heartbeat Loop`

**Realtime & GIS Stream**:
`DB Status Update` → `WS room emit(Heartbeat / Position Delta)` → `Vue $root.monitorList (Cache)` → `GeoMap Event Listener` → `Canvas Layer Incremental Redraw`

### Auto-bind 风险分析

1. **级联删除风险（Critical）**：当前 `monitor` 销毁会自动抹除 `monitor_assets`。
2. **状态混杂风险（High）**：目前的上线只代表监控探针在跑，不代表物理设备实际上架（Deployed）。

### Inventory Layer 重构推荐 Hook 点

1. **数据模型层 (SQL)**：废弃 `monitor_assets` 中的从属关系，新建独立的 `inventory_assets` 主表。将 `monitor_assets` 改为只映射关联。
2. **数据拦截层 (WS Handler)**：在 `socket.on("add")` and `socket.on("deleteMonitor")` 钩入。创建 monitor 时尝试自动从 `inventory` 中寻址绑定；删除 monitor 时切断绑定外键而不删除 `inventory` 行。
3. **状态展示层 (GIS)**：在 `GeoMap.vue` 中将“设备显示”条件改为：优先读取 Inventory 数据的 `lifecycle_state === 'deployed'`，而不是仅仅“有坐标就显示”。
