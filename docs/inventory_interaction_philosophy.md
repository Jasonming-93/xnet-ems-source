# X-NET EMS — Inventory Interaction Philosophy
## 交互哲学：以部署效率为核心的设备仓库操作台

> **设计初衷**：X-NET EMS 管理的是“网络在线设备”，而非“企业固定资产”。因此，Inventory Center 的一切设计必须让步于 **Deployment Efficiency (部署效率)**。

---

### 一、Inventory Center 的真正职责

它的真正定位是：**“设备仓库 + 部署入口”**。
它是一个帮助运维工程师快速找到可用设备，并以最短路径将其变成网络在线 Monitor 的**提效工具**。

它存在的唯一理由是回答三个问题：
1. 我们手头还有哪些设备可以用来开局/替换？
2. 这个 MAC 的设备在哪？
3. 把它挂到监控上去（Deploy）最快怎么做？

---

### 二、为什么核心是 Deployment Efficiency

在真实的网络运维场景中，速度就是生命。设备从“入库”到“亮绿灯（Online）”的流转时间越短越好。
因此，UI 设计不需要精美的流程图和复杂的生命周期面板，我们需要的是一击必中的搜索，和一步到位的部署。
减少用户的点击次数，隐藏非必要信息，让工程师能专注于**上架**和**监控**。

---

### 三、为什么不是 ERP

ERP / ITSM / CMDB 强调的是**管控、审批和财务价值流**。
- ERP 风格：多级 Tabs，审批流，生命周期看板，巨型统计卡片。
- X-NET EMS 风格：**极简表格，全局搜索，一键操作**。

我们不要把网络监控系统变成沉重的企业管理后台。这里没有出库单，只有操作台。

---

### 四、正确用户操作路径

这是唯一且最正确的运维流转路径：

1. **入库**：设备到货 → 快速扫码录入 MAC / 型号 → 状态变为 Staging（放库存）。
2. **定位**：需要部署时 → 打开 Inventory Center → 全局搜索 MAC / SN / IP。
3. **部署**：点击资产行上的 `[Deploy]` 按钮。
4. **配置**：一键跳转至 `Add Monitor`（携带资产参数）→ 补全 IP/探测参数。
5. **上线**：保存 → Monitor 开始 heartbeat → Online 亮起绿灯。
6. **呈现**：GIS 地图自动渲染节点，整个生命周期闭环。

---

### 五、Deploy 跳转机制 (Deploy Action)

**抛弃**复杂的 "Deploy Wizard" 或多步引导流程。
正确的 Deploy 交互逻辑：
点击 `[Deploy]` 按钮 → 直接打开浏览器原生路由 `/add?inventoryAssetId=xxx`。

- 到达 `Add Monitor` 页面后，系统**自动填充** `MAC`、`Device Model` 等硬件元数据。
- 用户保持着最熟悉的 `Add Monitor` 体验，一切无缝衔接。

---

### 六、Search-first UI 原则

页面的视觉焦点和排版优先级：
1. **Search Bar**：全局最大的焦点，支持 MAC / SN / 型号盲搜。
2. **Quick Filter**：极简按钮（`All` / `Staging` / `Deployed`）。
3. **Device Table**：紧凑的高信息密度表格，绝不浪费空间。
4. **Deploy Button**：未部署资产最显眼的动作。
5. **Bound Monitor & Online Dot**：已部署资产关联的监控名称和状态小圆点。

**坚决禁止引入**：复杂 Tabs 切换、大型报表图、生命周期状态机展示。

---

### 七、为什么 Inventory 只能只读映射 monitor.status

Inventory 作为附属层，绝对**不允许**拥有自己的 Heartbeat 引擎或探测逻辑。
在列表中展示的在线状态（绿点/红点），必须且只能是：
`$root.statusList[monitor_id]` 的**只读投影 (Read-only Mapping)**。

Inventory Online 不代表资产本身的状态，它只意味着**该资产挂载的那个 Monitor 目前是在线的**。主次关系不可逾越。

---

### 八、为什么 GIS 必须保持完全独立

Inventory 的概念永远止步于配置和列表，**不得进入任何空间渲染引擎**。
- `GeoMap.vue`
- `CanvasMarkerLayer.js`
- `TopologyLineSystem.js`
- `RealtimeDelta`

以上模块继续保持纯净，它们只认 `Monitor` 实体。GIS 绘制坐标、打标签、连线的唯一依据是 Monitor 业务逻辑，与它是哪个采购批次的盒子毫无关联。 
保持这种严格独立，系统才不会滑向不可维护的“双核心”泥潭。
