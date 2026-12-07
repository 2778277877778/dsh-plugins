window.__ModuleLoader__.load({
  id: '@local/dsh-retry-settings',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState } = React

    const CSS = `
.dsh-retry-row { display: flex; flex-direction: column; gap: 8px; padding: 12px 16px; border-top: 1px solid var(--dsw-alias-border-l1); }
.dsh-retry-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.dsh-retry-title { font-size: 13px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.dsh-retry-sub { font-size: 11.5px; color: var(--dsw-alias-label-secondary); line-height: 1.6; }
.dsh-retry-form { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.dsh-retry-field { display: flex; align-items: center; gap: 6px; font-size: 11.5px; color: var(--dsw-alias-label-secondary); }
.dsh-retry-input { width: 92px; height: 28px; padding: 0 8px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-size: 12px; font-variant-numeric: tabular-nums; }
.dsh-retry-input:focus-visible, .dsh-retry-btn:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 1px; }
.dsh-retry-btn { height: 28px; padding: 0 12px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-size: 12px; cursor: pointer; }
.dsh-retry-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-retry-btn:disabled { opacity: 0.5; cursor: default; }
.dsh-retry-note { font-size: 11.5px; color: var(--dsw-alias-state-success-primary); }
.dsh-retry-error { font-size: 11.5px; color: var(--dsw-alias-state-error-primary); }
.dsh-retry-mono { font-family: ui-monospace, Consolas, monospace; font-size: 11px; }
.dsh-retry-page { display: flex; flex-direction: column; gap: 16px; padding: 4px 2px 28px; }
.dsh-retry-page-head { display: flex; flex-direction: column; gap: 6px; }
.dsh-retry-page-title { font-size: 19px; font-weight: 600; letter-spacing: -0.01em; color: var(--dsw-alias-label-primary); }
.dsh-retry-page-sub { font-size: 12px; line-height: 1.67; color: var(--dsw-alias-label-secondary); max-width: 72ch; }
.dsh-retry-page-card { border-radius: 12px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); overflow: hidden; }
.dsh-retry-page-card .dsh-retry-row { border-top: 0; }
`

    /** Settings → General → 断网重试. */
    function RetryRow(props) {
      const [state, setState] = useState({ status: 'loading' })
      const [retries, setRetries] = useState('5')
      const [delay, setDelay] = useState('500')
      const [note, setNote] = useState('')
      const [busy, setBusy] = useState(false)

      const apply = data => {
        setState({ status: 'ready', data })
        if (typeof data?.maxRetries === 'number') setRetries(String(data.maxRetries))
        if (typeof data?.initialDelayMs === 'number') setDelay(String(data.initialDelayMs))
      }

      const reload = () => {
        fetch('/dsh-retry/get', { credentials: 'same-origin' })
          .then(response => {
            if (!response.ok) throw new Error(`HTTP ${response.status}`)
            return response.json()
          })
          .then(apply)
          .catch(error => setState({ status: 'error', message: String(error?.message ?? error) }))
      }
      useEffect(() => {
        // Report the mount so the host can confirm this half actually rendered.
        fetch('/dsh-retry/ping', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ slot: props?.slot === 'section' ? 'section' : 'general' }),
        }).catch(() => {})
        reload()
      }, [])

      const save = async () => {
        setBusy(true)
        setNote('')
        try {
          const response = await fetch('/dsh-retry/set', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ maxRetries: Number(retries), initialDelayMs: Number(delay) }),
          })
          const payload = await response.json().catch(() => ({}))
          if (!response.ok || payload?.ok !== true) throw new Error(payload?.error ?? `HTTP ${response.status}`)
          apply(payload)
          setNote('已保存，下一次模型请求起生效。')
        } catch (error) {
          setNote(`保存失败：${String(error?.message ?? error)}`)
        } finally {
          setBusy(false)
        }
      }

      const style = h('style', { key: 'style' }, CSS)
      if (state.status === 'loading') {
        return h('div', { className: 'dsh-retry-row' }, style, h('div', { className: 'dsh-retry-sub' }, '正在读取重试策略…'))
      }
      if (state.status === 'error') {
        return h('div', { className: 'dsh-retry-row' }, style,
          h('div', { className: 'dsh-retry-error' }, `重试策略读取失败：${state.message}`),
          h('button', { className: 'dsh-retry-btn', onClick: reload }, '重试'))
      }

      const data = state.data
      if (data.ok !== true) {
        return h('div', { className: 'dsh-retry-row' }, style,
          h('div', { className: 'dsh-retry-head' }, h('div', { className: 'dsh-retry-title' }, '断网重试')),
          h('div', { className: 'dsh-retry-sub' },
            data.provider ? `当前提供方 ${data.provider} 没有找到可写的适配器配置行。` : '没有解析到当前提供方，无法编辑重试策略。'))
      }

      const scopeText = data.nested
        ? `提供方 ${data.provider} · ${data.mode === 'always' ? '始终重试' : '按错误码重试'}`
        : `提供方 ${data.provider} · 适配器级策略`

      return h('div', { className: 'dsh-retry-row' }, style,
        h('div', { className: 'dsh-retry-head' },
          h('div', { className: 'dsh-retry-title' }, '断网重试'),
          h('div', { className: 'dsh-retry-mono' }, data.row ?? ''),
        ),
        h('div', { className: 'dsh-retry-sub' },
          `${scopeText}。重试只针对可恢复的失败（限流、服务端错误、超时、传输中断等），每次重试都会产生一次新的请求计费。`),
        h('div', { className: 'dsh-retry-form' },
          h('label', { className: 'dsh-retry-field' },
            '重试次数',
            h('input', {
              className: 'dsh-retry-input', type: 'number', min: 0, max: 100, step: 1,
              value: retries, disabled: busy,
              onChange: event => setRetries(event.target.value),
            })),
          h('label', { className: 'dsh-retry-field' },
            '间隔（毫秒）',
            h('input', {
              className: 'dsh-retry-input', type: 'number', min: 50, max: 600000, step: 50,
              value: delay, disabled: busy,
              onChange: event => setDelay(event.target.value),
            })),
          h('button', { className: 'dsh-retry-btn', disabled: busy, onClick: save }, '保存'),
          h('button', { className: 'dsh-retry-btn', disabled: busy, onClick: reload }, '刷新'),
        ),
        h('div', { className: 'dsh-retry-sub' },
          `退避从 ${delay} ms 起按指数增长，上限 ${data.maxDelayMs} ms，抖动 ${Math.round((data.jitterRatio ?? 0) * 100)}%。`),
        note === '' ? null : h('div', { className: note.startsWith('保存失败') ? 'dsh-retry-error' : 'dsh-retry-note', 'aria-live': 'polite' }, note),
      )
    }

    /** Settings → 断网重试 page: a visible home for the same controls. */
    function RetryPage() {
      return h('div', { className: 'dsh-retry-page' },
        h('div', { className: 'dsh-retry-page-head' },
          h('div', { className: 'dsh-retry-page-title' }, '断网重试'),
          h('div', { className: 'dsh-retry-page-sub' },
            '模型请求在限流、服务端错误、超时或传输中断后会自动重试。这里调整当前提供方的重试次数与首次退避间隔；每次重试都是一次新的请求计费。'),
        ),
        h('div', { className: 'dsh-retry-page-card' }, h(RetryRow, { slot: 'section' })),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('settings.general.item', () => ctx.slots.register({
          name: 'settings.general.item',
          id: 'retry-policy',
          order: 40,
        }, RetryRow))
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'retry-policy',
          order: 29,
          label: () => '断网重试',
        }, RetryPage))
      },
    }
  },
})
