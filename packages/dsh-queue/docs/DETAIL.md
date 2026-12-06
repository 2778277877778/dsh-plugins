# 发送队列排序

给 agent 正在工作时排队的多条消息提供“看顺序、改顺序”的能力。

## 它做什么

DSH 的 Agent 收件箱就是待发送队列：

- `agent.inbox.nextTurn`——普通排队的下一条提示词（`placement: queued`）；
- `agent.inbox.nextStep`——下一步立即注入的引导与上下文（`steering` / `context`）。

| 工具 | 作用 |
|---|---|
| `queue_list` | 按发送顺序列出（下标、id、placement、文本摘要） |
| `queue_reorder` | 把第 `from` 条排到第 `to` 位（0 起始，按 queued 序号） |

## 实现（v0.2 修正）

早先版本想通过 Remote 的 `prompt` 重新准入来“移动”，但那只会在队尾追加，不会重排既有队列——这是它没生效的原因。

现在直接调用收件箱自带的持久化接口：

```js
inbox.splice('next-turn', firstChangedIndex, removedCount, desiredSuffix)
```

- **消息 id 保持不变**，不重新准入、不触发新请求；
- 只重写“第一个顺序发生变化的位点”之后的部分（相邻移动只动后缀）；
- `nextStep` 里的 steering/context 完全不碰，它们的相对顺序有语义；
- 一次 splice 落地，失败时明确报“被取走”而不是假装成功。

## 使用

```
"看看队列里有什么" → queue_list
"把第 3 条挪到最前面" → queue_reorder {"from": 2, "to": 0}
```

## 边界

- 队列只在**运行中的会话**里存在；会话没有活跃 agent 时 `queue_reorder` 明确报错，`queue_list` 返回空。
- 下标按 queued 项计数，steering/context 不参与编号。
- 重排期间若 agent 已取走消息，splice 返回数量不符即中止并提示重新 `queue_list`。
- 还没有图形界面：这是模型可调用的工具；输入框上方的“上移/下移”按钮需要在 composer 附近注册客户端 slot。
