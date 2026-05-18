# X-NET EMS — 数据库用户结构审计 (Database User Structure Audit)

本报告对当前 X-NET EMS 平台的数据库用户（User）表及与其关联的外键结构进行分析，评估其承载多用户管理、员工账号体系及权限分发的能力。

---

## 1. 核心用户表结构 (`user` Table)

根据 [db/knex_init_db.js](file:///Users/gongwanming/Desktop/GitHub/X%E3%86%8DN%20E%20T%20EMS%20%E6%BA%90%E7%A0%81/db/knex_init_db.js#L53-L64) 的表定义，当前 `user` 表字段如下：

| 字段名称 | 字段类型 | 约束条件 | 默认值 | 业务职责描述 |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY`, `AUTOINCREMENT` | - | 唯一用户标识 ID |
| `username` | `VARCHAR(255)` | `NOT NULL`, `UNIQUE` | - | 用户登录名 (唯一，大小写不敏感 `utf8_general_ci`) |
| `password` | `VARCHAR(255)` | `NULL` | - | 加密哈希密码 (通常为 bcrypt 格式) |
| `active` | `BOOLEAN` | `NOT NULL` | `true` (1) | 用户激活状态，`0` 表示被禁用 |
| `timezone` | `VARCHAR(150)` | `NULL` | - | 用户习惯时区配置 |
| `twofa_secret` | `VARCHAR(64)` | `NULL` | - | 两步验证密钥 (TOTP Secret) |
| `twofa_status` | `BOOLEAN` | `NOT NULL` | `false` (0) | 是否启用 2FA 状态机 |
| `twofa_last_token`| `VARCHAR(6)` | `NULL` | - | 记录最后一次成功的 2FA Token（防止重放攻击） |

---

## 2. 用户级关联外键关系图 (Entity-Relationship)

```mermaid
erDiagram
    user ||--o{ monitor : "owns (1:N)"
    user ||--o{ maintenance : "creates (1:N)"
    user ||--o{ api_key : "signs (1:N)"
    user ||--o{ asset_audit_log : "logs (1:N)"

    user {
        int id PK
        string username UK
        string password
        boolean active
        string timezone
        string twofa_secret
        boolean twofa_status
        string twofa_last_token
    }

    monitor {
        int id PK
        int user_id FK "ON DELETE SET NULL"
        string name
        string type
    }

    maintenance {
        int id PK
        int user_id FK "ON DELETE SET NULL"
        string title
    }

    api_key {
        int id PK
        int user_id FK "ON DELETE CASCADE"
        string key
    }

    asset_audit_log {
        int id PK
        int user_id FK "NULLABLE"
        string username
    }
```

### 2.1 关联表外键设计
1. **监控项表 (`monitor`)**：
   - `user_id` 关联 `user.id`。
   - 级联规则：`ON DELETE SET NULL`，`ON UPDATE CASCADE`。
   - **分析**：若删除创建人，监控项不会丢失，而是将归属人置为空 (NULL)，保证了监控任务的持续性。
2. **维护计划表 (`maintenance`)**：
   - `user_id` 关联 `user.id`。
   - 级联规则：`ON DELETE SET NULL`，`ON UPDATE CASCADE`。
   - **分析**：与监控表类似，属于安全级联，防止删除运维人员导致全局计划任务异常下线。
3. **接口调用密钥表 (`api_key`)**：
   - `user_id` 关联 `user.id`。
   - 级联规则：`ON DELETE CASCADE`，`ON UPDATE CASCADE`。
   - **分析**：一旦用户被删除，其绑定的外部集成自动化 API Key 将被同步彻底删除，杜绝孤立越权。
4. **资产操作审计日志 (`asset_audit_log`)**：
   - `user_id` 可空（NULLABLE），无强制外键约束，仅做流水记录。

---

## 3. 多用户隔离与权限扩展性评估

### 3.1 现有隔离机制的隐藏缺陷
尽管数据库架构在多张核心表上显式定义了 `user_id` 字段，且大部分 Socket CRUD 代码中带有 `WHERE user_id = ?`，但从平台全局运行逻辑上看，依然属于**强单一租户 (Single Tenant)** 逻辑：
1. **全局共享性配置 (Shared Context)**：
   - 通知渠道 (`notification`)、系统设置 (`setting`)、代理池 (`proxy`)、以及新引入的设备资产表 (`device_assets`) 等，均**未在数据库层绑定 `user_id`**，导致全系统用户共享同一套全局配置。
2. **缺少角色与权限定义 (No Role/Permission Field)**：
   - `user` 表内没有任何 `role` 字段或关联的权限角色对照表。
   - 只要 `user.active = 1` 且能够登录，所有的用户拥有的数据库权限及接口修改权限完全等同。
   - 无法满足“只读用户”、“现场运维”、“配置专家”及“全局管理员”等现实工作流中的角色切分。

### 3.2 引入员工账号系统前的数据库改造难点
1. **存量数据的所有权归属**：
   - 现存系统在无鉴权模式或单用户模式下，许多 `user_id` 可能为空或为系统默认的 `id = 1`（即超级管理员）。
   - 引入员工账号体系后，需要首先通过数据迁移脚本，对存量资产及监控项的归属进行初始化分配。
2. **必须引入中间映射表 (RBAC 实体扩展)**：
   - 不能简单在 `user` 表增加 `role` 字符串字段。企业级的安全审计需要支持“用户-角色”、“角色-权限”的多对多解耦配置，防止单列字段带来的扩展性瓶颈。
