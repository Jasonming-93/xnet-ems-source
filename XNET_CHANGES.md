# X-NET EMS — 二开改动档案 (XNET_CHANGES.md)

> 本文件记录所有相对于上游 Uptime Kuma 所做的定制修改。  
> 每次升级 Kuma 时，必须将此文件作为补丁清单，逐项核对是否需要重新应用。  
> 最后更新：2026-05-03 · 基准 Kuma 版本：2.2.1

---

## 一、后端改动

### `server/model/monitor.js`

| 位置 | 改动内容 |
|---|---|
| `toPublicJSON()` | 新增以下字段输出：`latitude`, `longitude`, `mac_address`, `physical_status`, `district`, `device_role`, `upstream_data_id`, `data_cable_type`, `upstream_power_id`, `power_cable_type` |
| `toPublicJSON()` | **刻意排除** `pppoe_username`（ISP 凭据不得进入公开 API） |
| `toJSON()` | 新增以下字段输出：`latitude`, `longitude`, `macAddress`, `physicalStatus`, `district`, `device_role`, `upstream_data_id`, `data_cable_type`, `upstream_power_id`, `power_cable_type`, `pppoe_username` |

### `server/server.js`

| 位置 | 改动内容 |
|---|---|
| `addMonitor` handler | 新增对 bean 物理资产字段的写入：`latitude`, `longitude`, `mac_address`, `physical_status`, `district`, `device_role`, `upstream_data_id`, `data_cable_type`, `upstream_power_id`, `power_cable_type`, `pppoe_username` |
| `editMonitor` handler | 同上，写入编辑时的物理资产字段更新 |

> ⚠️ 这些字段直接写入 Kuma 原生 `monitor` 表（**侵入式二开**）。  
> 升级 Kuma 时如果有数据库迁移脚本，注意检查是否会覆盖这些自定义列。

---

## 二、前端新增文件

以下文件为全新创建，不存在于上游 Kuma，升级时**无需合并**，直接保留即可：

| 文件 | 用途 |
|---|---|
| `src/adapters/deviceAdapter.js` | 数据适配层，将 Kuma 原始 monitor 数据转换为标准化设备模型 |
| `src/engine/statusEngine.js` | 状态语义引擎，解析原始状态码为业务状态（online/down/warning...）|
| `src/design/themeSystem.js` | 视觉主题系统，为每种状态分配颜色、图标、动画类名 |
| `src/components/GeoMap.vue` | 地理地图主组件（Leaflet）|
| `src/components/map/IconFactory.js` | GeoMap 图标工厂，按角色生成 SVG 标记图标 |
| `src/components/map/MapPopup.vue` | GeoMap Popup 气泡组件（Vue 组件化） |
| `src/components/PhysicalAssetForm.vue` | 物理资产表单子组件（从 EditMonitor.vue 剥离）|
| `src/constants/cableTypes.js` | 线缆类型枚举常量，统一 i18n key |
| `src/pages/StatusDashboard.vue` | X-NET 状态看板页面 |

---

## 三、前端修改文件

以下文件对上游 Kuma 原始文件做了定制改动，升级时需要 **手动对比合并**：

### `src/pages/EditMonitor.vue`

| 改动 | 描述 |
|---|---|
| 新增物理资产表单区域 | 通过 `<PhysicalAssetForm v-model="monitor" />` 注入子组件 |
| `components` 注册 | 新增 `PhysicalAssetForm` |
| `monitorDefaults` | 新增以下默认值字段：`latitude`, `longitude`, `mac_address`, `physical_status`, `district`, `device_role`, `upstream_data_id`, `data_cable_type`, `upstream_power_id`, `power_cable_type`, `pppoe_username` |

### `src/pages/StatusPage.vue`

| 改动 | 描述 |
|---|---|
| 引入 `GeoMap` 组件 | 在页面中嵌入地理地图 |
| 引入 `buildStandardDeviceList` | 计算属性 `allMonitors` 调用适配层 |
| 路由参数传递 | 向 GeoMap 传递标准化设备列表 |

### `src/lang/zh-CN.json` / `src/lang/en.json`

新增了大量自定义 i18n key，所有新 key 均以下列前缀归组：

| Key 前缀 | 用途 |
|---|---|
| `role_*` | 设备物理角色名称 |
| `geo_error_*` | 地理定位错误提示 |
| `map_layer_*` | 地图图层名称 |
| `map_*` | 地图其他文本 |
| `optics_*`, `eth_*`, `hybrid_*`, `power_*` | 线缆类型枚举翻译 |
| `upstream_*`, `data_cable_*`, `power_cable_*` | 拓扑字段标签 |
| `node_*`, `navigate_*` | 其他 X-NET 专有文本 |

---

## 四、升级操作指南

1. 下载目标版本 Kuma 源码
2. 用 `git diff` 或 Beyond Compare 对比本文档中列出的每个文件
3. 将上游新功能/修复 cherry-pick 到本仓库
4. **重点检查** `server/server.js` 的 monitor 保存逻辑是否与本文档中列出的字段写入冲突
5. **重点检查** 数据库迁移脚本是否新增了与我们自定义字段同名的列（如发生冲突需手动合并）
6. 构建验证：`npm run build` 确保前端无编译错误
7. 功能验证：打开地图、编辑设备、检查 Popup 内容是否正常

---

> 维护人：龚万明  
> 如有新增改动，请在本文件对应章节追加记录。
