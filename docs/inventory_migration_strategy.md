# Inventory Migration Strategy (资产迁移与废弃策略)

当前系统的 `monitor_assets` 表混合了 GIS 空间属性与物理资产属性。为了构建纯粹的 `inventory_assets` 生命周期层，我们制定了如下平滑迁移与字段废弃策略。

## 1. 字段定位

### 保留在 `monitor_assets` (GIS 图层职责)
这些字段将永远留在 `monitor_assets`，因为它们属于展示和空间拓扑信息：
- `lat`
- `lng`
- `line_path`
- `cables`
- `topology` (若未来扩展)

### 进入 Deprecated 状态的 `monitor_assets` 字段
以下字段将被标记为 deprecated，后续将逐渐迁移到 `inventory_assets` 主表：
- `mac_address`
- `physical_status`
- `role` (设备角色应该由 inventory 定义)
- `district` (行政区域，业务属性应进 inventory)
- `pppoe_username` (业务账号属性应进 inventory)

## 2. 迁移原则

1. **不可立即删除**：在完全重构前端并切换读写逻辑之前，`monitor_assets` 里的 `mac_address` 等废弃字段不能在数据库中 DROP。
2. **读写向下兼容**：
   - 当前系统的所有 `socket.on('add')` 和 `editMonitor` 会继续同时向 `monitor_assets` 写入这些字段。
   - `GeoMap.vue` 依然依赖 `monitor_assets` 附带的 `mac_address`。
3. **逐步引流**：在接下来的 Phase 2 中，我们会建立双写机制。新建立的 `inventory_assets` 会成为最终真相 (Source of Truth)。

## 3. 保障旧代码稳定性的实施指南

- **不改原表结构**：不运行 DROP COLUMN 操作。
- **不改原 SQL**：`MonitorAssetsService.js` 中的查询、插入、UPSERT 均维持原样，确保 100% 测试通过。
- **并行建立新体系**：新服务 `InventoryAssetService.js` 将独立操作 `inventory_assets`，不与 `monitor_assets` 产生冲突。
