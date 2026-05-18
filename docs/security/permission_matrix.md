# X-NET EMS — 接口与权限矩阵 (API Permission Matrix)

本矩阵全面整理了 X-NET EMS 系统的 REST HTTP 接口和主要 WebSocket 事件的认证与授权机制，清晰呈现各模块的暴露面和防护等级。

---

## 1. REST HTTP 接口权限矩阵

| 请求方式 | 路由 / 接口路径 | 鉴权中间件 | 限制条件 / 访问控制行为 | 安全风险等级 |
| :--- | :--- | :--- | :--- | :--- |
| **GET** | `/api/system/health` | 无鉴权 | 公开。仅返回系统健康度、DB 连通及 Uptime 状态 | 🟢 安全 (Public) |
| **GET** | `/api/entry-page` | 无鉴权 | 公开。获取初始入口页路由，若域名匹配则跳转状态页 | 🟢 安全 (Public) |
| **ALL** | `/api/push/:pushToken` | 令牌校验 | 公开。被动推送接口，通过 `pushToken` 指引匹配单个设备 | 🟡 中风险 (需要 Token 防暴力枚举) |
| **GET** | `/api/badge/:id/...` | 状态校验 | 公开。支持状态、可用率、延时等徽章。**必须为公开监控项** | 🟢 安全 (已限制 Public 状态) |
| **GET** | `/api/status-page/:slug` | 状态校验 | 公开。拉取公共状态页的配置、组件及事件流。**仅可见公开分组** | 🟢 安全 (已限制 Public 状态) |
| **POST** | `/api/monitor/:id/coords` | **无鉴权** | **匿名可访问**。更新对应物理设备的地理纬度及经度坐标 | 🔴 高危 (已被匿名绕过) |
| **POST** | `/api/monitor/:id/cable-path`| **无鉴权** | **匿名可访问**。更新对应设备之间的光电缆连线拓扑走向 | 🔴 高危 (已被匿名绕过) |

---

## 2. WebSocket 事件权限矩阵

| 事件分类 | 事件名称 (Event Name) | 鉴权拦截器 | 会话隔离机制 | 用户所有权校验 (Ownership / ACL) |
| :--- | :--- | :--- | :--- | :--- |
| **连接与握手** | `login` | 无 | 无 | 校验密码与 2FA，成功后挂载 `socket.userID` |
| | `loginByToken` | 无 | 无 | 解析校验 JWT 签名有效性与密码指纹 |
| | `logout` | 无 | 无 | 清空会话挂载，主动退出绑定的 Room |
| **监控项管理** | `add` | `checkLogin` | 单租户空间 | 自动设置 `bean.user_id = socket.userID` |
| | `editMonitor` | `checkLogin` | 单租户空间 | 强校验：`bean.user_id === socket.userID` (越权拒绝) |
| | `updateMonitorPosition` | `checkLogin` | 广播隔离 | 强校验：归属该用户的 `monitor` 资产坐标修改 |
| | `updateLinePath` | `checkLogin` | 广播隔离 | 强校验：归属该用户的 `monitor` 物理连线修改 |
| | `deleteMonitor` | `checkLogin` | 级联删除 | 强校验：限制只能删除归属该用户的监控实例 |
| **设备资产扩展**| `getAsset` | `checkLogin` | 共享大表 | 粗粒度鉴权 (仅要求登录) |
| | `upsertAsset` | `checkLogin` | 审计追踪 | 粗粒度鉴权 (记录操作人员 ID/IP) |
| | `importAssets` | `checkLogin` | 批处理 | 粗粒度鉴权 (限制只有登录人员能进行 Excel 批量导入) |
| **系统核心** | `saveStatusPage` | `checkLogin` | 缓存联动 | 全局管理员鉴权 (目前等同于登录用户) |
| | `deleteStatusPage` | `checkLogin` | 级联垃圾清理 | 全局管理员鉴权 (目前等同于登录用户) |
| | `prepare2FA` | `checkLogin` | 二次验证 | 必须对当前会话密码进行 `doubleCheckPassword` 确认 |

---

## 3. 🚨 严重越权路径成因分析与防御对策

### 3.1 匿名 REST 端点篡改 GIS 数据漏洞成因
在 `api-router.js` 中开发 GIS 地图定位更新功能时，出于“方便现场运维工程师直接使用手持移动终端现场标记设备坐标”的需求，取消了登录限制。
但是，由于接口设计为无状态的 HTTP POST 路由，且没有校验任何动态临时凭证（如带有有效期签名的 Token），导致恶意用户可以通过遍历 `monitor_id`，恶意伪造位置包向后台发包，篡改电力监控系统的地理图层。

### 3.2 紧急修补方案 (Hotfix Strategy)
为了不破坏原生免密登录逻辑，同时限制匿名用户的操作：
1. **立即修补**：将 API 接口请求移交 WebSocket 对应通道（在 `monitor-socket-handler.js` 中，该功能已有完备的 `checkLogin` 和 `ownership` 过滤保护，安全等级极高）。
2. **REST 替换**：若现场确实只能使用 HTTP API 更新，必须为其引入 `apiAuth` 拦截，运维手持终端在发送更新坐标前必须使用对应的 `API Key` 作为 HTTP Basic Auth 密码进行鉴权发包。
