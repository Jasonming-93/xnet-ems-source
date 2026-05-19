# X-NET EMS — Inventory Operations Optimization
## 运维效率优化设计方案

> **核心原则**：减少点击次数，加快部署速度，加快查询速度。
> 这是 **NOC 操作台**的优化，不是 ERP 的功能扩展。

---

### 一、Search-first 极速搜索优化

#### 现状问题
当前搜索逻辑在 `computed.filteredAssets` 中已实现响应式过滤，但 UI 层面缺少视觉引导，搜索框未获得足够的视觉权重。

#### 优化方案

**1.1 输入即过滤（已实现，需 UI 强化）**

当前的 `v-model="searchQuery"` 已经是实时响应式的。无需防抖——设备库数量通常 < 10,000 条，本地过滤开销极低。

**1.2 搜索框应是页面最高视觉焦点**

```
┌──────────────────────────────────────────────────────┐
│  🔍  Search MAC / SN / Model / IP...                 │
│      (占满宽度，字体大，placeholder 清晰)              │
└──────────────────────────────────────────────────────┘
```

- 搜索框置于页面顶部，宽度撑满内容区
- 字号提升至 16px，placeholder 颜色明显
- 页面加载完成后自动 `autofocus`
- 清空按钮：当有输入内容时显示 `✕`（一键清空）

**1.3 搜索字段覆盖范围**

| 输入内容 | 匹配字段 | 举例 |
|---|---|---|
| `AA:BB:CC` | mac_address | 粘贴 MAC 直接命中 |
| `SN-12345` | serial_number | 扫条码即匹配 |
| `192.168.` | current_ip（如有）| IP 段模糊查 |
| `Cisco` | device_model, vendor | 型号关键字 |
| `ASSET-007` | asset_code | 内部编码 |

**1.4 高亮匹配关键字**

搜索结果中对匹配文字添加 `<mark>` 高亮，帮助运维快速确认命中。

```
MAC: AA:BB:CC:DD:EE:FF → AA:BB:<mark>CC:DD</mark>:EE:FF
```

---

### 二、一键 Deploy 加速方案

#### 现状
点击 `[Deploy]` → 跳转 `/add?inventoryAssetId=xxx` → `EditMonitor.vue` 读取资产，自动填充部分字段。

#### 需要强化的自动填充

**2.1 Friendly Name 自动生成规则**

```
优先级：
1. asset_code（若存在）      → "ASSET-007"
2. device_model + 序号       → "Cisco-C9200-001"
3. vendor + MAC后4位         → "Mikrotik-EE:FF"
4. 纯 MAC                    → "Device-AA:BB:CC:DD:EE:FF"
```

**2.2 Hostname/IP 自动填充规则**

```
优先级：
1. 若 inventory_assets 存有 last_known_ip  → 直接填入 hostname
2. 若无，留空，让运维手工填一个字段
```

> 注：Inventory 不存 IP 地址（不属于物理台账范畴），但可以在 `notes` 字段中存最后已知的管理 IP，部署时解析出来用于预填。

**2.3 Monitor Type 推荐规则**

```
根据 device_model 或 vendor 推断：
- 包含 "Mikrotik" → 推荐 "ping"
- 包含 "Camera" / "IPC" → 推荐 "ping"  
- 包含 "Server" / "Linux" → 推荐 "http"
- 其他 → 默认 "ping"（最通用）
```

**2.4 Deploy 跳转参数扩展**

现有：`/add?inventoryAssetId=123`

扩展为（通过 `onInventoryAssetSelected` 方法在 EditMonitor.vue 中处理）：

```js
onInventoryAssetSelected(asset) {
    this.inventoryAssetId = asset.id;
    
    // 1. Auto Friendly Name
    this.monitor.name = this._deriveMonitorName(asset);
    
    // 2. Auto Hostname from notes/last_known_ip
    if (!this.monitor.hostname) {
        this.monitor.hostname = asset.last_known_ip || "";
    }
    
    // 3. Recommend type
    this.monitor.type = this._recommendMonitorType(asset);
}
```

> 这些都在现有的 `onInventoryAssetSelected` hook 里扩展，不新增任何架构层。

---

### 三、状态可视化：三态简化原则

#### 禁止的复杂度
- ❌ 生命周期状态机流程图
- ❌ 多颜色渐变徽章
- ❌ 统计卡片 / 大型图表

#### 正确的三态显示

| 显示 | 含义 | 触发条件 |
|---|---|---|
| 🟢 Online | 物理设备在线 | `lifecycle_state=deployed` AND `statusList[monitor_id]=1` |
| 🔴 Offline | 已部署但探测失败 | `lifecycle_state=deployed` AND `statusList[monitor_id]=0` |
| ⚪ In Stock | 未部署，在库 | `lifecycle_state=inventory` OR `staging` |

**UI 实现：**

```
┌────────────┬───────────────────┬──────────┬──────────┐
│ MAC        │ Model             │ State    │ Action   │
├────────────┼───────────────────┼──────────┼──────────┤
│ AA:BB:...  │ Mikrotik RB750    │ 🟢 Online │ Unbind   │
│ CC:DD:...  │ Cisco C2960       │ 🔴 Offline│ Unbind   │
│ EE:FF:...  │ TP-Link TL-SG108  │ ⚪ In Stock│ Deploy  │
└────────────┴───────────────────┴──────────┴──────────┘
```

状态列不用文字 badge，用图标+颜色点，更快速被眼睛捕捉。

---

### 四、高密度运维表格设计

#### 目标
一屏（1080p 显示器）能看到 **≥ 25 条记录**，无需滚动即可对比多台设备。

#### 设计规范

| 参数 | 值 |
|---|---|
| 行高 | `40px`（紧凑型，非舒适型） |
| 字体大小 | `13px` body / `11px` secondary |
| 列间距 | `padding: 6px 12px` |
| 斑马纹 | `tr:nth-child(even)` 轻微背景色差 |
| 固定表头 | `position: sticky; top: 0` |
| 悬停高亮 | `tr:hover` 稍深背景 |

#### 列精简（去掉冗余信息）

```
❌ 去掉：单独的 Serial Number 列（合并到辅助信息行）
❌ 去掉：Asset Code 单独列（合并）
✅ 保留：MAC Address（主键，最宽）
✅ 保留：Model / Vendor（二合一）
✅ 保留：状态圆点
✅ 保留：Monitor 名称（已部署）
✅ 保留：操作按钮（一个）
```

#### 双行单元格设计（高密度）

```
┌─────────────────────────────────────────────┐
│ AA:BB:CC:DD:EE:FF          │ Cisco C9200    │
│                            │ vendor: Cisco  │
└─────────────────────────────────────────────┘
↑ 主行：核心信息   ↑ 次行：灰色辅助信息
```

---

### 五、连续扫码快速录入方案

#### 真实场景
仓库收货：一箱 20 台交换机，每台扫 MAC 条码，快速录入入库。

#### 当前问题
- Quick Register 提交后，表单不自动清空（用户需手动清除）
- 焦点不回到 MAC 输入框，导致每台需多次点击

#### 优化方案

**5.1 Submit → 自动清空 → 自动聚焦**

```js
async submitQuickAdd() {
    const res = await socket.emit("createInventoryAsset", payload);
    if (res.ok) {
        // 清空表单
        this.quickAddData = { mac_address: "", device_model: "", serial_number: "" };
        // 显示短暂成功反馈（不是弹窗，是行内）
        this.lastAddedMac = payload.mac_address;
        // 自动 focus 回 MAC 输入框（扫码枪准备好下一台）
        this.$nextTick(() => this.$refs.macInput.focus());
    }
}
```

**5.2 连续录入反馈行（非弹窗）**

```
┌─────────────────────────────────────────────────────┐
│ ✅ AA:BB:CC:DD:EE:FF  已入库  [撤销]                 │
│                                                     │
│ MAC Address:  [             ] ← 光标在这里           │
│ Device Model: [Mikrotik RB750] ← 可锁定，不清空       │
│ Serial Number:[             ]                       │
│                          [Save & Next]              │
└─────────────────────────────────────────────────────┘
```

- **Device Model 可锁定**：勾选"同型号连续录入"后，Model 字段不清空，只清空 MAC 和 SN。
- 成功反馈用内联绿色提示条，**不用 Toast**（Toast 需要手动关闭，打断扫码节奏）。

---

### 六、Deploy 后自动回跳逻辑

#### 目标
运维同时部署多台设备时，每台部署完成后应快速回到库存列表，继续部署下一台。

#### 方案

在 `EditMonitor.vue` 的 `submit()` 回调中，若有 `inventoryAssetId` 参数，则部署成功后跳转不同目标：

```js
// 正常创建 Monitor 后
if (this.$route.query.inventoryAssetId) {
    // 跳回 Inventory，并传递刚部署的资产 ID 用于高亮
    this.$router.push(`/inventory?justDeployed=${this.$route.query.inventoryAssetId}`);
} else {
    // 原有逻辑：跳转到 Monitor 详情
    this.$router.push(`/dashboard/${res.monitorID}`);
}
```

**回跳后高亮逻辑（InventoryCenter.vue）：**

```js
mounted() {
    this.loadAssets();
    // 检测 justDeployed 参数
    if (this.$route.query.justDeployed) {
        this.justDeployedId = parseInt(this.$route.query.justDeployed);
        // 3 秒后消除高亮
        setTimeout(() => { this.justDeployedId = null; }, 3000);
    }
}
```

表格行样式：
```html
<tr :class="{ 'just-deployed-highlight': asset.id === justDeployedId }">
```

---

### 七、为什么这些优化属于 EMS 运维效率

| 优化项 | 属于 EMS 的理由 |
|---|---|
| 搜索优化 | 运维在现场需要 30 秒内找到故障设备的替换件 |
| Deploy 自动填充 | 减少在 Monitor 配置页的手工输入，缩短设备上线时间 |
| 高密度表格 | NOC 工程师同时监控多台设备，需要信息密度 |
| 连续扫码录入 | 设备入库是运维日常操作，必须比 ERP 更快 |
| Deploy 回跳 | 连续部署场景，每次返回库存列表是最合理的下一步 |

所有这些都围绕一个目标：**缩短从"设备到货"到"Monitor 亮绿灯"之间的时间**。

---

### 八、为什么这些不属于 ERP

| ERP 特征 | 本方案立场 |
|---|---|
| 多级审批流 | ❌ 不存在，任何人都可以扫码入库 |
| 财务核算 | ❌ 没有采购价、折旧率、供应商合同 |
| 库位管理 | ❌ 仅有简单的 `warehouse_location` 文本字段 |
| 出入库单据 | ❌ 只有 Audit Log，不生成单据 |
| 库存预警/补货 | ❌ 不做 |
| 资产盘点 | ❌ 不做 |

ERP 的核心是**流程管控和价值追踪**。  
本系统的核心是**部署效率和连通性**。  
两者服务于完全不同的操作人员和业务目标。

---

### 九、实施优先级排序

| 优先级 | 优化项 | 工作量 | 价值 |
|---|---|---|---|
| P0 | Search autofocus + 清空按钮 | 极低 | 高 |
| P0 | Quick Register: 提交后自动聚焦 MAC 框 | 极低 | 极高 |
| P0 | 连续录入：Device Model 可锁定 | 低 | 高 |
| P1 | Deploy 回跳 `/inventory?justDeployed=xxx` | 低 | 高 |
| P1 | 高亮刚部署的资产行 | 低 | 中 |
| P1 | Monitor Name 自动生成 | 低 | 高 |
| P2 | 表格行高压缩至 40px | 低 | 中 |
| P2 | 搜索关键词高亮 | 中 | 中 |
| P3 | 推荐 Monitor Type | 中 | 中 |

---

> **结论**：
> 下一阶段开发顺序为 P0 → P1 → P2，确认此文档后立即进入代码实施。
> 不新增任何 API 或数据库表，所有优化均为纯前端改造。
