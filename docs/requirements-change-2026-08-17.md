# 需求调整记录 — 2026-08-17 账号管理重构

> 本文件记录 2026-08-17 用户反馈的 7 类改动，以及对原 v0.2/v0.6 spec 的差异说明。
>
> 关联 spec：[`docs/superpowers/specs/2026-08-17-account-management-redesign-design.md`](superpowers/specs/2026-08-17-account-management-redesign-design.md)

---

## 0. 调整背景

v0.6 上线后用户实际操作发现问题，主要集中在：
- navbar 层级冗余（3 级菜单但很多二级没用）
- 账号列表字段重复（平台、单日时长、收藏夹、养号按钮都在列表）
- check-login 状态不同步
- 多账号切换无法登出

---

## 1. 需求调整详情

### 1.1 navbar 顺序（R1）
**原**：账号总览 → 媒体账号管理 → 养号任务 → 管理台配置
**新**：账号总览 → **养号任务** → 媒体账号管理 → 管理台配置
**理由**：养号是高频操作，放更前

### 1.2 媒体账号管理扁平化（R2）
**原**：4 个二级菜单（账号列表、登录态、活跃度、风控）
**新**：只 1 个"账号列表"；其它 3 个删除或整合
**理由**：登录态管理 + 活跃度 重复；风控改成账号级弹框

### 1.3 账号列表字段清理（R3+R8+R9+R10）
**删字段**（表格列 / 编辑 dialog）：
- ❌ 平台列（每平台独立表，已通过顶部 Tab 筛选）
- ❌ 指定收藏夹（按推文维度，不放账号上）
- ❌ 单日时长（改成时间段，放风控配置）
- ❌ 养号按钮（移到养号任务页）

**改字段**：
- 优先级 slider → 下拉（低/中/高）
- 会话名 → "CDP 会话"（tooltip 解释语义）

### 1.4 名称 vs 会话名 语义（R4）
| 字段 | 含义 | 用户操作 |
|---|---|---|
| 名称 (name) | 账号"昵称"，**可重复** | 用户改 |
| 会话名 (session_name) | opencli session 唯一标识 | 系统生成，用户**不可见** |

### 1.5 check-login bug（R5）
**Bug**：check-login 成功但 login_status 仍 invalid
**根因**：check-login 调 opencli whoami 后只返回 bool，**没写回 DB**
**修**：API 必须 `UPDATE platform_accounts SET login_status=?, last_login_check_at=NOW()` 写回

### 1.6 check-login → 登录/登出 双按钮（R6）
**新增**：
- `POST /platform-accounts/{id}/login` —— 启 headless 引导用户扫码（返回登录 URL）
- `POST /platform-accounts/{id}/logout` —— 删 storage_state + opencli logout + login_status=logged_out
**UI**：账号列表"操作"列从"检查登录"改为"登录" + "登出"两个按钮

### 1.7 养号按钮迁移（R7）
**删**：账号列表"养号"按钮
**增**：养号任务页"新建养号任务"dialog 加"选择账号"下拉

### 1.8 风控配置账号级（R13+R14）
**原**：全局 RiskConfig（每平台一份）
**新**：账号级 RiskConfig（每账号一份）
**UI**：账号列表"操作"列加"风控"按钮 → 弹框（编辑该账号的风控参数）
**删字段**：`daily_like_limit`（用户认为没用）

### 1.9 路由删除（R11+R12）
| 路径 | 处理 |
|---|---|
| `/accounts/sessions` | 删（SessionsView 功能整合到 R6） |
| `/accounts/activity` | 删（功能移到养号页"统计卡片"） |

### 1.10 收藏快照索引（R15）
`favorite_snapshots` 加 `note_id` 字段（str, indexed）—— 支持按"推文"维度查询

---

## 2. 与原 spec 的差异

| 原 spec | 影响 | 本次调整 |
|---|---|---|
| v0.2 spec §2 PlatformAccount 字段 | daily_quota_seconds / target_board_name 字段定义 | 删除 |
| v0.2 spec §4 navbar 顺序 | 媒体账号管理 4 子菜单 | 扁平化 |
| v0.3 spec §5 risk-config API | 全局 risk-config | 改成账号级 |
| v0.6 spec §3.6 养号按钮 | 账号列表养号按钮 | 移到养号任务页 |
| v0.4 spec §2 check-login | check-login API | 加 login/logout 双 API |

---

## 3. 验收

- 后端 `pytest -q` 全绿
- 前端 `vitest run` 全绿
- 数据迁移 `alembic upgrade head` 0028 成功
- 重启 celery worker（model 改动）
- 浏览器手测见 [R1-R15 各验收项](superpowers/specs/2026-08-17-account-management-redesign-design.md)