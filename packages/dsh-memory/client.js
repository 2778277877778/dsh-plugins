window.__ModuleLoader__.load({
  id: '@local/dsh-memory',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState } = React

    const API = '/dsh-memory'

    /**
     * Same visual language as the other Settings pages (Astryx-derived: calm
     * surfaces, 10/12px radii, supporting text at 12px), with colors on the
     * host's --dsw-* tokens so light/dark follow DSH.
     */
    const CSS = `
.dsh-mem-page { display: flex; flex-direction: column; gap: 18px; padding: 4px 2px 28px; color: var(--dsw-alias-label-primary); font-size: 13px; }
.dsh-mem-head { display: flex; flex-direction: column; gap: 6px; }
.dsh-mem-title-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.dsh-mem-title { font-size: 19px; font-weight: 600; letter-spacing: -0.01em; }
.dsh-mem-pill { font-size: 11px; padding: 2px 9px; border-radius: 9999px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); border: 1px solid var(--dsw-alias-border-l1); }
.dsh-mem-sub { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.67; max-width: 70ch; }
.dsh-mem-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; }
.dsh-mem-stat { display: flex; flex-direction: column; gap: 4px; padding: 14px 16px; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); }
.dsh-mem-stat-value { font-size: 20px; font-weight: 600; line-height: 1.2; font-variant-numeric: tabular-nums; }
.dsh-mem-stat-label { font-size: 11px; letter-spacing: 0.04em; color: var(--dsw-alias-label-secondary); }
.dsh-mem-card { display: flex; flex-direction: column; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); overflow: hidden; }
.dsh-mem-card-head { padding: 12px 16px 10px; font-size: 11px; font-weight: 600; letter-spacing: 0.06em; color: var(--dsw-alias-label-secondary); }
.dsh-mem-card-body { display: flex; flex-direction: column; gap: 10px; padding: 0 16px 14px; }
.dsh-mem-toggle { display: flex; align-items: flex-start; gap: 10px; padding-top: 4px; }
.dsh-mem-toggle input { margin-top: 2px; accent-color: var(--dsw-alias-brand-primary); }
.dsh-mem-hint { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.67; }
.dsh-mem-form { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.dsh-mem-input { flex: 1 1 240px; min-width: 160px; height: 32px; padding: 0 10px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-size: 13px; }
.dsh-mem-field { display: contents; }
.dsh-mem-sr { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
.dsh-mem-input:focus-visible, .dsh-mem-select:focus-visible, .dsh-mem-button:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 1px; }
.dsh-mem-select { height: 32px; padding: 0 8px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-size: 13px; }
.dsh-mem-button { height: 32px; padding: 0 14px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-size: 13px; cursor: pointer; transition: background 125ms ease; }
.dsh-mem-button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-mem-button:disabled { opacity: 0.5; cursor: default; }
.dsh-mem-button[data-tone="danger"] { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, transparent); }
.dsh-mem-list { display: flex; flex-direction: column; }
.dsh-mem-item { display: grid; grid-template-columns: 1fr auto; gap: 14px; align-items: start; padding: 11px 16px; border-top: 1px solid var(--dsw-alias-border-l1); transition: background 125ms ease; }
.dsh-mem-item:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-mem-text { font-size: 12.5px; line-height: 1.6; word-break: break-word; }
.dsh-mem-meta { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; margin-top: 5px; }
.dsh-mem-badge { font-size: 10.5px; padding: 1px 7px; border-radius: 9999px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); border: 1px solid var(--dsw-alias-border-l1); }
.dsh-mem-badge[data-tone="auto"] { color: var(--dsw-alias-state-warn-primary); }
.dsh-mem-empty { padding: 18px 16px; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dsh-mem-footer { display: flex; align-items: center; gap: 10px; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); font-size: 11px; }
.dsh-mem-note { font-size: 12px; color: var(--dsw-alias-state-success-primary); }
.dsh-mem-error { color: var(--dsw-alias-state-error-primary); font-size: 12.5px; }
`

    /** One request against the Host routes this plugin registers. */
    async function call(path, body) {
      const response = await fetch(`${API}${path}`, body === undefined
        ? { credentials: 'same-origin' }
        : {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    /** Settings → 记忆: stats, add form, auto-extract switch, entry list. */
    function MemorySection() {
      const [state, setState] = useState({ status: 'loading' })
      const [draft, setDraft] = useState('')
      const [scope, setScope] = useState('project')
      const [busy, setBusy] = useState(false)
      const [note, setNote] = useState('')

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
          const data = await call('/mutate', body)
          setState({ status: 'ready', data })
          if (done !== undefined) setNote(done)
        } catch (error) {
          setNote(`操作失败：${String(error?.message ?? error)}`)
        } finally {
          setBusy(false)
        }
      }

      const style = h('style', { key: 'style' }, CSS)

      if (state.status === 'loading') {
        return h('div', { className: 'dsh-mem-page' }, style, h('div', { className: 'dsh-mem-sub' }, '正在加载记忆…'))
      }
      if (state.status === 'error') {
        return h('div', { className: 'dsh-mem-page' }, style,
          h('div', { className: 'dsh-mem-error', 'aria-live': 'polite' }, `记忆数据读取失败：${state.message}`),
          h('button', { className: 'dsh-mem-button', onClick: reload }, '重试'))
      }

      const data = state.data
      const entries = Array.isArray(data.entries) ? data.entries : []
      const projectCount = entries.filter(entry => entry.scope === 'project').length
      const autoCount = entries.filter(entry => entry.source === 'auto').length
      const submit = () => {
        const text = draft.trim()
        if (text === '' || busy) return
        setDraft('')
        mutate({ op: 'save', text, scope }, `已保存：${text.slice(0, 24)}${text.length > 24 ? '…' : ''}`)
      }

      return h('div', { className: 'dsh-mem-page' }, style,
        h('div', { className: 'dsh-mem-head' },
          h('div', { className: 'dsh-mem-title-row' },
            h('div', { className: 'dsh-mem-title' }, '记忆'),
            h('span', { className: 'dsh-mem-pill' }, data.autoExtract === true ? '自动提炼已开' : '自动提炼关'),
          ),
          h('div', { className: 'dsh-mem-sub' },
            '跨会话长期记忆。项目条目只在保存时的工作目录生效，全局条目在所有会话生效；相关条目会注入每个会话的提示词。'),
        ),
        h('div', { className: 'dsh-mem-stats' },
          h('div', { className: 'dsh-mem-stat' },
            h('div', { className: 'dsh-mem-stat-value' }, String(entries.length)),
            h('div', { className: 'dsh-mem-stat-label' }, '全部条目')),
          h('div', { className: 'dsh-mem-stat' },
            h('div', { className: 'dsh-mem-stat-value' }, String(projectCount)),
            h('div', { className: 'dsh-mem-stat-label' }, '本项目')),
          h('div', { className: 'dsh-mem-stat' },
            h('div', { className: 'dsh-mem-stat-value' }, String(autoCount)),
            h('div', { className: 'dsh-mem-stat-label' }, '自动提炼')),
        ),
        h('div', { className: 'dsh-mem-card' },
          h('div', { className: 'dsh-mem-card-head' }, '设置'),
          h('div', { className: 'dsh-mem-card-body' },
            h('label', { className: 'dsh-mem-toggle' },
              h('input', {
                type: 'checkbox',
                checked: data.autoExtract === true,
                disabled: busy,
                onChange: event => mutate({ op: 'auto', enabled: event.target.checked },
                  event.target.checked ? '自动提炼已开启。' : '自动提炼已关闭。'),
              }),
              h('span', { className: 'dsh-mem-hint' },
                '自动提炼：每轮对话结束后多一次模型调用，归纳最多 3 条值得记住的事实并标记为「自动」。会产生额外 token 成本。'),
            ),
            h('div', { className: 'dsh-mem-hint' }, `存储：${data.file}`),
          ),
        ),
        h('div', { className: 'dsh-mem-card' },
          h('div', { className: 'dsh-mem-card-head' }, '新增记忆'),
          h('div', { className: 'dsh-mem-card-body' },
            h('div', { className: 'dsh-mem-form' },
              h('label', { className: 'dsh-mem-field' },
                h('span', { className: 'dsh-mem-sr' }, '记忆内容'),
                h('input', {
                  className: 'dsh-mem-input',
                  placeholder: '要记住的一条事实，例如：我用 PowerShell，不要用 cmd',
                  value: draft,
                  disabled: busy,
                  onChange: event => setDraft(event.target.value),
                  onKeyDown: event => { if (event.key === 'Enter') submit() },
                }),
              ),
              h('label', { className: 'dsh-mem-field' },
                h('span', { className: 'dsh-mem-sr' }, '记忆作用域'),
                h('select', {
                  className: 'dsh-mem-select',
                  value: scope,
                  disabled: busy,
                  onChange: event => setScope(event.target.value),
                },
                  h('option', { value: 'project' }, '本项目'),
                  h('option', { value: 'global' }, '全局'),
                ),
              ),
              h('button', { className: 'dsh-mem-button', onClick: submit, disabled: busy }, '保存'),
            ),
          ),
        ),
        h('div', { className: 'dsh-mem-card' },
          h('div', { className: 'dsh-mem-card-head' }, '已保存'),
          entries.length === 0
            ? h('div', { className: 'dsh-mem-empty' }, '还没有记忆。')
            : h('div', { className: 'dsh-mem-list' },
                ...entries.map(entry => h('div', { key: entry.id, className: 'dsh-mem-item' },
                  h('div', null,
                    h('div', { className: 'dsh-mem-text' }, entry.text),
                    h('div', { className: 'dsh-mem-meta' },
                      h('span', { className: 'dsh-mem-badge' }, entry.scope === 'global' ? '全局' : '本项目'),
                      h('span', { className: 'dsh-mem-badge', 'data-tone': entry.source === 'auto' ? 'auto' : undefined },
                        entry.source === 'auto' ? '自动' : '手动'),
                      ...(entry.tags ?? []).map(tag => h('span', { key: tag, className: 'dsh-mem-badge' }, tag)),
                    ),
                  ),
                  h('button', {
                    className: 'dsh-mem-button',
                    'data-tone': 'danger',
                    disabled: busy,
                    onClick: () => mutate({ op: 'forget', id: entry.id }, '已删除。'),
                  }, '删除'),
                )),
              ),
        ),
        note === '' ? null : h('div', { className: 'dsh-mem-note', 'aria-live': 'polite' }, note),
        h('div', { className: 'dsh-mem-footer' },
          h('span', null, `${entries.length} 条`),
          h('button', { className: 'dsh-mem-button', disabled: busy, onClick: reload }, '刷新'),
        ),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'memory',
          order: 25,
          label: () => '记忆',
        }, MemorySection))
      },
    }
  },
})
