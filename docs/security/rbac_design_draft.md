# X-NET EMS — RBAC 角色权限模型技术规约草案 (RBAC Design Draft)

本草案定义了 X-NET EMS 未来引入多账号角色控制时的数据库模型结构与底层核心安全策略实现规约，旨在为接下来的业务账号系统开发提供高度标准化的安全编程接口。

---

## 1. 渐进式数据库模型结构设计 (Data Schema)

我们为系统提供两个阶段的模型演进路线，以求在系统扩展灵活性与开发实施成本之间取得最佳平衡：

### 阶段一：字段扁平化模型 (Pragmatic Single-Column)
适用于快速开发与实施。直接在现有的 `user` 表上追加 `role` 列，依靠代码层的硬编码映射结构（Permission Map）来控制各接口权限。

```mermaid
erDiagram
    user {
        int id PK
        string username UK
        string password
        string role "default: 'admin'"
        boolean active
    }
```

### 阶段二：松耦合多对多关系模型 (Advanced Relational RBAC)
适用于未来更复杂的电力系统跨部门权限微调，允许管理员在后台为每个岗位自定义勾选可访问的细粒度菜单和按钮。

```mermaid
erDiagram
    user ||--o{ user_role : "assigns (1:N)"
    role ||--o{ user_role : "mapped (1:N)"
    role ||--o{ role_permission : "contains (1:N)"
    permission ||--o{ role_permission : "mapped (1:N)"

    user {
        int id PK
        string username
        boolean active
    }

    user_role {
        int id PK
        int user_id FK
        int role_id FK
    }

    role {
        int id PK
        string name UK "e.g., 'operator'"
        string description
    }

    role_permission {
        int id PK
        int role_id FK
        int permission_id FK
    }

    permission {
        int id PK
        string code UK "e.g., 'gis:coords:update'"
        string name
    }
```

---

## 2. 纵向越权防御：资源级所有权校验 (Data ACL Level Check)

除了基于角色的操作控制 (RBAC) 外，还必须引入**数据级访问控制列表 (ACL - Access Control List)**。即普通值班运维员（`operator`）只能修改自己创建/分配给自己的监控设备，而全局管理员（`admin`）具备跨租户/跨人员的全局重写能力。

### 2.1 统一所有权验证机制 (Ownership & Privilege Overrides)
在核心数据更新层，使用如下统一校验逻辑：

```javascript
/**
 * 校验当前用户是否拥有某个 Monitor 资源的写入权限
 * @param {object} socket 客户端 Socket 连接上下文
 * @param {number} monitorID 监控设备 ID
 * @returns {Promise<boolean>} 放行返回 true，否则抛出 Error
 */
async function checkMonitorOwnership(socket, monitorID) {
    // 1. 登录前置检查
    if (!socket.userID) {
        throw new Error("You are not logged in.");
    }

    // 2. 特权角色豁免：如果是全局管理员，直接放行，无需比对 user_id 归属
    if (socket.role === "admin") {
        return true;
    }

    // 3. 普通角色 ACL 约束：必须从数据库核实该 monitor 确实归属此 userID
    const monitor = await R.findOne("monitor", " id = ? ", [monitorID]);
    if (!monitor) {
        throw new Error("Target monitor not found.");
    }

    if (monitor.user_id !== socket.userID) {
        throw new Error("Permission denied: You do not own this monitor resource.");
    }

    return true;
}
```

---

## 3. 前端界面权限要素动态剔除 (Frontend UI Adaptation)

为了保证只读账户（`viewer`）和值班运维员（`operator`）在页面上不会因为误触无效按钮导致 API 报错，前端 Vue 视图必须支持基于角色权限树的动态视图剔除。

### 3.1 客户端角色缓存与响应式控制
1. **登录成功接收角色**：前端收到 Socket 返回的 `token` 及 `role`，将其缓存在 Vuex 或 Pinia 的全局 UserState 中。
2. **模板级指令过滤 (`v-permission`)**：
   在 Vue 视图中定义自定义指令 `v-permission` 或使用辅助函数 `hasPermission`：
   ```html
   <!-- 仅限管理员可见员工账号配置面板入口 -->
   <button v-if="hasPermission('admin')" @click="showEmployeeSettings">
     员工账号管理
   </button>

   <!-- 仅限管理员与运维人员操作拖拽保存 -->
   <div v-if="hasPermission('gis_write')" class="map-drag-handle">
     拖拽标定坐标
   </div>
   ```

### 3.2 UI 拦截辅助方法实现
```javascript
// src/util-frontend.js
export function hasPermission(userRole, requiredPermission) {
    if (!userRole) return false;
    
    // 超级管理员直接放行所有控制按钮
    if (userRole === "admin") return true;

    const permissions = {
        operator: ["gis_write", "asset_write", "incident_write"],
        viewer: []
    };

    const userPerms = permissions[userRole] || [];
    return userPerms.includes(requiredPermission);
}
```
通过前置 UI 条件断言与后置 API/WebSocket 强制校验的“前防后拦”双重沙箱闭环，可以以极低的侵入代价，构造一个高防护能力的专业 EMS 控制系统。
