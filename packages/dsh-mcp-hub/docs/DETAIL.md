# MCP 连接

在 **设置 → MCP 连接** 里管理 MCP 服务器，同时给模型提供 `mcp_list` / `mcp_connect` / `mcp_disconnect` / `mcp_probe` 四个工具——人和 agent 走同一份存储和同一套 manager 注册。

## 页面能做什么

| 能力 | 说明 |
|---|---|
| 列出 | 三个来源合并：manager 管理的服务器、本页添加的、profile 里用独立 `dsh-mcp-client` 行接入的（用 `configEditor.entries()` 读出，只读） |
| 连接 / 断开 | 本页添加的连接器可断开（定义保留、`enabled: false` 持久化），再点连接即重新注册 |
| 探测 | 连一次、列出工具、断开；回报工具数与耗时，或失败阶段 |
| 重启 | 销毁旧实例按当前条目重建（仅 manager 管理的） |
| 移除 | 仅本页添加的；profile 行请改 `cordis.patch.yml` |
| 添加 | `streamable-http`（URL + 请求头）或 `stdio`（命令 + 参数），写入 `~/.dsh/connectors.json` 并立即注册 |

## 模型能做什么

- `mcp_list` → 当前连接器及状态（用于先看清名字再动手）
- `mcp_connect {name, transport, url|command, args?, headers?, toolCallTimeoutMs?}` → 保存 + 注册 + 探测，返回工具名；工具栏里随即出现 `mcp__<name>__<tool>`
- `mcp_disconnect {name}` → 断开并保留定义
- `mcp_probe {name}` → 连通性检查

## 实现要点

- Host 半插件持有定义（JSON 存储），启动时逐条 `mcpManager.register(name, entry)`，disposer 管生命周期；`enabled: false` 的条目启动时不注册。
- 读 `GET /dsh-mcp-hub/list`（资源路由），写 `POST /dsh-mcp-hub/mutate`（处理器路由，资源路由只答 GET/HEAD）。
- profile 里的独立 MCP 客户端行不进入 `mcpManager.list()`，因此额外读 Loader 配置；这类行只读，状态显示为「配置档案 · 独立 MCP 客户端接入」。

## 安全边界

- **请求头只回传名称**，值保存在本机 JSON，从不发给浏览器（harness 断言列表与工具输出都不含密钥原文）。
- 名称约束 `[A-Za-z0-9_-]{1,32}`，与现有服务器重名会被拒绝。
- 移除/断开/开关只作用于本页添加的条目。

## 已知限制

- 探测与重启只对 **manager 管理**的连接器有效；profile 里独立接入的行不受本页控制（它们的工具已经直接可用）。
- 不支持 OAuth / `${credential:REF}` 模板。
- 请求头以明文存 `~/.dsh/connectors.json`，建议自行限制文件权限。
- 状态为采样值，不自动轮询。
