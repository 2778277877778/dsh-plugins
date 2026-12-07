window.__ModuleLoader__.load({
  id: '@local/dsh-settings-pages',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState } = React

    const API = '/dsh-sys'

    /**
     * Visual language borrowed from Astryx (Meta's design system): calm surfaces,
     * 10/12px radii, generous spacing, supporting text at 12px, one accent per
     * view. Colors stay on the host's --dsw-* tokens so light/dark follow DSH.
     */
    const CSS = `
.dsh-sys-page { display: flex; flex-direction: column; gap: 20px; padding: 4px 2px 28px; color: var(--dsw-alias-label-primary); font-size: 13px; }
.dsh-sys-head { display: flex; flex-direction: column; gap: 6px; }
.dsh-sys-title-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.dsh-sys-title { font-size: 19px; font-weight: 600; letter-spacing: -0.01em; }
.dsh-sys-pill { font-size: 11px; padding: 2px 9px; border-radius: 9999px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); border: 1px solid var(--dsw-alias-border-l1); }
.dsh-sys-pill[data-tone="warn"] { color: var(--dsw-alias-state-warn-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 35%, transparent); }
.dsh-sys-sub { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.67; max-width: 68ch; }
.dsh-sys-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
.dsh-sys-stat { display: flex; flex-direction: column; gap: 4px; padding: 14px 16px; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); }
.dsh-sys-stat-value { font-size: 20px; font-weight: 600; line-height: 1.2; font-variant-numeric: tabular-nums; }
.dsh-sys-stat-label { font-size: 11px; letter-spacing: 0.04em; color: var(--dsw-alias-label-secondary); }
.dsh-sys-card { display: flex; flex-direction: column; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); overflow: hidden; }
.dsh-sys-card-head { padding: 12px 16px 8px; font-size: 11px; font-weight: 600; letter-spacing: 0.06em; color: var(--dsw-alias-label-secondary); }
.dsh-sys-row { display: grid; grid-template-columns: minmax(84px, 168px) 1fr; gap: 16px; align-items: baseline; padding: 9px 16px; border-top: 1px solid var(--dsw-alias-border-l1); transition: background 125ms ease; }
.dsh-sys-row:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-sys-label { font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dsh-sys-value { font-size: 12.5px; line-height: 1.6; text-align: right; word-break: break-word; font-variant-numeric: tabular-nums; }
.dsh-sys-value[data-mono="true"] { font-family: ui-monospace, "SF Mono", Consolas, "Liberation Mono", monospace; font-size: 12px; }
.dsh-sys-value[data-long="true"] { text-align: left; max-height: 104px; overflow: auto; }
.dsh-sys-value[data-tone="warn"] { color: var(--dsw-alias-state-warn-primary); }
.dsh-sys-value[data-tone="danger"] { color: var(--dsw-alias-state-error-primary); }
.dsh-sys-value[data-tone="ok"] { color: var(--dsw-alias-state-success-primary); }
.dsh-sys-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.dsh-sys-button:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 1px; }
.dsh-sys-button { height: 32px; padding: 0 14px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-size: 13px; cursor: pointer; transition: background 125ms ease, border-color 125ms ease; }
.dsh-sys-button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-sys-button:disabled { opacity: 0.5; cursor: default; }
.dsh-sys-button[data-tone="danger"] { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, transparent); }
.dsh-sys-footer { display: flex; align-items: center; gap: 10px; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); font-size: 11px; }
.dsh-sys-note { font-size: 12px; color: var(--dsw-alias-state-success-primary); }
.dsh-sys-error { display: flex; flex-direction: column; gap: 10px; align-items: flex-start; font-size: 12.5px; color: var(--dsw-alias-state-error-primary); padding: 12px 0; }
.dsh-sys-skeleton { height: 14px; border-radius: 6px; background: var(--dsw-alias-bg-layer-2); animation: dsh-sys-pulse 1.4s ease-in-out infinite; }
@keyframes dsh-sys-pulse { 0%, 100% { opacity: 0.55 } 50% { opacity: 1 } }
`

    /** Fetch one page descriptor. */
    async function loadPage(id) {
      const response = await fetch(`${API}/${id}`, { credentials: 'same-origin' })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    /** Run one page action. */
    async function runAction(action) {
      const response = await fetch(`${API}/action`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    /** Values that look like a filesystem path read better in monospace. */
    function isPathish(value) {
      return /^([A-Za-z]:\\|\/|\\\\|~\\)/.test(value)
    }

    /** One label/value row. */
    function Row({ item }) {
      const value = item.value ?? ''
      return h('div', { className: 'dsh-sys-row' },
        h('div', { className: 'dsh-sys-label' }, item.label),
        h('div', {
          className: 'dsh-sys-value',
          'data-tone': item.tone,
          'data-mono': isPathish(value) ? 'true' : undefined,
          'data-long': value.length > 140 ? 'true' : undefined,
        }, value),
      )
    }

    /** One generic Settings page. */
    function makePage(id) {
      return function SettingsPage() {
        const [state, setState] = useState({ status: 'loading' })
        const [note, setNote] = useState('')
        const [busy, setBusy] = useState(false)
        const [stamp, setStamp] = useState('')

        const reload = () => {
          loadPage(id)
            .then(data => {
              setState({ status: 'ready', data })
              setStamp(new Date().toLocaleTimeString())
            })
            .catch(error => setState({ status: 'error', message: String(error?.message ?? error) }))
        }
        useEffect(() => { reload() }, [])

        const style = h('style', { key: 'style' }, CSS)

        if (state.status === 'loading') {
          return h('div', { className: 'dsh-sys-page' }, style,
            h('div', { className: 'dsh-sys-title' }, '读取中…'),
            h('div', { className: 'dsh-sys-skeleton', style: { width: '40%' } }),
            h('div', { className: 'dsh-sys-skeleton', style: { width: '72%' } }),
            h('div', { className: 'dsh-sys-skeleton', style: { width: '58%' } }))
        }
        if (state.status === 'error') {
          return h('div', { className: 'dsh-sys-page' }, style,
            h('div', { className: 'dsh-sys-error', 'aria-live': 'polite' },
              `读取失败：${state.message}`,
              h('button', { className: 'dsh-sys-button', onClick: reload }, '重试')))
        }

        const data = state.data
        const actions = Array.isArray(data.actions) ? data.actions : []
        const run = async entry => {
          if (typeof entry.confirm === 'string' && !window.confirm(entry.confirm)) return
          setBusy(true)
          setNote('')
          try {
            const result = await runAction(entry.id)
            setNote(result?.ok === true ? `已执行，释放 ${(result.freed / 1048576).toFixed(1)} MB。` : '已执行。')
            reload()
          } catch (error) {
            setNote(`执行失败：${String(error?.message ?? error)}`)
          } finally {
            setBusy(false)
          }
        }

        return h('div', { className: 'dsh-sys-page' }, style,
          h('div', { className: 'dsh-sys-head' },
            h('div', { className: 'dsh-sys-title-row' },
              h('div', { className: 'dsh-sys-title' }, data.title ?? id),
              h('span', { className: 'dsh-sys-pill', 'data-tone': actions.length > 0 ? 'warn' : undefined },
                actions.length > 0 ? '可操作' : '只读'),
            ),
            data.subtitle ? h('div', { className: 'dsh-sys-sub' }, data.subtitle) : null,
          ),
          (data.stats ?? []).length === 0 ? null : h('div', { className: 'dsh-sys-stats' },
            ...data.stats.map((item, index) => h('div', { key: index, className: 'dsh-sys-stat' },
              h('div', { className: 'dsh-sys-stat-value' }, item.value),
              h('div', { className: 'dsh-sys-stat-label' }, item.label),
            ))),
          ...(data.sections ?? []).map((group, index) => h('div', { key: index, className: 'dsh-sys-card' },
            group.title ? h('div', { className: 'dsh-sys-card-head' }, group.title) : null,
            ...(group.rows ?? []).map((item, rowIndex) => h(Row, { key: rowIndex, item })),
          )),
          actions.length === 0 ? null : h('div', { className: 'dsh-sys-actions' },
            ...actions.map(entry => h('button', {
              key: entry.id,
              className: 'dsh-sys-button',
              'data-tone': 'danger',
              disabled: busy,
              onClick: () => run(entry),
            }, entry.label ?? entry.id))),
          note === '' ? null : h('div', { className: 'dsh-sys-note', 'aria-live': 'polite' }, note),
          h('div', { className: 'dsh-sys-footer' },
            h('span', null, stamp === '' ? '' : `更新于 ${stamp}`),
            h('button', { className: 'dsh-sys-button', disabled: busy, onClick: reload }, '刷新'),
          ),
        )
      }
    }

    const SECTIONS = [
      { id: 'device', label: '设备', order: 30 },
      { id: 'env-vault', label: '环境与密码库', order: 31 },
      { id: 'network', label: '网络代理', order: 32 },
      { id: 'system-tools', label: '系统工具', order: 33 },
      { id: 'storage', label: '数据与回收站', order: 34 },
    ]

    return {
      inject: ['slots'],
      apply(ctx) {
        for (const entry of SECTIONS) {
          ctx.slots.inject('settings.section', () => ctx.slots.register({
            name: 'settings.section',
            id: entry.id,
            order: entry.order,
            label: () => entry.label,
          }, makePage(entry.id)))
        }
      },
    }
  },
})
