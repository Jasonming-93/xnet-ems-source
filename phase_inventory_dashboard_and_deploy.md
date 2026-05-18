# Inventory Phase 2 — Dashboard & Deploy Flow

## 1. Deploy Flow 时序图

```mermaid
sequenceDiagram
    actor Operator
    participant InventoryDashboard
    participant DeployAssetDrawer
    participant SocketServer
    participant InventoryAssetService
    participant Monitor Engine
    participant GIS (CanvasLayer)

    Operator->>InventoryDashboard: Click "Deploy"
    InventoryDashboard->>DeployAssetDrawer: Open (with asset data)
    Operator->>DeployAssetDrawer: Fill Monitor Config + GIS Coords (3 steps)
    DeployAssetDrawer->>SocketServer: emit("add", monitorPayload)
    SocketServer->>Monitor Engine: startMonitor() → beat() → heartbeat
    SocketServer->>DeployAssetDrawer: callback({ ok, monitorID })
    DeployAssetDrawer->>SocketServer: emit("bindInventoryAsset", {id, monitor_id})
    SocketServer->>InventoryAssetService: bindMonitor() + changeLifecycle("deployed")
    InventoryAssetService->>SocketServer: ok
    Monitor Engine-->>GIS (CanvasLayer): heartbeat / monitorPositionDelta (via existing WS pipeline)
    GIS (CanvasLayer)-->>Operator: Device appears on map (Incremental Render)
```

---

## 2. Inventory ↔ Monitor 关系图

```mermaid
erDiagram
    INVENTORY_ASSETS ||--o| MONITOR : "current_monitor_id (nullable)"
    MONITOR ||--|| MONITOR_ASSETS : "owns GIS layer"

    INVENTORY_ASSETS {
        int id PK
        string asset_code UK
        string lifecycle_state "inventory|staging|deployed|maintenance|retired"
        int current_monitor_id FK "nullable"
    }
    MONITOR {
        int id PK
        string hostname
        int status "UP=1 / DOWN=0"
    }
    MONITOR_ASSETS {
        int monitor_id FK
        float lat
        float lng
        json cables
        string line_path
    }
```

---

## 3. Lifecycle 流转图

```mermaid
stateDiagram-v2
    [*] --> inventory : Add Asset
    inventory --> staging
    inventory --> deployed : Quick Deploy
    staging --> deployed : Deploy
    deployed --> maintenance
    maintenance --> deployed : Redeploy
    deployed --> retired
    maintenance --> retired
    inventory --> retired
    retired --> [*]
```

**状态迁移由前后端双重保护**：
- 前端：`ALLOWED_TRANSITIONS` 字典控制按钮显示
- 后端：`InventoryAssetService.validateLifecycleTransition()` 拦截非法跳转

---

## 4. Unbind 安全机制

当点击 **[Unbind]** 时，系统行为如下：

✅ `inventory_assets.current_monitor_id = NULL`  
✅ `lifecycle_state` → `staging`（可重新部署）  
✅ 写入 `inventory_asset_audit_log`  

❌ 不删除 `monitor` 记录  
❌ 不删除 `monitor_assets`（GIS 坐标保留）  
❌ 不删除 `heartbeat_list` 历史数据  
❌ 不影响 GeoMap 的增量渲染引擎  

---

## 5. GIS 联动说明

Inventory 系统 **不直接控制 GIS**。GIS 的数据流完全保持不变：

```
heartbeat engine → WS emit → $root.monitorList → GeoMapPage → CanvasMarkerLayer
```

当 `DeployAssetDrawer` 成功部署设备后，只做了两件事：
1. 通过 `socket.emit("add")` 创建了一个 Monitor
2. 在 `monitor_assets` 中写入了坐标（复用已有的 GIS 字段）

Monitor 启动心跳后，坐标通过 `monitorPositionDelta` 或初始全量 `monitorList` 下发，设备自然出现在地图上。

---

## 6. 为什么不修改 GeoMap

GeoMap 的核心渲染管线（CanvasRenderer + IncrementalRender + SpatialIndex）已经过 Phase 1~6 生产验证，支持 5000+ 节点高并发渲染。

任何对 `GeoMap.vue` 和 `CanvasMarkerLayer.js` 的修改，都有可能引发全局增量渲染震荡。Inventory 通过"使用现有 Monitor 接口"间接联动 GIS，实现了"零成本复用高性能渲染引擎"。

---

## 7. 后续 Auto-Deploy 推荐路线（Phase 3）

1. **SNMP 自动发现**：当心跳探针从设备获取 MAC 时，触发 `findInventoryByMAC()` → 自动绑定
2. **CSV/Excel 批量导入**：工程师现场勘测后，批量录入 SN/MAC/坐标，生成 inventory 记录
3. **地图点选坐标**：在 `DeployAssetDrawer` 中嵌入小地图，支持点击定位 lat/lng
4. **自动化部署流程**：监控探针上线后触发 auto-bind hook（`monitor-socket-handler.js` 中已预留 TODO）

---

## 8. 当前系统运营成熟度评估

| 维度             | 评估    | 说明 |
|------------------|---------|------|
| 物理资产生命周期 | ✅ 就绪 | `inventory_assets` 表 + 5状态机已建立 |
| 一键部署入口     | ✅ 就绪 | `DeployAssetDrawer` 3步向导 |
| GIS 实时联动     | ✅ 就绪 | 复用现有 Monitor → GIS 管线，零改造 |
| Unbind 安全机制  | ✅ 就绪 | 绝对不删除资产/GIS/历史心跳 |
| 审计日志         | ✅ 就绪 | 所有 bind/unbind/lifecycle 均有记录 |
| 批量导入         | 🔲 待开发 | Phase 3 |
| Auto-Bind        | 🔲 待启用 | Hook 已预埋，Phase 3 启用 |
| RBAC 权限分离    | 🔲 可选  | 目前与 Monitor 同一用户权限 |
