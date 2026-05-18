# Inventory 生命周期系统 — Phase 1（DB Schema & DAL）

本阶段目标：构建全新的独立“库存资产层”，完全从底层解耦“设备生命周期”与“探针在线实例”，且在不影响现有 `monitor`、`GeoMap` 增量渲染的前提下，建立一套严谨的底层资产基座。

---

## 1. 核心 ER 关系图

```mermaid
erDiagram
    INVENTORY_ASSETS ||--o| MONITOR : "current_monitor_id (auto-bind)"
    MONITOR ||--|| MONITOR_ASSETS : "owns (GIS Map Layer)"
    
    INVENTORY_ASSETS {
        int id PK
        string asset_code UK "资产编号"
        string serial_number "SN"
        string mac_address UK "MAC (Normalized)"
        string vendor
        string device_model
        string lifecycle_state "五大生命周期状态"
        int current_monitor_id FK "当前绑定的监控实例"
    }

    MONITOR {
        int id PK
        string hostname
        int status "UP/DOWN"
    }

    MONITOR_ASSETS {
        int monitor_id FK
        float lat "GIS纬度"
        float lng "GIS经度"
    }
```

**关键设计**：
- `inventory_assets` 不随设备的掉线或在网管系统的删除而消失。
- `current_monitor_id` 采用了 Nullable 设计。当 Monitor 被删除时，`inventory` 仅断开外键关联（Unbind），保护核心资产安全。

---

## 2. 生命周期状态机 (Lifecycle State Machine)

物理设备的生命周期受限于严格的状态跃迁逻辑，代码已固化在 `InventoryAssetService.validateLifecycleTransition()`。

```mermaid
stateDiagram-v2
    [*] --> inventory : 新购入库
    inventory --> staging : 出库调试
    inventory --> deployed : 直接上线
    staging --> deployed : 部署激活
    deployed --> maintenance : 故障下架/报修
    maintenance --> deployed : 修复回归
    deployed --> retired : 报废/退网
    maintenance --> retired : 无法修复报废
    inventory --> retired : 闲置报废
    staging --> retired : 调试失败报废
    retired --> [*]
```

- **安全边界**：禁止从 `retired` 状态跳回任何活跃状态。禁止跨逻辑节点（如 `maintenance -> staging`）乱跳。

---

## 3. DAL 架构设计 (`InventoryAssetService.js`)

我们建立了完全独立的 `InventoryAssetService`：

1. **基础 CRUD**：`createAsset()`, `updateAsset()`, `getAsset()`, `listAssets()`。
2. **生命周期控制**：`changeLifecycle(id, nextState)` 自动进行前置状态校验。
3. **安全绑定机制**：
   - `bindMonitor()`：建立关联，同时若状态为在库/调试，自动跃迁至 `deployed`。
   - `unbindMonitor()`：**仅解除关联**，绝对不删除资产记录，自动退回至 `staging`，保留完整的物理和历史信息。

---

## 4. 与现有系统的关系兼容（最关键规则）

1. **与 Monitor 的关系**：
   在 `monitor-socket-handler.js` 中，目前已经在 `add` (创建监控) 与 `deleteMonitor` (删除监控) 流程末尾，埋入了 **TODO Hook**。未来我们将在那里拦截动作并执行 Auto-bind 和 Auto-unbind。
2. **与 GIS (`monitor_assets`) 的关系**：
   `GeoMap` 与其底层的 `CanvasRenderer` **零改动**。它们继续订阅 `monitorList`。只有绑定了 monitor 并具有 GIS 坐标的设备才会进入增量渲染流水线。

---

## 5. Deprecated 字段迁移计划

依据生成的 [inventory_migration_strategy.md](docs/inventory_migration_strategy.md)，`monitor_assets` 中包含的诸如 `mac_address`、`physical_status`、`role` 等纯业务属性被列为 **Deprecated**。
迁移策略：
1. **现状保护**：不改写现有的 UPSERT 逻辑，不执行 `DROP COLUMN`。
2. **双轨运行**：新进来的资产系统使用独立的 `inventory_assets`，一旦 Auto-Bind 逻辑在未来启用，我们将开发迁移脚本将旧的 MAC 等信息从 `monitor_assets` 吸收到 `inventory_assets`。

---

## 6. 下一阶段（Phase 2: UI + Auto Deploy）的推荐路线

当前我们在代码与数据库层面已经完成了生命周期的坚实地基。建议下一阶段按此节奏推进：
1. **开发 Inventory 管理 UI**：在前端增加 `/inventory` 路由，接入已完成的 `listInventoryAssets` 接口。允许工程师以表单形式导入/录入物理资产。
2. **启用 Auto-Bind 钩子**：将 `TODO` 替换为真实调用，在自动发现、手工添加 Monitor 甚至 SNMP 探针发现 MAC 时，自动绑定库存。
3. **GIS Gatekeeper 改造**：在 `sendMonitorList` 全量下发时，引入 `lifecycle_state == 'deployed'` 过滤条件，从而实现“未部署设备不上地图”的终极目标。
