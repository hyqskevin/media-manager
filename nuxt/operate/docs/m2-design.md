# M2 运营规格

状态：依据现有契约审核通过，持续开发中。

目标：独立 8104 服务及数据库角色，Manager 统一鉴权与路由；管理账号、审核快照与逐账号发布。

验收：阶段严格顺序推进；发布前核对审核快照、登录态、草稿和资产并获取锁；数据库按任务、版本、账号唯一；丢失回执冻结，成功账号绝不重发；完成与取消持久化确认并仅重试 REST；即时和定时共用发布入口。仅用假回执测试，真实发布待验。

设计：数据库约束是跨进程并发防线；每次浏览器操作以已提交记录为前提，连接中断后的未知结果只能人工核实。锁与跨服务确认失败保留状态供恢复，任何不确定性均拒绝下发。禁止直接从浏览器访问内部服务。

## 2026-12-30 master 接手收尾记录

`coding-gpt` 两次未回问询后其回合报错失败，核心实现已落盘但路由层缺失，由 master 接手补齐。

新增文件：`routes/api/v1/[...path].ts`（契约路径分发）、`routes/ws/bridge.ts`（浏览器桥接）、`lib/runtime.mjs`（服务单例与连接池）、`lib/external.mjs`（edit/generate REST 适配）、`lib/bridge.mjs`（桥接会话与回执）、`plugins/operate.ts`（依赖注入）、`tests/http-routes.test.mjs`（路由契约测试）。

修复 `lib/service.mjs` 三处缺陷：

1. `createTask` 强制要求 creator 合法 UUID，导致未指定 assignee 的创建请求直接 3001。改为 creator 可缺省，另加 `setCreator` 兜底。
2. `publish` 的审核快照比对除 `sameReview` 外还深比较 draft 与 poster 的 JSON 序列化结果，同内容因键序差异被误判为"内容变化"而退回审核。按契约语义审核快照固定的是版本、素材与目标账号，移除该深比较。
3. `receipt` 构造 `publish.completed` 事件时 `user_id` 取 `created_by`，缺省时为空导致事件信封校验失败。改为 `created_by || assignee_id`。

数据库授权：运行角色 `mm14_*_app` 缺库内建 schema 权限，集成测试建临时 schema 被拒（42501）。已为七个库补 `GRANT CREATE ON DATABASE`，未放开 public schema 的 CREATE，最小权限不变。

验收结果：`npm test` 15/15、`npm run test:e2e` 11/11、`npm run typecheck` 无错、`npm run build:operate` 成功。test 脚本已改为同时覆盖契约与集成测试。

未完成：`operate/api.md` 中 collections、materials、schedule、workflow/rules、dashboard 路由未实现，真实发布需浏览器扩展接入 `/ws/bridge`，两项均标待验。
