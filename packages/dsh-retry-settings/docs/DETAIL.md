# 断网重试

在 **设置 → 通用** 增加一行"断网重试"，调节当前提供方的模型请求重试次数与退避间隔。

## 它做什么

DSH 的重试策略属于**提供方适配器**（`dsh-llm-pi-ai` / `dsh-llm-deepseek-*` 的 `retryPolicy`），`dsh-llm-retry` 只是执行器、本身没有配置。本插件把那一行配置读出来做成两个输入：

| 字段 | 含义 | 取值 |
|---|---|---|
| 重试次数 | 首次请求之后允许的额外重试（`maxRetries`） | 0–100 的整数 |
| 间隔（毫秒） | 首次退避延迟（`backoff.initialDelayMs`），之后指数增长 | 50–600000 的整数 |

保存走 `configEditor.edit()`：写进 profile 的 `cordis.patch.yml` 并触发 Loader 协调，**下一个 agent 步骤起生效**，无需重启。

## 工作方式

1. 用 `agentDefaultModel.currentSelection().provider` 找当前提供方；
2. 按名字匹配适配器行：`deepseek*` → `dsh-llm-deepseek-*`，其它 → `dsh-llm-pi-ai`；
3. 多提供方适配器要求存在该提供方的 profile（`providers[<provider>]`），否则报"找不到可写的配置行"而不是乱写；
4. 合并现有 `retryPolicy` 后写入：保留 `mode`、`retryableCodes`、`jitterRatio` 等未改字段，`maxDelayMs` 取原值、初始间隔×10、10000 三者中的最大值。

页面显示的退避上限与抖动来自实际配置（缺省时分别是 10000 ms 与 10%）。

## 边界

- 只对 **agent 步骤内**的模型请求生效；直接 `ctx.llm.stream()` 的调用仍是一次尝试（上游设计如此）。
- `mode: always`（无限重试）不在本页编辑范围；需要时手改 profile。
- 没有"每分钟请求数"之类的限流配置，只有次数与间隔。
- 这是设置行的客户端插件，刷新一次页面后出现。
