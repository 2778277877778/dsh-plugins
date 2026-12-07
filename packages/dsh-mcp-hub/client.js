window.__ModuleLoader__.load({
  id: '@local/dsh-mcp-hub',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState } = React

    const API = '/dsh-mcp-hub'

    const CSS = `
.dsh-con-page { display: flex; flex-direction: column; gap: 16px; padding: 4px 2px 28px; color: var(--dsw-alias-label-primary); font-size: 13px; }
.dsh-con-head { display: flex; flex-direction: column; gap: 6px; }
.dsh-con-title-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.dsh-con-title { font-size: 19px; font-weight: 600; letter-spacing: -0.01em; }
.dsh-con-pill { font-size: 11px; padding: 2px 9px; border-radius: 9999px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); border: 1px solid var(--dsw-alias-border-l1); }
.dsh-con-pill[data-tone="warn"] { color: var(--dsw-alias-state-warn-primary); }
.dsh-con-sub { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.67; max-width: 74ch; }
.dsh-con-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; }
.dsh-con-stat { display: flex; flex-direction: column; gap: 4px; padding: 14px 16px; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); }
.dsh-con-stat-v { font-size: 20px; font-weight: 600; line-height: 1.2; font-variant-numeric: tabular-nums; }
.dsh-con-stat-l { font-size: 11px; letter-spacing: 0.04em; color: var(--dsw-alias-label-secondary); }
.dsh-con-card { display: flex; flex-direction: column; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); overflow: hidden; }
.dsh-con-card-head { padding: 12px 16px 8px; font-size: 11px; font-weight: 600; letter-spacing: 0.06em; color: var(--dsw-alias-label-secondary); }
.dsh-con-item { display: grid; grid-template-columns: 1fr auto; gap: 12px; padding: 12px 16px; border-top: 1px solid var(--dsw-alias-border-l1); align-items: start; }
.dsh-con-item:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-con-name { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 13px; font-weight: 600; }
.dsh-con-badge { font-size: 10.5px; font-weight: 400; padding: 1px 7px; border-radius: 9999px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); border: 1px solid var(--dsw-alias-border-l1); }
.dsh-con-target { margin-top: 4px; font-family: ui-monospace, Consolas, monospace; font-size: 11.5px; color: var(--dsw-alias-label-secondary); word-break: break-all; }
.dsh-con-meta { margin-top: 6px; display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.dsh-con-status { font-size: 11.5px; color: var(--dsw-alias-label-secondary); }
.dsh-con-status[data-state="connected"] { color: var(--dsw-alias-state-success-primary); }
.dsh-con-status[data-state="failed"] { color: var(--dsw-alias-state-error-primary); }
.dsh-con-status[data-state="connecting"], .dsh-con-status[data-state="reconnecting"] { color: var(--dsw-alias-state-warn-primary); }
.dsh-con-actions { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
.dsh-con-btn { height: 28px; padding: 0 11px; border-radius: 9px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-size: 12px; cursor: pointer; }
.dsh-con-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-con-btn:disabled { opacity: 0.5; cursor: default; }
.dsh-con-btn[data-tone="danger"] { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, transparent); }
.dsh-con-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; padding: 0 16px 16px; }
.dsh-con-field { display: flex; flex-direction: column; gap: 5px; }
.dsh-con-field[data-wide="true"] { grid-column: 1 / -1; }
.dsh-con-label { font-size: 11px; color: var(--dsw-alias-label-secondary); }
.dsh-con-input, .dsh-con-select, .dsh-con-textarea { height: 32px; padding: 0 10px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-size: 12.5px; font-family: inherit; }
.dsh-con-textarea { height: 64px; padding: 8px 10px; resize: vertical; font-family: ui-monospace, Consolas, monospace; font-size: 11.5px; }
.dsh-con-input:focus-visible, .dsh-con-select:focus-visible, .dsh-con-textarea:focus-visible, .dsh-con-btn:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 1px; }
.dsh-con-note { font-size: 12px; color: var(--dsw-alias-state-success-primary); }
.dsh-con-error { font-size: 12px; color: var(--dsw-alias-state-error-primary); }
.dsh-con-empty { padding: 18px 16px; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dsh-con-footer { display: flex; align-items: center; gap: 10px; font-size: 11px; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }
`

    /** One request against the connector routes. */
    async function call(path, body) {
      const response = await fetch(`${API}${path}`, body === undefined
        ? { credentials: 'same-origin' }
        : {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload?.error ?? `HTTP ${response.status}`)
      return payload
    }

    const KIND_LABEL = { custom: '本页添加', configured: '配置档案', managed: '其他插件' }

    /** Settings → 连接器. */
    function Connectors() {
      const [state, setState] = useState({ status: 'loading' })
      const [note, setNote] = useState('')
      const [busy, setBusy] = useState(false)
      const [form, setForm] = useState({ name: '', transport: 'streamable-http', url: '', command: '', args: '', headers: '', timeout: '' })

      const reload = () => {
        call('/list')
          .then(data => setState({ status: 'ready', data }))
          .catch(error => setState({ status: 'error', message: String(error?.message ?? error) }))
      }
      useEffect(() => { reload() }, [])

      const mutate = async (body, done) => {
        setBusy(true)
        setNote('')
        try {
          const payload = await call('/mutate', body)
          setState({ status: 'ready', data: payload })
          if (done !== undefined) setNote(typeof done === 'function' ? done(payload) : done)
        } catch (error) {
          setNote(`操作失败：${String(error?.message ?? error)}`)
        } finally {
          setBusy(false)
        }
      }

      const style = h('style', { key: 'style' }, CSS)
      if (state.status === 'loading') return h('div', { className: 'dsh-con-page' }, style, h('div', { className: 'dsh-con-sub' }, '正在读取连接器…'))
      if (state.status === 'error') {
        return h('div', { className: 'dsh-con-page' }, style,
          h('div', { className: 'dsh-con-error', 'aria-live': 'polite' }, `连接器读取失败：${state.message}`),
          h('button', { className: 'dsh-con-btn', onClick: reload }, '重试'))
      }

      const data = state.data
      const rows = Array.isArray(data.connectors) ? data.connectors : []
      const connected = rows.filter(row => row.status?.state === 'connected').length
      const broken = rows.filter(row => row.status?.state === 'failed').length
      const update = (patch) => setForm(current => ({ ...current, ...patch }))
      const submit = () => {
        const body = { op: 'add', name: form.name.trim(), transport: form.transport }
        const timeout = Number(form.timeout)
        if (Number.isFinite(timeout) && timeout > 0) body.toolCallTimeoutMs = timeout
        if (form.transport === 'streamable-http') {
          body.url = form.url.trim()
          if (form.headers.trim() !== '') body.headers = form.headers
        } else {
          body.command = form.command.trim()
          if (form.args.trim() !== '') body.args = form.args
        }
        mutate(body, `已添加 ${body.name}，状态会实时刷新。`)
        setForm(current => ({ ...current, name: '', url: '', command: '', args: '', headers: '' }))
      }

      return h('div', { className: 'dsh-con-page' }, style,
        h('div', { className: 'dsh-con-head' },
          h('div', { className: 'dsh-con-title-row' },
            h('div', { className: 'dsh-con-title' }, 'MCP 连接'),
            h('span', { className: 'dsh-con-pill', 'data-tone': data.canManage ? 'warn' : undefined },
              data.canManage ? '可管理' : '只读'),
          ),
          h('div', { className: 'dsh-con-sub' },
            'MCP 服务器连接器。配置档案里的连接器来自 profile，本页只读；在本页添加的连接器保存在本地 JSON 并随 Harness 启动自动注册。请求头只显示名称，值不会离开本进程。'),
        ),
        h('div', { className: 'dsh-con-stats' },
          h('div', { className: 'dsh-con-stat' }, h('div', { className: 'dsh-con-stat-v' }, String(rows.length)), h('div', { className: 'dsh-con-stat-l' }, '连接器')),
          h('div', { className: 'dsh-con-stat' }, h('div', { className: 'dsh-con-stat-v' }, String(connected)), h('div', { className: 'dsh-con-stat-l' }, '已连接')),
          h('div', { className: 'dsh-con-stat' }, h('div', { className: 'dsh-con-stat-v' }, String(broken)), h('div', { className: 'dsh-con-stat-l' }, '异常')),
        ),
        h('div', { className: 'dsh-con-card' },
          h('div', { className: 'dsh-con-card-head' }, '当前连接器'),
          rows.length === 0
            ? h('div', { className: 'dsh-con-empty' }, '还没有连接器。下面可以添加一个远端 MCP 服务器。')
            : rows.map(row => h('div', { key: row.name, className: 'dsh-con-item' },
                h('div', null,
                  h('div', { className: 'dsh-con-name' },
                    row.name,
                    h('span', { className: 'dsh-con-badge' }, KIND_LABEL[row.kind] ?? row.kind),
                    h('span', { className: 'dsh-con-badge' }, row.transport),
                  ),
                  row.target === '' ? null : h('div', { className: 'dsh-con-target' }, row.target),
                  h('div', { className: 'dsh-con-meta' },
                    h('span', { className: 'dsh-con-status', 'data-state': row.status?.state }, row.status?.text ?? ''),
                    ...(row.headers ?? []).map(name => h('span', { key: name, className: 'dsh-con-badge' }, `header: ${name}`)),
                  ),
                ),
                h('div', { className: 'dsh-con-actions' },
                  row.removable
                    ? h('button', {
                        className: 'dsh-con-btn',
                        disabled: busy,
                        onClick: () => mutate({ op: 'set-enabled', name: row.name, enabled: row.enabled === false }, row.enabled === false ? '已连接。' : '已断开（定义保留）。'),
                      }, row.enabled === false ? '连接' : '断开')
                    : null,
                  h('button', {
                    className: 'dsh-con-btn',
                    disabled: busy || !data.canManage,
                    onClick: () => mutate({ op: 'probe', name: row.name }, payload => {
                      const probe = payload?.probe
                      if (probe === undefined) return '探测完成。'
                      if (probe.ok === true) return `探测成功：${probe.toolNames.length} 个工具 · ${probe.durationMs} ms`
                      return `探测失败（${probe.stage}）：${probe.message}`
                    }),
                  }, '探测'),
                  h('button', {
                    className: 'dsh-con-btn',
                    disabled: busy || !data.canManage,
                    onClick: () => mutate({ op: 'restart', name: row.name }, '已重启。'),
                  }, '重启'),
                  row.removable
                    ? h('button', {
                        className: 'dsh-con-btn',
                        'data-tone': 'danger',
                        disabled: busy,
                        onClick: () => {
                          if (!window.confirm(`移除连接器 ${row.name}？`)) return
                          mutate({ op: 'remove', name: row.name }, '已移除。')
                        },
                      }, '移除')
                    : null,
                ),
              )),
        ),
        h('div', { className: 'dsh-con-card' },
          h('div', { className: 'dsh-con-card-head' }, data.canManage ? '添加连接器' : '添加连接器（当前装配不支持）'),
          h('div', { className: 'dsh-con-form' },
            h('label', { className: 'dsh-con-field' },
              h('span', { className: 'dsh-con-label' }, '名称（工具命名空间）'),
              h('input', {
                className: 'dsh-con-input', value: form.name, placeholder: '如 github',
                onChange: event => update({ name: event.target.value }),
              })),
            h('label', { className: 'dsh-con-field' },
              h('span', { className: 'dsh-con-label' }, '传输方式'),
              h('select', {
                className: 'dsh-con-select', value: form.transport,
                onChange: event => update({ transport: event.target.value }),
              },
                h('option', { value: 'streamable-http' }, 'streamable-http（远端）'),
                h('option', { value: 'stdio' }, 'stdio（本地进程）'),
              )),
            h('label', { className: 'dsh-con-field' },
              h('span', { className: 'dsh-con-label' }, '超时（毫秒，可选）'),
              h('input', {
                className: 'dsh-con-input', value: form.timeout, placeholder: '60000',
                onChange: event => update({ timeout: event.target.value }),
              })),
            form.transport === 'streamable-http'
              ? h('label', { className: 'dsh-con-field', 'data-wide': 'true' },
                  h('span', { className: 'dsh-con-label' }, '服务地址 URL'),
                  h('input', {
                    className: 'dsh-con-input', value: form.url, placeholder: 'https://example.com/mcp',
                    onChange: event => update({ url: event.target.value }),
                  }))
              : [
                  h('label', { key: 'cmd', className: 'dsh-con-field' },
                    h('span', { className: 'dsh-con-label' }, '命令'),
                    h('input', {
                      className: 'dsh-con-input', value: form.command, placeholder: 'npx',
                      onChange: event => update({ command: event.target.value }),
                    })),
                  h('label', { key: 'args', className: 'dsh-con-field' },
                    h('span', { className: 'dsh-con-label' }, '参数（空格分隔）'),
                    h('input', {
                      className: 'dsh-con-input', value: form.args, placeholder: '-y @modelcontextprotocol/server-github',
                      onChange: event => update({ args: event.target.value }),
                    })),
                ],
            form.transport === 'streamable-http'
              ? h('label', { className: 'dsh-con-field', 'data-wide': 'true' },
                  h('span', { className: 'dsh-con-label' }, '请求头（每行 “名称: 值”，值只保存在本机）'),
                  h('textarea', {
                    className: 'dsh-con-textarea', value: form.headers, placeholder: 'Authorization: Bearer xxx',
                    onChange: event => update({ headers: event.target.value }),
                  }))
              : null,
            h('div', { className: 'dsh-con-field', 'data-wide': 'true' },
              h('button', {
                className: 'dsh-con-btn',
                disabled: busy || !data.canManage,
                onClick: submit,
              }, '添加并连接')),
          ),
        ),
        note === '' ? null : h('div', { className: 'dsh-con-note', 'aria-live': 'polite' }, note),
        h('div', { className: 'dsh-con-footer' },
          h('span', null, data.file ?? ''),
          h('button', { className: 'dsh-con-btn', disabled: busy, onClick: reload }, '刷新'),
        ),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'connectors',
          order: 27,
          label: () => '连接器',
        }, Connectors))
      },
    }
  },
})


