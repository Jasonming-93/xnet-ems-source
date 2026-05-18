# X-NET EMS — WebSocket 鉴权审计报告 (WebSocket Auth Audit)

本报告深入分析 X-NET EMS 的 WebSocket 连接管理及事件处理层面的权限防御深度，重点审查 `socket.io` 连接生命周期、`checkLogin` 的覆盖率、以及不同 Socket 事件的鉴权边界。

---

## 1. WebSocket 连接生命周期与默认权限

在 `server/server.js` 中，`io.on("connection")` 负责处理所有新到连接：
1. **连接建立**：默认是不具备任何 `socket.userID` 属性的匿名连接。
2. **初始化推送**：新连接自动触发一次无敏感信息的服务器配置发送 `sendInfo(socket, true)`。
3. **SETUP 检测**：如果系统尚未初始化（`needSetup` 为真），则会广播 `socket.emit("setup")`。

此时，除了执行 `login` 和 `loginByToken` 外，**任何需要认证的 Socket 事件如果强行调用，均会被 `checkLogin` 直接拦截并丢弃。**

---

## 2. 事件鉴权防线划分

根据审计，WebSocket 接口可以清晰地划分为三道权限防线：

```mermaid
graph TD
    A[客户端 Socket 连接] --> B{防线分类}
    B -->|1. 公开事件| C[无需 checkLogin]
    B -->|2. 半公开事件| D[基于 socket.userID 条件过滤]
    B -->|3. 私有管理事件| E[强 checkLogin 拦截]

    C --> C1[login / loginByToken / logout]
    C --> C2[发送基础信息 sendInfo]

    D --> D1[getIncidentHistory / statusPage 事件]

    E --> E1[monitorSocketHandler - add / editMonitor / deleteMonitor]
    E --> E2[assetSocketHandler - getAsset / upsertAsset]
    E --> E3[settingsSocketHandler - 修改密码 / 核心设置]
```

### 2.1 强鉴权管理级事件 (Auth Only)
在 `server/server.js` [738-771行](file:///Users/gongwanming/Desktop/GitHub/X%E3%86%8DN%20E%20T%20EMS%20%E6%BA%90%E7%A0%81/server/server.js#L738-L771)，以下所有子处理器注册的事件，都通过注入的 `checkLogin` 方法进行保护：
- `monitorSocketHandler` (监控任务 CRUD)
- `tagSocketHandler` (标签管理)
- `assetSocketHandler` (设备资产 upsert/查询/导入)
- `heartbeatSocketHandler` (历史心跳查询与指标重置)
- `settingsSocketHandler` (全局配置及管理员密码操作)
- `notificationSocketHandler` (告警渠道修改)
- `statusPageSocketHandler` (状态页**管理**端操作，如 `saveStatusPage`, `deleteStatusPage`, `postIncident`)

### 2.2 半公开事件 (Mixed/Public Allowed)
部分接口允许匿名访问（如状态页访问），此时其鉴权逻辑为**动态检查**而非一刀切：
- **`getIncidentHistory`** [103-122行](file:///Users/gongwanming/Desktop/GitHub/X%E3%86%8DN%20E%20T%20EMS%20%E6%BA%90%E7%A0%81/server/status-page-socket-handler.js#L103-L122)：
  ```javascript
  const isPublic = !socket.userID;
  const result = await StatusPage.getIncidentHistory(statusPageID, cursor, isPublic);
  ```
  **逻辑**：若客户端未登录 (`!socket.userID`)，则该接口仅返回对外公开发布的故障历史记录；若客户端已登录，则返回包括内部草稿、未发布计划在内的完整历史。这是极佳的防御式编程范式。

---

## 3. WebSocket 越权防范与所有权校验

在近期的重构中，X-NET EMS 针对地理位置坐标及连线更新的 WebSocket 事件进行了重大安全加固：
1. **坐标更新 (`updateMonitorCoords` / `updateMonitorPosition`)**：
   - 之前只进行 `checkLogin`，没有对 Monitor 实例的所有权归属进行核对。
   - **重构加固后**：
     ```javascript
     const ownership = await R.findOne("monitor", "id = ? AND user_id = ?", [monitorID, socket.userID]);
     if (!ownership) {
         throw new Error("Permission denied: monitor not found or access forbidden");
     }
     ```
     强制要求 `user_id` 与 Socket 的持有者一致，实现了租户/用户层级的 ACL 级校验，彻底消除了纵向越权隐患。
2. **线路路径更新 (`updateLinePath`)**：
   - 同样加固了 `ownership` 过滤，确保只有归属该监控项的管理员才能修改对应的光缆物理走向。

---

## 4. WebSocket 漏洞防御建议

目前 WebSocket 鉴权虽在大部分场景表现优异，但在系统集成和未来的多角色 (RBAC) 升级中，仍需要防范以下隐患：
1. **2FA 会话重叠漏洞**：
   - 用户成功验证用户名密码后，如果系统开启了 2FA，虽然未提供 2FA Token 的客户端无法获取 JWT，但在通过 `login` 事件内部验证用户名密码成功的一瞬间，如果未做严格的 Socket 会话拦截，由于此 Socket 连接的 `socket.userID` 已被动态挂载，攻击者可以使用此“半登录”状态的活动 Socket 发送管理事件。
   - **防范建议**：在 `afterLogin` 挂载 `socket.userID` 前，必须前置校验 `user.twofa_status === 0` 或 2FA TOTP Token 验证通过。
