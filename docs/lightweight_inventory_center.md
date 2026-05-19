# X-NET EMS — Lightweight Inventory Center
## 架构重构设计：服务于 EMS 的轻量级设备仓库

> **核心定调**：这不是资产管理系统（ERP/CMDB），而是 **"服务于网络运营与监控调度的设备仓库视图"**。

---

### 一、页面职责 (Responsibilities)

Inventory 页面的唯一存在价值是**提升现场运维与部署的效率**，因此其职责被严格限定在以下 4 点：
1. **宏观库存感知**：了解库房里还有多少设备可用（Staging），多少已上线（Deployed）。
2. **快速登记入库**：设备到货后，支持批量或单台极速扫码/录入（MAC + Model）。
3. **精准调度定位**：当需要替换故障设备时，能通过 MAC 或 SN 快速查到它在哪个库房，或部署在哪个网元上。
4. **状态快照展示**：对于处于 `deployed` 状态的资产，通过关联的 `monitor_id` 提供一个快捷入口或状态透传。

**被剥离的职责**（永远不会开发）：
- ❌ **工单与审批流**（出库单、入库单、领用审批）
- ❌ **财务属性**（采购价、折旧率、保修期、供应商合同）
- ❌ **复杂的生命周期管理**（维修中、报废流程等多节点审批状态机）

---

### 二、页面字段 (Fields)

为了保持极简和高效，UI 列表和卡片中只允许呈现以下核心物理字段：

* **核心标识**：`MAC Address` (网络主键), `Serial Number` (物理溯源可选), `Asset Code` (可选编号)
* **硬件属性**：`Device Model` (型号), `Vendor` (厂商)
* **状态枚举**：`Lifecycle State` (`inventory` 在库 / `staging` 待部署 / `deployed` 已部署 / `retired` 退役)
* **关联映射**：`Current Monitor` (如果已部署，则显示关联的 Monitor Name 及快捷跳转链接)

---

### 三、查询能力 (Query Capabilities)

UI 交互以**搜索优先**，必须支持一框式极速检索：
* **全文混搜**：支持在一个 Search Input 里直接粘贴 MAC、SN 或 IP，系统自动匹配对应的资产。
* **状态漏斗**：顶部提供简单的 Tabs 或 Filter 按钮：
  * `[All Assets]`
  * `[Available (Staging)]`
  * `[Deployed]`
* **快速操作列**：
  * **Quick Unbind**：允许对已部署的设备执行强制解绑（状态回滚到 staging，但不删除 Monitor）。
  * **Edit / Delete**：只针对未部署的废弃记录。

---

### 四、与 Monitor 的关系 (Relationship with Monitor)

**原则：Monitor 永远是主实体，Inventory 是随时可插拔的附属挂件。**

* **单向挂载**：`inventory_assets.current_monitor_id` 记录了它挂在哪个 Monitor 下。
* **无侵入绑定**：当 Inventory 状态变为 `deployed` 时，仅仅意味着这个物理盒子“名花有主”，**它绝不会去修改或干涉该 Monitor 的上下线逻辑**。
* **解绑安全性**：在 Inventory 页面点击“Unbind”，只会清空 `current_monitor_id` 并将生命周期改为 `staging`，**Monitor 本身、心跳历史、GIS 坐标均不受任何影响**。

---

### 五、Online 状态如何复用 Monitor

在 Inventory 页面中，如果要展示 `deployed` 资产的当前网络状态（如：它到底通不通？）：

* **禁止重造轮子**：绝对不允许 Inventory 拥有一套自己的 Ping/探测机制。
* **纯展示层复用**：前端渲染 Inventory 列表时，如果资产有 `current_monitor_id`，则直接查当前 Vuex/全局 Store 中的 `$root.statusList[monitor_id]`。
* **呈现方式**：在列表中打上一个小圆点（绿=UP，红=DOWN，灰=UNKNOWN）。这只是对 EMS 主线状态的一次**借用映射 (Read-only Projection)**。

---

### 六、为什么这不是 ERP

这套设计的边界非常清晰：
1. **ERP 关注“价值流”**（买了多少钱，谁在用，怎么报废），**我们只关注“连通性与替换”**（这个 MAC 现在的状态是可配置还是已在线）。
2. **ERP 是阻断性的**（没有走完审批流程，设备不能使用），**我们是非阻断的**（运维可以完全不录入 Inventory，直接手工创建 Monitor 并上线）。

---

### 七、为什么不会污染 EMS 主系统

1. **GIS 隔离**：GIS 引擎（CanvasMarkerLayer）依然只认 Monitor，根本不知道这些坐标背后的物理盒子是哪批次采购的。
2. **生命周期隔离**：Monitor 的上线标准依然是“探测器发回了正常的 Heartbeat”。Inventory 的 Deploy 仅仅是“物理搬运”的标记。
3. **架构降级**：即使将整个 `inventory_assets` 表清空，EMS 的监控面板、报警通知、拓扑图依然 100% 正常运转。Inventory 在这里仅仅起到一个**极速补全数据（Auto-fill）**和**资产溯源**的作用。

---
> **结论**：
> 下一阶段的开发，我们将以此文档为最高准则，搭建一个轻量、纯粹的 `InventoryCenter.vue`，彻底摒弃之前的 "Dashboard & Deploy Wizard" 的重架构。
