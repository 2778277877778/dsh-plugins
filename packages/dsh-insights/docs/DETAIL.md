# 数据统计（Usage insights）

LobeHub 式"用量统计"在 DSH 上的对应实现，分两块：**已发货的每轮统计页签**，加上**本插件的用量与费用汇总工具**。

## 它做什么

1. **统计页签**：挂载随 DSH 发货但默认不启用的 `@deepseek-ai/dsh-experimental-client-ui-stats`，在「对话」「轨迹」旁多一个「统计」页签——每轮一行，展开看各步的上下文大小、输出词数、缓存命中率、首 token 延迟、模型与工具用时、输出速度、总用时条；合计行覆盖整段会话。
2. **`usage_report` 工具**：按时间窗汇总 **token 与预估费用**，分模型、分会话排行。这是 LobeHub 统计页里最显眼、而 DSH 原统计页没有的那部分。
3. **`usage_trend` 工具 + 设置页「用量趋势」**：扫描本机**全部持久化会话日志**（`~/.dsh/sessions/**/session.v4.jsonl.zstd`，zstd 解码，按文件 mtime 增量缓存），按本地日或周（周一起）分桶。设置里新增「用量趋势」一栏：4 张 KPI 卡（总 token / 请求数 / 缓存命中率 / 预估费用）、可切换**按天/按周**的平滑面积图、全历史周柱状图、模型分布条，数据来自 Host 路由 `/dsh-insights/trend`，与工具共用同一个 `scanUsage()`。

## 用法

```
问：今天用了多少 token、大概多少钱？
→ 模型调用 usage_report {"hours": 24}

问：这两个月每天用了多少？哪个星期最费？
→ 模型调用 usage_trend {"days": 60, "unit": "week"}
```

`usage_trend` 的渲染里带一条 Unicode 迷你曲线（`▁▂▃▄▅▆▇█`）和"最忙的三个桶"。完整可视化在 **设置 → 用量趋势**。

要**图片版仪表盘**（深/浅色都适合贴文档），跑：

```powershell
node dsh-insights\tools\trend-report.mjs .
# 生成 usage-dashboard.svg，可再 magick 转 PNG
```

仪表盘参考 LobeHub 的数据页视觉：浅色纸面、白色卡片 + 发丝描边、单一蓝色主色、KPI 大字 + 小标签、平滑面积曲线配渐变、圆角柱状图、模型占比横条。脚本与工具共用 `scanUsage()`；未配置价格时费用显示为「—」并注明原因。

参数：`hours`（默认 24，最大 8760）、`scope`（`all` 默认 / `current` 只看当前会话）。

## 费用从哪里来

价格来自用户自有的 JSON 表：`C:\Users\szwht\.dsh\usage-prices.json`（`DSH_USAGE_PRICES` 可改路径），首次运行自动生成骨架，**默认不含任何价格**：

```json
{
  "currency": "CNY",
  "unit": "per 1M tokens",
  "models": {
    "provider/model-id": { "input": 1, "output": 4, "cacheRead": 0.1, "cacheWrite": 1 }
  }
}
```

- 键可以是 `"provider/model"`，也可以是模型 id；前者优先。
- 单价按 **每百万 token** 计，字段 `input` / `output` / `cacheRead` / `cacheWrite`。
- **没有配置价格的模型不算 0 元**：报表里计入 `unpriced` 请求数并提示价格表路径，避免"看起来免费"。
- 请不要照抄示例数字——按你账单上的真实单价填写，费用才是可用的。

## 已知限制

- `usage_report` **只汇总"活着的"会话**；跨重启的历史用 `usage_trend`（读持久化日志）。
- `usage_trend` 依赖会话日志的内部格式（`session.v4.jsonl.zstd` 与 `assistant/message.data.usage`）：格式升级后需要同步调整；解析不出的行被跳过而不是报错。
- 首次扫描要解压全部日志（本机 75 个文件约 2.4B token）耗时数秒；之后按文件大小+mtime 缓存，只重解压变化过的文件。价格表改动不需要重新解码。
- 费用是**估算**：按你填的单价 × 上报的 token，不等同于账单（不打折、不区分阶梯价、图片请求按未计价处理）。
- 统计窗口按事件时间过滤，跨窗口的单个请求不会被拆分。
- 每轮统计页签是实验性包；它的字段口径（步数、墙钟时间）以该包文档为准。
- 页签出现在浏览器端，需要刷新一次页面才可见；`usage_report` 工具在安装后即可用。
