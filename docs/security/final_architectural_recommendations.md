# X-NET EMS — 安全架构加固与工程落地建议 (Final Architectural Recommendations)

本报告基于本次 X-NET EMS 平台的全面安全审计结果，提出针对高危漏洞修复、Token 生命周期缩减、网络重连会话健壮性以及员工账号系统稳妥上线的核心工程落地建议。

---

## 1. 🚨 针对高危漏洞（未鉴权 API 绕过）的紧急修复方案

在 [api-router.js](file:///Users/gongwanming/Desktop/GitHub/X%E3%86%8DN%20E%20T%20EMS%20%E6%BA%90%E7%A0%81/server/routers/api-router.js) 中暴露的匿名写操作必须立即进行安全合规加固，我们建议采取以下双重防护措施：

### 建议 1.1：对于移动手持终端，引入 API Key Basic 鉴权
在 `api-router.js` 的这两个路由上，强制引入 `server/auth.js` 中已有的 `apiAuth` 中间件，并要求运维人员通过手持设备发起请求时，必须在 HTTP Header 中附带系统生成的 `API Key`：

```javascript
const { apiAuth } = require("../auth");

// [已修复] 强制加载 apiAuth 中间件
router.post("/api/monitor/:id/coords", apiAuth, async (request, response) => {
    ...
});

router.post("/api/monitor/:id/cable-path", apiAuth, async (request, response) => {
    ...
});
```

### 建议 1.2：推荐全面收归 WebSocket 通道进行坐标更新
由于 `monitor-socket-handler.js` 中已经集成了极其严密的：
- `checkLogin(socket)`（登录状态检验）
- `ownership` 所有权比对（防止越权修改他人设备）
- `monitorPositionDelta` 的毫秒级广播机制

应在前端 GIS 地图修改逻辑中，**全面废弃 HTTP POST 发包模式**，一律改用客户端 Socket 的 `socket.emit("updateMonitorPosition", ...)`，该事件已经完美实现了防御纵深，不会存在任何被脱轨篡改的可能。

---

## 2. JWT 令牌生命周期合理化收缩 (JWT Security Hardening)

为彻底阻断“一次登录，终身有效”带来的安全泄露风险，必须对 `jsonwebtoken` 的签发配置引入超时控制（建议 15~30 天），既保证工业场景运维的便捷性，又限制了令牌外泄的危害时长。

### 核心修改方案：
在 [server/model/user.js](file:///Users/gongwanming/Desktop/GitHub/X%E3%86%8DN%20E%20T%20EMS%20%E6%BA%90%E7%A0%81/server/model/user.js#L35-L49) 中，向 `jwt.sign` 注入 `expiresIn` 参数：

```javascript
static createJWT(user, jwtSecret) {
    return jwt.sign(
        {
            username: user.username,
            h: shake256(user.password, SHAKE256_LENGTH),
        },
        jwtSecret,
        {
            expiresIn: "30d" // 令牌最大有效期限制为 30 天
        }
    );
}
```

---

## 3. 面向恶劣无线通信环境的会话自动重连与灾备

针对电力巡检中常见的野外无线网（如肯尼亚移动网络等）频发丢包、闪断的特征，应在客户端的 `socket.js` 重连恢复机制中实施灾备机制：
1. **无感静默重连**：当 WebSocket 触发 `disconnect` 重新连接时，前端自动调取 LocalStorage 中的 JWT，通过 `loginByToken` 机制静默验证。如果 Token 依然在有效期内，瞬间重构会话，业务无感中断。
2. **离线数据缓冲**：如果重连验证在等待响应中，任何拖拽 GIS 设备的操作应先暂存于客户端 local queue 中，待 `loginByToken` 回包确认 `ok: true` 的瞬间，批量重发暂存位置包，彻底消除幽灵网络下的状态丢失。

---

## 4. 员工账号系统的渐进式开发路线图 (Implementation Plan)

我们强烈建议分两步实施员工账号系统的改造，以确保在上线测试期间 0 系统崩溃率。

```mermaid
gantt
    title X-NET EMS 账号系统落地实施步骤
    dateFormat  YYYY-MM-DD
    section 第一阶段: 平滑兼容升级
    设计 role 列迁移脚本           :active, a1, 2026-05-18, 2d
    后端 checkPermission 统一鉴权层实现 :active, a2, after a1, 3d
    Socket CRUD 逻辑无缝接入校验     :active, a3, after a2, 3d
    section 第二阶段: 员工功能发布
    前端 UI 元素动态剔除支持         : b1, after a3, 4d
    员工增删改与角色分配界面开发       : b2, after b1, 4d
    现场可用性 7x24 联调测试        : b3, after b2, 5d
```

### 落地安全警示：
- 在第一阶段上线时，**切勿直接删除 `user_id = 1` 的原生超级管理员**，否则可能导致大量历史关联 monitor 陷入孤立状态。
- 所有开发应在测试环境通过数据导入导出做一次完整的防丢失（Backup Integrity）演练，验证数据备份及物理资产还原。
