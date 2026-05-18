# X-NET EMS — 员工账号系统可行性与设计方案 (Employee Auth Architecture Proposal)

本方案旨在针对 X-NET EMS 系统的业务特点，设计一套**无侵入、高向下兼容、具备 RBAC 扩展能力**的员工账号与权限分发体系。该设计确保在不破坏现有登录逻辑、不影响 Uptime Kuma 核心监控和 GIS 组件的前提下，为平台注入企业级账号管控能力。

---

## 1. 核心设计原则 (Guiding Principles)

为了满足现场 7x24 稳定运行的高可靠性指标，设计遵循以下五项红线原则：
1. **不破坏存量登录逻辑**：首位注册的系统管理员（User ID = 1）作为全局 Owner，所有现有的密码哈希校验、2FA 双因子认证及 Token 签发格式 `User.createJWT` 逻辑维持 100% 兼容。
2. **不干扰 Uptime Kuma 原生认证机制**：不对 Basic Auth 及 API Key 的核心类（如 `auth.js` 内部的 `userAuthorizer`）做大面积破坏性修改，确保外部第三方脚本集成可用。
3. **无缝契合 WebSocket 会话体系**：保持 Socket 连接上的 `socket.userID` 指针，通过向其扩展权限特征来实现接口级的权限阻断。
4. **确保 GIS 及 Asset 渲染零受损**：资产大图的数据获取和 Delta 增量事件广播层继续维持原有的事件通道，仅在数据提交写入前置拦截过滤。
5. **极简渐进式数据库迁移**：避免大规模表关联拆分，利用 SQLite/MariaDB 健壮的默认值字段特性，实现数据库级别的平滑版本升级。

---

## 2. 权限模型设计 (RBAC - Role Based Access Control)

我们采用标准的 **RBAC0** 模型，将“用户（User）”与“权限（Permission）”解耦，通过“角色（Role）”进行映射。

```mermaid
graph LR
    User1[管理员 / 现场 Owner] -->|绑定| RoleAdmin[管理员 Role: admin]
    User2[值班运维人员] -->|绑定| RoleOperator[运维 Role: operator]
    User3[外来参观/只读大屏] -->|绑定| RoleViewer[审计/大屏 Role: viewer]

    RoleAdmin -->|拥有全部权限| PermManage[设备增删改 / 系统参数设置]
    RoleOperator -->|地理更新权限| PermGIS[GIS 坐标/光电缆走向微调]
    RoleOperator -->|故障响应权限| PermIncident[故障工单生成/处理]
    RoleViewer -->|仅度量获取权限| PermRead[资产大图/心跳可用率读取]
```

### 2.1 角色定义与职责边界

| 角色名称 (Role) | 数据库标识 | 物理职责边界定义 | 拥有的核心事件/API 权限集 |
| :--- | :--- | :--- | :--- |
| **超级管理员** | `admin` | 拥有系统全权。可进行系统初设、员工账号增删改、告警渠道设置等。 | 所有 WebSocket 事件与 API (包括 `saveStatusPage`, `deleteStatusPage`, `apiKey` 等) |
| **值班运维员** | `operator` | 负责现场设备的日常运维。支持坐标拖拽、线缆调整、添加新监控、发布维护工单等。 | `editMonitor`, `updateMonitorPosition`, `updateLinePath`, `upsertAsset`, `postIncident` |
| **只读观察员** | `viewer` | 面向控制大屏或只读巡检。仅允许查询和读取，任何写操作/更新操作直接拒绝。 | `getMonitorList`, `getMonitor`, `getAsset`, `getMonitorBeats` |

---

## 3. 渐进式数据库升级路径 (Database Migration)

为了平滑引入角色，需要在 `user` 表上引入一个带有默认值约束的 `role` 字段。

### 3.1 迁移脚本设计
在 `db/knex_migrations` 中新增 migration 文件 `2026-05-18-0000-add-role-to-user.js`：
```javascript
exports.up = async function (knex) {
    const hasColumn = await knex.schema.hasColumn("user", "role");
    if (!hasColumn) {
        await knex.schema.table("user", function (table) {
            // 引入角色列，默认为 'admin' 保证历史存量用户全部升级为管理员角色
            table.string("role", 50).notNullable().defaultTo("admin");
        });
    }
};

exports.down = async function (knex) {
    await knex.schema.table("user", function (table) {
        table.dropColumn("role");
    });
};
```
**说明**：通过指定默认值为 `admin`，存量的唯一账户（Owner）直接获得超级管理员角色，实现升级后 0 业务中断。

---

## 4. 后端接口鉴权统一加固方案 (Unified Security Interceptor)

### 4.1 会话特征注入
在 `afterLogin` 阶段，从数据库中提取该用户的 `role` 属性，直接动态挂载到连接的 `socket` 上：
```diff
async function afterLogin(socket, user) {
    socket.userID = user.id;
+   socket.role = user.role || "viewer"; // 动态挂载角色权限标记
    socket.join(user.id);
    ...
```

### 4.2 checkPermission 拦截器设计
在 `server/util-server.js` 或自定义核心验证库中，扩展权限拦截器：
```javascript
/**
 * 角色与权限映射表 (RBAC 策略集)
 */
const ROLE_PERMISSIONS = {
    admin: ["*"], // 管理员拥有通配权限
    operator: [
        "monitor_read", "monitor_write",
        "gis_write", "asset_write", "incident_write"
    ],
    viewer: [
        "monitor_read", "asset_read"
    ]
};

/**
 * 统一权限验证中间件
 * @param {Socket} socket 客户端活动的 Socket
 * @param {string} permission 动作所需的权限标识
 * @throws {Error} 越权时抛出异常
 */
function checkPermission(socket, permission) {
    // 1. 首道防线：强制执行登录检查
    if (!socket.userID) {
        throw new Error("You are not logged in.");
    }

    const role = socket.role || "viewer";
    const allowedPermissions = ROLE_PERMISSIONS[role] || [];

    // 2. 二道防线：通配符或精确匹配权限集
    if (allowedPermissions.includes("*") || allowedPermissions.includes(permission)) {
        return true; // 校验放行
    }

    // 3. 越权防御：直接抛出异常，阻断底层数据库写操作
    throw new Error(`Permission denied: Action requires [${permission}] permission.`);
}
```

### 4.3 WebSocket CRUD 接口侵入式升级示例
以 `updateMonitorPosition` (拖拽标记坐标) 事件为例，升级仅需替换头部校验方法：
```javascript
// monitor-socket-handler.js
async function updateMonitorCoordsHandler(monitorID, lat, lng, callback) {
    try {
        // - checkLogin(socket); 
        // + 使用细粒度权限校验代替单纯登录校验
        checkPermission(socket, "gis_write"); 
        
        const parsedLat = parseFloat(lat);
        ...
```
这种非侵入式扩展不仅使逻辑高度集中化，而且修改量微乎其微，非常利于开发和后期维护。
