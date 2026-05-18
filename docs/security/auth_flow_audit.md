# X-NET EMS — 认证链路审计报告 (Auth Flow Audit)

本报告针对当前 X-NET EMS 平台的认证链路与会话管理机制进行全面审计，梳理从登录入口、Token 签发、到会话生命周期和漏洞识别的整体逻辑。

---

## 1. 登录与认证流程

X-NET EMS 继承并扩展了 Uptime Kuma 的双轨认证体系：
- **API 接口认证**：使用基于 HTTP Basic Auth 的速率限制校验，支持用户名密码或 API Key 校验。
- **WebSocket 交互认证**：面向前端单页应用（SPA），连接后通过 Socket 事件进行动态握手认证。

### 1.1 登录流程图 (Mermaid)

```mermaid
sequenceDiagram
    autonumber
    actor Client as 客户端 (Vue Frontend)
    participant WS as WebSocket (socket.io)
    participant Express as HTTP Router (API)
    participant DB as SQLite / MariaDB

    Note over Client, WS: [场景 A: WebSocket 主动登录]
    Client->>WS: Emit "login" { username, password, [2fa_token] }
    WS->>DB: 查询 active = 1 的用户
    DB-->>WS: 返回用户信息及 Hash 密码
    WS->>WS: 校验密码及 2FA 状态
    alt 2FA 开启且未提供 Token
        WS-->>Client: Callback { tokenRequired: true }
    else 验证通过
        WS->>WS: 设置 socket.userID = user.id 并加入房间
        WS->>WS: 签发永不过期的 JWT Token
        WS-->>Client: Callback { ok: true, token }
    end

    Note over Client, WS: [场景 B: 令牌重连自动登录]
    Client->>WS: Emit "loginByToken" (jwt_token)
    WS->>WS: 解密 JWT，提取 username & 密码哈希特征 (h)
    WS->>DB: 查询用户是否存在及 active = 1
    DB-->>WS: 返回数据库最新密码哈希
    WS->>WS: 校验解码特征 decoded.h == shake256(db_password)
    alt 验证成功
        WS->>WS: 设置 socket.userID = user.id
        WS-->>Client: Callback { ok: true }
    else 验证失败 (如密码修改或 Token 篡改)
        WS-->>Client: Callback { ok: false, msg: "authInvalidToken" }
    end
```

---

## 2. Session 与 Token 生命周期机制

### 2.1 状态非保持与 JWT 构造
X-NET EMS 的后端是一个完全**无状态 (Stateless)** 的服务。对于 HTTP API，它没有任何基于 Express Session 的内存或 Redis 存储；对于 WebSocket，所有会话状态均依托于活动连接 `socket` 实例上的临时变量。

JWT 的签发方法位于 [server/model/user.js](file:///Users/gongwanming/Desktop/GitHub/X%E3%86%8DN%20E%20T%20EMS%20%E6%BA%90%E7%A0%81/server/model/user.js#L35-L49)：
```javascript
static createJWT(user, jwtSecret) {
    return jwt.sign(
        {
            username: user.username,
            h: shake256(user.password, SHAKE256_LENGTH),
        },
        jwtSecret
    );
}
```

### 2.2 生命周期核心缺陷分析
1. **无限生命周期 (Indefinite Lifespan)**：
   - 签发 JWT 时，`jwt.sign` 未指定任何超时时间参数（如 `expiresIn`），生成的是一个**永久有效**的令牌。
   - 唯一的吊销机制是“更改密码”。一旦用户更新密码，`user.password` 发生变化，旧 JWT 内部的哈希指纹 `decoded.h !== shake256(new_password)` 验证即失效。
   - **安全隐患**：如果 Token 被窃取，只要管理员不改密码，攻击者就拥有永久的后门通道。
2. **密钥一致性依赖**：
   - JWT 签名依赖在启动时从缓存/环境变量动态加载的唯一 `server.jwtSecret`。如果服务器重启时未持久化配置，可能会导致所有客户端强制重新登录。

---

## 3. WebSocket 识别与通信上下文

### 3.1 客户端身份识别与隔离
当 WebSocket 连接建立后，默认进入**未认证 (Unauthenticated)** 状态。一旦通过 `login` 或 `loginByToken` 验证，将 execute 以下初始化：

```javascript
async function afterLogin(socket, user) {
    socket.userID = user.id;   // 1. 动态挂载用户 ID 标识
    socket.join(user.id);       // 2. 将当前 socket 绑定到独立的用户 Room
    ...
}
```
- **单用户事件隔离**：在后续的推送事件中，服务器可通过 `io.to(user.id).emit(...)` 精确推送，确保了多账户（未来多租户）模式下的广播数据隔离。
- **上下文复用**：已挂载 `socket.userID` 的连接在生命周期内无需重复认证。

---

## 4. 权限校验点与鉴权拦截

### 4.1 checkLogin 拦截器
WebSocket 事件中，凡是涉及核心管理操作的接口都会在首行执行 `checkLogin(socket)`：
```javascript
function checkLogin(socket) {
    if (!socket.userID) {
        throw new Error("You are not logged in.");
    }
}
```
该拦截器仅做简单的“是否存在有效会话挂载”验证，等同于粗粒度的“已登录/未登录”判断，暂无任何基于角色 (RBAC) 或资源所有权 (ACL) 的多级校验。

---

## 5. 发现的重大漏洞与认证绕过点 (Critical Vulnerabilities)

在本次审计中，我们发现了 **2 处属于严重级别 (Risk Level: HIGH)** 的认证绕过点。这两处接口原本设计用于快速更新设备位置 and 连线，但由于忽略了身份校验拦截器，造成任何人均可通过公网匿名访问并篡改系统内的 GIS 数据。

### 🚨 漏洞 1：无鉴权设备坐标更新接口
- **接口位置**：[server/routers/api-router.js](file:///Users/gongwanming/Desktop/GitHub/XㆍN E T EMS 源码/server/routers/api-router.js#L663-L707)
- **代码路径**：`POST /api/monitor/:id/coords`
- **问题说明**：
  ```javascript
  router.post("/api/monitor/:id/coords", async (request, response) => {
      allowDevAllOrigin(response);
      try {
          const monitorID = parseInt(request.params.id);
          ...
          // 直接更新数据库
          const updated = await R.exec("UPDATE monitor_assets SET lat=?, lng=? WHERE monitor_id=?", [lat, lng, monitorID]);
          ...
  ```
  该接口**没有加载 `apiAuth` 也不执行任何会话检验**，攻击者可以通过构造合法的 `monitor_id`，恶意将关键电力监控点坐标移至太平洋，破坏整个 GIS 的大屏呈现与报警机制。

### 🚨 漏洞 2：无鉴权设备连线路径更新接口
- **接口位置**：[server/routers/api-router.js](file:///Users/gongwanming/Desktop/GitHub/XㆍN E T EMS 源码/server/routers/api-router.js#L709-L746)
- **代码路径**：`POST /api/monitor/:id/cable-path`
- **问题说明**：
  同上，直接接收前端传入的 `path` 数组进行反序列化并保存，匿名用户可篡改任意主干光缆、电缆的走向拓扑，造成严重的物理链路拓扑数据篡改。

---

## 6. 超级管理员硬编码检查

- **结论**：**不存在静态超级管理员硬编码。**
- **逻辑细节**：
  - 系统的免密登录 `disableAuth` 开启时，使用 `await R.findOne("user")` 默认加载数据库中的首个注册账户。
  - 基本所有的 CRUD 操作在执行所有权验证时，是基于动态绑定的 `socket.userID` 进行过滤：`R.findOne("monitor", " id = ? AND user_id = ? ", [monitorID, socket.userID])`。
  - 虽然不存在明文硬编码，但由于在 `server` 初始化或早期 `setup` 期间，任何人注册的第一个账户默认即为全局 Owner，在当前架构下拥有无限制的系统权限。
