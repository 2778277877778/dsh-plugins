# dsh-plugins

为 [DeepSeek Harness](https://github.com/deepseek-ai) 桌面/Web 端写的一组本地插件：长期记忆、知识库、用量统计、系统设置页、MCP 连接器、发送队列排序。

- 目标版本：**DSH 0.2.2-rc.5**（Desktop profile）
- 形态：纯 JavaScript ESM bundle，**零 npm 依赖、无构建步骤**
- 数据：全部落在 `~/.dsh/` 下的独立文件，**从不写入会话日志**，删文件即清空

## 插件一览

| 包 | 作用 | 模型工具 | 设置页 |
|---|---|---|---|
| `dsh-memory` | 跨会话长期记忆，项目/全局作用域，相关条目注入提示词，可按轮自动提炼 | `memory_save` `memory_search` `memory_forget` `memory_auto` | 记忆 |
| `dsh-knowledge` | 把记忆按标签汇总成知识条目，幂等重写，记忆变化后自动学习 | `kb_search` `kb_write` `kb_forget` `kb_learn` | 知识库 |
| `dsh-insights` | 扫描持久化会话日志统计 token 用量与费用，按天/周出曲线 | `usage_report` `usage_trend` | 用量趋势 |
| `dsh-settings-pages` | 设备信息、环境与密码库、网络代理、系统工具、数据与回收站 | — | 5 栏 |
| `dsh-mcp-hub` | MCP 连接器管理（列表/添加/探测/重启/移除/开关），并可让模型自行连接 | `mcp_list` `mcp_connect` `mcp_disconnect` `mcp_probe` | MCP 连接 |
| `dsh-queue` | 查看并重排待发送消息队列 | `queue_list` `queue_reorder` | — |
| `dsh-retry-settings` | 调整当前提供方的模型请求重试次数与退避间隔 | — | 通用设置行 + 断网重试页 |
| `dsh-file-vault` | 把文件存到沙箱之外的持久保管库，可恢复到任意位置 | `vault_save` `vault_list` `vault_restore` `vault_remove` | 文件保管 |
| `dsh-workspace-guard` | 新建工作区前强制全屏确认，完全权限也不放行 | `workspace_create` `workspace_status` | 全屏遮罩 |
| `dsh-artifacts` | 会话头部一栏展示工作区成品，超出收进「更多」 | `artifacts_list` | — |

## 安装

任选一种，安装后**刷新一次页面**让客户端部分生效：

1. **设置 → 插件 → 添加插件**，选择对应包目录（如 `packages/dsh-memory`）；
2. 对 agent 说“安装这个本地目录”，即 `plugin_manager` 的 `install_bundle`；
3. 在 profile 的 `package.json` 里 `link:` 到目录（不推荐，需自行维护）。

> 更新已安装的插件后，进程内的模块代际不会自动刷新，**重启一次 DSH** 才会加载新代码；这是 Harness 的加载策略，不是插件的 bug。

## 各插件

### dsh-memory

- 显式保存 + 可选自动提炼（每轮结束后一次模型调用，最多归纳 3 条事实，标记 `source: auto`）。
- 记忆不进会话日志，存 `~/.dsh/memory/memory.json`；项目作用域按保存时的工作目录精确匹配。
- 提示词里注入紧凑召回块（项目优先、按更新时间倒序，上限 40 条 / 4000 字符）。
- 限制：词法检索，不分词；自动提炼有额外 token 成本（默认关闭，可在设置页或 `memory_auto` 开关）。

### dsh-knowledge

- `kb_learn` 把记忆按「作用域 + 项目 + 第一个标签」分组，幂等重写成条目；不额外调用模型。
- 记忆文件一变就在约 3 秒内自动学习（`fs.watch` + 60 秒 stat 兜底，`DSH_KNOWLEDGE_NO_WATCH=1` 可关）。
- 提示词只注入标题索引（最多 12 条 / 1200 字符），细节走 `kb_search`。
- 限制：词法检索；分组只看第一个标签；汇总是确定性的文本合并，不做归纳改写。

### dsh-insights

- `usage_report` 统计**活着的**会话；`usage_trend` 扫描 `~/.dsh/sessions/**/session.v4.jsonl.zstd`（多帧 zstd，逐帧解码），按天/周分桶，可跨重启。
- 费用来自用户自有的 `~/.dsh/usage-prices.json`（每百万 token 单价）；没配价的模型**报未计价，不假装 0 元**。
- `tools/trend-report.mjs` 生成一份仪表盘 SVG（浅色纸面、KPI 卡、平滑面积图、周柱、模型占比）。
- 限制：依赖会话日志内部格式（`session.v4`）；首次扫描需解压全部日志，之后按文件大小+mtime 缓存。

### dsh-settings-pages

在设置里增加五栏：设备、环境与密码库、网络代理、系统工具、数据与回收站。

- 密码库**只列 key，不读值**；环境变量里密钥类只显示掩码。
- 唯一的写操作是清理 `~/.dsh/cache`（二次确认，Host 只接受该动作名）。
- 限制：没有“回收站”（DSH 无列出/永久删除会话的接口）；代理页只读。

### dsh-mcp-hub

- 列表合并三个来源：manager 管理的服务器、本页添加的、profile 里独立 `dsh-mcp-client` 行（经 `configEditor.entries()` 只读展示）。
- 添加 `streamable-http` / `stdio` 连接器，写入 `~/.dsh/connectors.json` 并立即 `mcpManager.register()`；可开关、探测、重启、移除。
- **请求头只回传名称**，值存本地、不出进程。
- 限制：探测与重启只对 manager 管理的条目有效；不支持 OAuth 与 `${credential:REF}`。

### dsh-queue

- `queue_list` 看 `agent.inbox.nextTurn`（排队提示词）与 `nextStep`（steering/context）。
- `queue_reorder` 直接用收件箱的持久化 `inbox.splice('next-turn', …)` 重排：**消息 id 不变、不重新准入**，只重写发生变化的尾部；steering/context 不受影响。
- 队列只存在于运行中的会话；被 agent 取走时报告“被取走”而不是假装成功。

### dsh-retry-settings

- 在 **设置 → 通用** 加一行「断网重试」，同时注册一个同名设置页；两处复用同一个控件。
- 调节当前提供方（`agentDefaultModel` 的当前选择）的 `retryPolicy`：重试次数 0–100、首次退避 50–600000 ms，退避随后指数增长。
- 写盘走 `configEditor.edit()`：并合 `inherited + current`，保留 `mode`、`retryableCodes`、`jitterRatio` 等同级字段，`maxDelayMs` 取「原值 / 初始间隔×10 / 10000」最大；改动在当前 profile 的 `cordis.patch.yml` 落盘，下一个 agent 步骤生效，无需重启。
- 多提供方适配器（pi-ai）要求存在 `providers[<provider>]`，否则明确报错而不是写坏配置。
- 客户端挂载时会 `POST /dsh-retry/ping`，Host 把 `general`/`section` 的渲染时间记进 `GET /dsh-retry/get` 的 `client` 字段——用来确认设置行究竟渲染在哪个入口。
- 限制：`mode: always`（无限重试）不在页面编辑范围；只对 agent 步骤内的模型请求生效，直接 `ctx.llm.stream()` 仍是一次尝试。

### dsh-file-vault

- 保管库在 `~/.dsh/keep`（`DSH_VAULT_DIR` 可改）：工作区重置、沙箱回收、临时目录清理都带不走它。
- `vault_save` 复制文件并记录大小、SHA-256、来源、时间；`vault_restore` 写到任意绝对路径、自动建父目录、默认不覆盖、恢复后校验摘要；`vault_remove` 只删保管副本。
- guard：id 只接受插件生成的 `^[a-z0-9][a-z0-9-]{0,63}$`，不接受模型拼路径；只保管单个文件；恢复目标必须是绝对路径。
- 限制：明文存储、无配额与自动清理、不支持目录/去重/压缩。

### dsh-artifacts

- 注册到 `conversation.session.header.utilities`（`kind: list`，scope session）：`📦 产物 · N` + 前两项文件名 + `更多 N ▾` 面板。
- Host 提供 `GET /dsh-artifacts/list` 与工具 `artifacts_list`：解析会话工作区（live agent 的 `workingDirectory.get()` → Session header `cwd` → 部署默认目录），深度 3、跳过 `node_modules`/`.git`/`dist` 等，按 mtime 倒序最多 40 条。
- 限制：按文件系统事实列举，不区分"本次新建"；不提供打开/下载。

### dsh-workspace-guard

- `workspace_create` 自己就是闸门：挂起请求 → 客户端 `shell.overlay` 全屏对话框 → 用户批准才 `mkdir`。不读权限模式，也没有跳过参数。
- 默认 180 秒超时视为**拒绝**；无客户端时同样超时拒绝，绝不静默创建。已存在的目录直接回报 `exists`，不弹窗。
- 同一时间只允许一个待确认请求；答复必须带匹配的请求 id，伪造/过期一律 400。
- 限制：只创建空目录（不做模板/git init）、不切换会话工作目录、待确认请求是内存态（重启即丢弃）。

## 实现约定（踩过的坑）

- **资源路由只答 GET/HEAD**：`webServer.register({ resource })` 是资源语义，POST 会在匹配前被载体 405 拒绝。写操作必须用 `handler` 路由自己读写 node 的 req/res。
- **已安装的链接包更新不重载**：改代码后 `remove_bundle` + `install_bundle` 不保证换模块，通常需要重启；本仓库的包名保持稳定，不靠改名绕过。
- **跨插件不互相调用**：知识库通过监听记忆文件的变化跟随，而不是引入共享 Service。
- **工具输出必须是 lossless JSON**：`additionalProperties: false` 下不能带未声明字段，`undefined` 也会被拒。
- **持久化日志是多帧 zstd**：Node 的 `zstdDecompress()` 只解第一帧，扫描时要按 magic 逐帧解码。

## 开发

每个包都有离线 harness（假 Cordis 上下文，不需要启动 Harness）：

```bash
cd packages/dsh-memory      && node tests/harness.mjs
cd packages/dsh-knowledge   && node tests/harness.mjs
cd packages/dsh-insights    && node tests/harness.mjs && node tests/trend.mjs
cd packages/dsh-settings-pages && node tests/pages.mjs
cd packages/dsh-mcp-hub     && node tests/harness.mjs
cd packages/dsh-queue       && node tests/harness.mjs
cd packages/dsh-retry-settings && node tests/harness.mjs
cd packages/dsh-file-vault   && node tests/harness.mjs
cd packages/dsh-workspace-guard && node tests/harness.mjs
cd packages/dsh-artifacts     && node tests/harness.mjs
```

生成用量仪表盘：

```bash
node packages/dsh-insights/tools/trend-report.mjs .
```

## 安全

- 所有插件都在本机运行、只读写本机文件，不主动外发数据。
- 明文存储的位置：`~/.dsh/connectors.json`（MCP 请求头）、`~/.dsh/memory/`、`~/.dsh/knowledge/`。请自行按需收紧权限。
- 描述、文档与工具输出中的凭据一律掩码或只列名称。

## License

MIT
