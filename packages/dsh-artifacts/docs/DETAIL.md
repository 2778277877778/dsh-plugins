# 产物栏

在会话头部（工作区上方）单开一栏，展示工作区里做好的成品；前面的直接列出来，超出部分收进「更多」。

## 位置

注册到 `conversation.session.header.utilities`（`kind: list`，scope `session`），渲染形态：

```
📦 产物 · 7   report.docx   chart.png   更多 5 ▾
```

- 前两项直接显示文件名（30 分钟内改过的加高亮色）；
- 「更多 N ▾」展开面板：完整相对路径 + 大小 + 相对时间；
- 面板点击外部自动关闭；数据每 20 秒刷新一次。

## 数据来源

`GET /dsh-artifacts/list?limit=40&sessionId=…`

- 工作区解析顺序：该 Session 的 `workingDirectory.get()`（若 agent 还活着）→ Session header 的 `cwd` → `workingDirectory.defaultDirectory`；
- 遍历深度 3、跳过 `node_modules`、`.git`、`.dsh`、`dist`、`build`、`.next` 等目录与点文件，最多 400 个候选；
- 按修改时间倒序，最多返回 40 条，附相对路径、字节数、可读大小、扩展名。

另提供模型工具 `artifacts_list`（`limit`、`sessionId`），便于直接回答"这次产出了什么"。

## 边界

- 这是**按文件系统事实**列产物，不认识"哪个是本次新建"——工作区里旧的成品同样会出现（用相对时间区分新鲜度）。
- 只遍历 3 层、400 个文件，超大仓库不会拖慢页面，但也可能漏掉更深的文件。
- 不提供打开/下载：浏览器拿不到本地文件句柄；需要长期保存请用「文件保管」插件。
- 只读：不会创建、修改、删除任何文件。
