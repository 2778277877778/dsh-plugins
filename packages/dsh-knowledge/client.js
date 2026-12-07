window.__ModuleLoader__.load({
  id: '@local/dsh-knowledge',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState } = React

    const API = '/dsh-knowledge'

    const CSS = `
.dsh-kb-page { display: flex; flex-direction: column; gap: 16px; padding: 4px 2px 28px; color: var(--dsw-alias-label-primary); font-size: 13px; }
.dsh-kb-head { display: flex; flex-direction: column; gap: 6px; }
.dsh-kb-title-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.dsh-kb-title { font-size: 19px; font-weight: 600; letter-spacing: -0.01em; }
.dsh-kb-pill { font-size: 11px; padding: 2px 9px; border-radius: 9999px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); border: 1px solid var(--dsw-alias-border-l1); }
.dsh-kb-sub { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.67; max-width: 72ch; }
.dsh-kb-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; }
.dsh-kb-stat { display: flex; flex-direction: column; gap: 4px; padding: 14px 16px; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); }
.dsh-kb-stat-v { font-size: 20px; font-weight: 600; line-height: 1.2; font-variant-numeric: tabular-nums; }
.dsh-kb-stat-l { font-size: 11px; letter-spacing: 0.04em; color: var(--dsw-alias-label-secondary); }
.dsh-kb-card { display: flex; flex-direction: column; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); overflow: hidden; }
.dsh-kb-card-head { display: flex; align-items: center; gap: 10px; padding: 12px 16px 10px; font-size: 11px; font-weight: 600; letter-spacing: 0.06em; color: var(--dsw-alias-label-secondary); }
.dsh-kb-card-head .dsh-kb-actions { margin-left: auto; }
.dsh-kb-item { display: grid; grid-template-columns: 1fr auto; gap: 12px; padding: 12px 16px; border-top: 1px solid var(--dsw-alias-border-l1); align-items: start; }
.dsh-kb-item:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-kb-item-title { font-size: 13px; font-weight: 600; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.dsh-kb-badge { font-size: 10.5px; font-weight: 400; padding: 1px 7px; border-radius: 9999px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); border: 1px solid var(--dsw-alias-border-l1); }
.dsh-kb-body { margin-top: 5px; font-size: 12px; line-height: 1.65; color: var(--dsw-alias-label-secondary); white-space: pre-wrap; }
.dsh-kb-btn { height: 28px; padding: 0 11px; border-radius: 9px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-size: 12px; cursor: pointer; }
.dsh-kb-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-kb-btn:disabled { opacity: 0.5; cursor: default; }
.dsh-kb-btn[data-tone="primary"] { border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 45%, transparent); color: var(--dsw-alias-brand-primary); }
.dsh-kb-btn[data-tone="danger"] { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, transparent); }
.dsh-kb-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; padding: 0 16px 16px; }
.dsh-kb-field { display: flex; flex-direction: column; gap: 5px; }
.dsh-kb-field[data-wide="true"] { grid-column: 1 / -1; }
.dsh-kb-label { font-size: 11px; color: var(--dsw-alias-label-secondary); }
.dsh-kb-input, .dsh-kb-textarea { padding: 0 10px; height: 32px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-size: 12.5px; font-family: inherit; }
.dsh-kb-textarea { height: 84px; padding: 8px 10px; resize: vertical; }
.dsh-kb-empty { padding: 18px 16px; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dsh-kb-note { font-size: 12px; color: var(--dsw-alias-state-success-primary); }
.dsh-kb-error { font-size: 12px; color: var(--dsw-alias-state-error-primary); }
.dsh-kb-footer { display: flex; align-items: center; gap: 10px; font-size: 11px; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }
.dsh-kb-btn:focus-visible, .dsh-kb-input:focus-visible, .dsh-kb-textarea:focus-visible, .dsh-kb-search:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 1px; }
.dsh-kb-search { height: 28px; padding: 0 10px; border-radius: 9px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-size: 12px; min-width: 180px; }
`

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

    /** Settings → 知识库. */
    function Knowledge() {
      const [state, setState] = useState({ status: 'loading' })
      const [note, setNote] = useState('')
      const [busy, setBusy] = useState(false)
      const [query, setQuery] = useState('')
      const [form, setForm] = useState({ title: '', body: '', tags: '' })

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
          if (done !== undefined) setNote(typeof done === 'function' ? done(payload) : done)
          reload()
        } catch (error) {
          setNote(`操作失败：${String(error?.message ?? error)}`)
        } finally {
          setBusy(false)
        }
      }

      const style = h('style', { key: 'style' }, CSS)
      if (state.status === 'loading') return h('div', { className: 'dsh-kb-page' }, style, h('div', { className: 'dsh-kb-sub' }, '正在读取知识库…'))
      if (state.status === 'error') {
        return h('div', { className: 'dsh-kb-page' }, style,
          h('div', { className: 'dsh-kb-error' }, `知识库读取失败：${state.message}`),
          h('button', { className: 'dsh-kb-btn', onClick: reload }, '重试'))
      }

      const articles = Array.isArray(state.data.articles) ? state.data.articles : []
      const needle = query.trim().toLowerCase()
      const shown = needle === ''
        ? articles
        : articles.filter(article => `${article.title} ${article.body} ${(article.tags ?? []).join(' ')}`.toLowerCase().includes(needle))
      const fromMemory = articles.filter(article => (article.sources ?? []).length > 0).length
      const submit = () => {
        const title = form.title.trim()
        const body = form.body.trim()
        if (title === '' || body === '') return
        mutate({
          op: 'write',
          title,
          body,
          tags: form.tags.split(/[,，\s]+/).map(tag => tag.trim()).filter(Boolean),
        }, `已保存「${title}」。`)
        setForm({ title: '', body: '', tags: '' })
      }

      return h('div', { className: 'dsh-kb-page' }, style,
        h('div', { className: 'dsh-kb-head' },
          h('div', { className: 'dsh-kb-title-row' },
            h('div', { className: 'dsh-kb-title' }, '知识库'),
            h('span', { className: 'dsh-kb-pill' }, '从记忆中学习'),
          ),
          h('div', { className: 'dsh-kb-sub' },
            '把长期记忆按标签汇总成可检索的知识条目：同一标签的条目会被幂等重写，不会重复堆积。模型在提示词里看到紧凑索引，需要细节时调用 kb_search。'),
        ),
        h('div', { className: 'dsh-kb-stats' },
          h('div', { className: 'dsh-kb-stat' }, h('div', { className: 'dsh-kb-stat-v' }, String(articles.length)), h('div', { className: 'dsh-kb-stat-l' }, '条目')),
          h('div', { className: 'dsh-kb-stat' }, h('div', { className: 'dsh-kb-stat-v' }, String(fromMemory)), h('div', { className: 'dsh-kb-stat-l' }, '来自记忆')),
          h('div', { className: 'dsh-kb-stat' }, h('div', { className: 'dsh-kb-stat-v' }, String(articles.length - fromMemory)), h('div', { className: 'dsh-kb-stat-l' }, '手动写入')),
        ),
        h('div', { className: 'dsh-kb-card' },
          h('div', { className: 'dsh-kb-card-head' },
            '条目',
            h('input', {
              className: 'dsh-kb-search', value: query, placeholder: '筛选…', 'aria-label': '筛选条目',
              onChange: event => setQuery(event.target.value),
            }),
            h('div', { className: 'dsh-kb-actions' },
              h('button', {
                className: 'dsh-kb-btn',
                'data-tone': 'primary',
                disabled: busy,
                onClick: () => mutate({ op: 'learn' }, payload => {
                  const result = payload?.result ?? {}
                  return `已从记忆学习：新增 ${result.created ?? 0}、更新 ${result.updated ?? 0}、分组 ${result.groups ?? 0}。`
                }),
              }, '从记忆学习'),
            ),
          ),
          shown.length === 0
            ? h('div', { className: 'dsh-kb-empty' }, articles.length === 0 ? '知识库还是空的。先积累一些记忆，然后点「从记忆学习」。' : '没有匹配的条目。')
            : shown.map(article => h('div', { key: article.id, className: 'dsh-kb-item' },
                h('div', null,
                  h('div', { className: 'dsh-kb-item-title' },
                    article.title,
                    h('span', { className: 'dsh-kb-badge' }, article.scope === 'global' ? '全局' : '项目'),
                    ...(article.tags ?? []).map(tag => h('span', { key: tag, className: 'dsh-kb-badge' }, tag)),
                    (article.sources ?? []).length > 0 ? h('span', { className: 'dsh-kb-badge' }, `${article.sources.length} 条记忆`) : null,
                  ),
                  h('div', { className: 'dsh-kb-body' }, article.body),
                ),
                h('div', { className: 'dsh-kb-actions' },
                  h('button', {
                    className: 'dsh-kb-btn',
                    'data-tone': 'danger',
                    disabled: busy,
                    onClick: () => {
                      if (!window.confirm(`删除条目「${article.title}」？`)) return
                      mutate({ op: 'forget', id: article.id }, '已删除。')
                    },
                  }, '删除'),
                ),
              )),
        ),
        h('div', { className: 'dsh-kb-card' },
          h('div', { className: 'dsh-kb-card-head' }, '手动写入'),
          h('div', { className: 'dsh-kb-form' },
            h('label', { className: 'dsh-kb-field' },
              h('span', { className: 'dsh-kb-label' }, '标题'),
              h('input', { className: 'dsh-kb-input', value: form.title, onChange: event => setForm({ ...form, title: event.target.value }) })),
            h('label', { className: 'dsh-kb-field' },
              h('span', { className: 'dsh-kb-label' }, '标签（逗号分隔）'),
              h('input', { className: 'dsh-kb-input', value: form.tags, onChange: event => setForm({ ...form, tags: event.target.value }) })),
            h('label', { className: 'dsh-kb-field', 'data-wide': 'true' },
              h('span', { className: 'dsh-kb-label' }, '正文'),
              h('textarea', { className: 'dsh-kb-textarea', value: form.body, onChange: event => setForm({ ...form, body: event.target.value }) })),
            h('div', { className: 'dsh-kb-field', 'data-wide': 'true' },
              h('button', { className: 'dsh-kb-btn', disabled: busy, onClick: submit }, '保存条目')),
          ),
        ),
        note === '' ? null : h('div', { className: 'dsh-kb-note', 'aria-live': 'polite' }, note),
        h('div', { className: 'dsh-kb-footer' },
          h('span', null, state.data.file ?? ''),
          h('button', { className: 'dsh-kb-btn', disabled: busy, onClick: reload }, '刷新'),
        ),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'knowledge',
          order: 28,
          label: () => '知识库',
        }, Knowledge))
      },
    }
  },
})
