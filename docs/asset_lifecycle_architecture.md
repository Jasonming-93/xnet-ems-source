# Asset Lifecycle Architecture Design（资产生命周期架构设计）

基于对当前 X-NET EMS 系统的深度审计，为了在不破坏现有 Realtime 引擎、GIS 增量渲染及 WebSocket 广播机制的前提下引入存量管理能力，我们正式确立**“三层资产分离架构”**。

---

## 1. 三层模型职责定义

未来的核心数据架构将严格划分为三个独立图层，各司其职，互不越界：

### 1. `inventory_assets`（生命周期层 / 物理存量）
* **核心职责**：管理物理设备的绝对生命周期、商务属性、硬件防伪标识。
* **存在周期**：**永久存在**。设备采购入库即生成，直到报废才标记为 Retired。与设备是否通电、是否在监控无关。
* **关键字段**：`id`, `mac_address` (唯一键), `serial_number`, `vendor`, `model`, `purchase_date`, `warranty_expiry`, `lifecycle_state`, `zone_id`。

### 2. `monitor`（在线实例层 / 运行时态）
* **核心职责**：承载探针探测、心跳维持、状态翻转与 WebSocket 实时广播。
* **存在周期**：**短暂/可变**。仅代表一个“正在运行的监控任务”。删除 monitor 只是停止监控，绝不意味着物理设备的消失。
* **关键字段**：`id`, `type`, `status`, `hostname`, `interval`, `ping`。

### 3. `monitor_assets`（GIS 图层 / 空间拓扑）
* **核心职责**：管理设备在真实世界的空间坐标、线缆走向、上下游拓扑。
* **存在周期**：**依附存在**。目前依附于 `monitor`（未来可探讨平滑迁移其外键指向 `inventory`），专供 `GeoMap` 和 Canvas 渲染引擎消费。
* **关键字段**：`lat`, `lng`, `role`, `cables`, `line_path`。

---

## 2. 生命周期状态机设计 (Lifecycle State Machine)

物理设备的生命周期将由 `inventory_assets.lifecycle_state` 严格控制。这套状态机独立于 `monitor.status`（UP/DOWN）。

```mermaid
stateDiagram-v2
    [*] --> Inventory : 采购入库
    Inventory --> Staging : 出库配置/调试
    Staging --> Deployed : 上架并接入网络
    Deployed --> Maintenance : 故障下线/巡检
    Maintenance --> Deployed : 修复重新上线
    Deployed --> Retired : 寿命终止/淘汰
    Maintenance --> Retired : 无法修复/报废
    Retired --> [*]
```

* **Inventory (库存)**：在库状态。无 Monitor，无 GIS 坐标。
* **Staging (预备)**：配置中状态。可绑定临时 Monitor 测试，不上主 GIS 拓扑。
* **Deployed (部署)**：生产状态。必须绑定 Monitor，必须有 GIS 坐标。参与网络告警。
* **Maintenance (维护)**：暂停状态。Monitor 停止报警 (Pause)，GIS 上标记为维护状态。
* **Retired (报废)**：生命终止。切断并删除对应 Monitor，释放 IP/GIS 位置，但资产记录永久保留。

---

## 3. Monitor 绑定模型 (Auto-Bind Strategy)

`inventory_assets` 与 `monitor` 采用 **1对1，且 monitor 端 nullable** 的关系。

### 绑定策略
1. **外键设计**：在 `inventory_assets` 中增加 `monitor_id` 字段（Nullable）。
2. **Auto-Bind (自动寻址绑定)**：
   * **MAC 优先匹配**：当系统（如 SNMP 探针、API 或网管协议）探测到新上线设备的 MAC 地址时，自动在 `inventory_assets` 中寻找匹配项。
   * **SN/IP 次级匹配**：若 MAC 获取失败，退化至 `Serial Number` 或 `Hostname (静态IP)` 匹配。
   * 绑定成功后，`inventory_assets` 自动进入 `Deployed` 状态，并建立 `monitor_id` 链接。

```mermaid
erDiagram
    INVENTORY_ASSETS ||--o| MONITOR : binds_to
    MONITOR ||--|| MONITOR_ASSETS : owns_gis_data
    
    INVENTORY_ASSETS {
        int id PK
        string mac_address UK
        string lifecycle_state
        int monitor_id FK "Nullable"
    }
    MONITOR {
        int id PK
        string hostname
        int status
    }
    MONITOR_ASSETS {
        int monitor_id FK
        float lat
        float lng
        json cables
    }
```

---

## 4. 删除与解绑安全模型 (Deletion & Security Boundary)

当前系统 `deleteMonitor` 会引发级联删除。新的安全边界如下：

1. **Unbind (解绑操作)**：
   * 用户在页面点击“删除监控”时，底层行为变为 **Unbind**。
   * 销毁 `monitor` 和关联的 `heartbeat`。
   * **拦截拦截点**：在彻底删除前，触发 `inventory_assets` 的 `monitor_id = NULL`，并修改状态为 `Inventory` 或 `Retired`。
2. **保护 GIS 数据**：
   * 如果坐标等基建数据非常重要，解绑时**不能**直接 `DROP monitor_assets`。
   * **架构过渡方案**：在下个阶段，将 `monitor_assets` 的外键从 `monitor_id` 迁移为 `inventory_id`，使其真正成为物理资产的空间层，而非监控的附属品。

---

## 5. GIS 展示模型 (GIS Presentation)

* **保持现状保护渲染核心**：GIS 层（CanvasRenderer/Incremental Rendering）**继续且仅依赖** `monitorList` 和 WebSocket Delta。绝对不直接监听 `inventory_assets`，确保 5000+ 节点渲染的毫秒级性能不受破坏。
* **进入地图的阀门 (Gatekeeper)**：
  * 后端在下发 `sendMonitorList` 或 `monitorPositionDelta` 时增加 Hook。
  * 只有当 `inventory_assets.lifecycle_state == 'deployed'` 时，对应的 Monitor 才会被打包送入前端 `$root.monitorList`。
  * 这样既实现了业务过滤，又零成本复用了现有的高性能前端引擎。

---

## 6. Inventory 架构 Hook 点推荐

为了以最小侵入性实现上述架构，推荐在以下核心链路进行 Hook（切面拦截）：

1. **Monitor Creation Hook (API/Socket 层)**：
   * 文件：`server/socket-handlers/monitor-socket-handler.js`
   * 动作：在 `socket.on("add")` 生成 monitor 后，立即触发 `InventoryService.attemptAutoBind(monitor)`。
2. **Monitor Deletion Hook (安全卡口)**：
   * 文件：`server/socket-handlers/monitor-socket-handler.js`
   * 动作：在执行 `Monitor.deleteMonitor()` 之前，触发 `InventoryService.unbindMonitor(monitorID)`。
3. **Heartbeat Auto-Discovery Hook (心跳层)**：
   * 文件：`server/model/monitor.js` (beat loop)
   * 动作：若 SNMP/SSH 探针抓取到了设备的物理 MAC 地址，触发 `InventoryService.updatePhysicalMac(monitorID, mac)`，激活休眠资产。
4. **GIS Data Gatekeeper Hook (数据下发层)**：
   * 文件：`server/server.js` (`sendMonitorList`)
   * 动作：LEFT JOIN `inventory_assets`，过滤出允许显示的设备（如 Deployed 状态）。

---

## 7. 风险分析与推荐实施顺序

### 风险分析
* **数据孤岛断裂**：如果 `monitor` 意外崩溃/删除，必须确保 `inventory_assets` 能接管其最后已知的坐标（或推动 `monitor_assets` 提早迁移外键），否则会出现“物理资产还在，但地图上消失且位置丢失”的灾难。
* **并发覆盖**：Auto-Bind 时若多台设备抢占同一 MAC（如复制虚拟机/伪造MAC），需引入冲突解决机制。

### 推荐实施顺序 (Implementation Roadmap)
1. **Phase 1: DB Schema & DAL**
   * 创建 `inventory_assets` 数据库迁移脚本。
   * 建立 `InventoryService` 核心增删改查逻辑（完全脱离现有业务线）。
2. **Phase 2: Hooks & Auto-Bind**
   * 在 `monitor-socket-handler.js` 埋入 Creation / Deletion Hook。
   * 实现 MAC / Hostname 的自动绑定逻辑。
3. **Phase 3: Lifecycle Gatekeeper**
   * 修改 `sendMonitorList` 逻辑，正式接入 `lifecycle_state` 的流转控制。
4. **Phase 4: Frontend UI**
   * 独立开发 `/inventory` 资产管理表格页面。
   * 在现有的 `EditMonitor` 中增加只读的 Inventory 绑定信息卡片。
