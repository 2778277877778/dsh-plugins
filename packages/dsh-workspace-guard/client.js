window.__ModuleLoader__.load({
  id: '@local/dsh-workspace-guard',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React

    const API = '/dsh-workspace'

    const CSS = `
.dsh-wsg-backdrop { position: fixed; inset: 0; z-index: 9000; display: flex; align-items: center; justify-content: center; padding: 24px; background: color-mix(in srgb, #05070d 72%, transparent); backdrop-filter: blur(3px); }
.dsh-wsg-card { width: min(560px, 100%); border-radius: 16px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); box-shadow: 0 24px 64px color-mix(in srgb, #000 42%, transparent); overflow: hidden; }
.dsh-wsg-head { display: flex; align-items: center; gap: 10px; padding: 18px 22px 0; }
.dsh-wsg-badge { font-size: 11px; letter-spacing: 0.04em; padding: 2px 9px; border-radius: 9999px; border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 45%, transparent); color: var(--dsw-alias-state-warn-primary); }
.dsh-wsg-title { font-size: 17px; font-weight: 600; letter-spacing: -0.01em; }
.dsh-wsg-body { padding: 12px 22px 4px; display: flex; flex-direction: column; gap: 12px; }
.dsh-wsg-path { font-family: ui-monospace, Consolas, monospace; font-size: 12.5px; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base); word-break: break-all; }
.dsh-wsg-reason { font-size: 12.5px; line-height: 1.65; color: var(--dsw-alias-label-secondary); }
.dsh-wsg-note { font-size: 11.5px; line-height: 1.6; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }
.dsh-wsg-actions { display: flex; gap: 10px; justify-content: flex-end; padding: 18px 22px 20px; }
.dsh-wsg-btn { height: 34px; padding: 0 16px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-size: 13px; cursor: pointer; }
.dsh-wsg-btn:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-wsg-btn:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 2px; }
.dsh-wsg-btn[data-tone="primary"] { border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 50%, transparent); color: var(--dsw-alias-brand-primary); font-weight: 600; }
.dsh-wsg-btn[data-tone="danger"] { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, transparent); }
.dsh-wsg-btn:disabled { opacity: 0.55; cursor: default; }
.dsh-wsg-count { font-size: 11.5px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
`

    /** Poll the host for a pending request until the overlay unmounts. */
    function usePending() {
      const [pending, setPending] = useState(null)
      useEffect(() => {
        let stopped = false
        const tick = () => {
          fetch(`${API}/pending`, { credentials: 'same-origin' })
            .then(response => (response.ok ? response.json() : null))
            .then(data => { if (!stopped) setPending(data?.pending ?? null) })
            .catch(() => {})
        }
        tick()
        const timer = setInterval(tick, 700)
        return () => { stopped = true; clearInterval(timer) }
      }, [])
      return [pending, setPending]
    }

    /** Full-screen, non-dismissable approval dialog. */
    function WorkspaceGate() {
      const [pending, setPending] = usePending()
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [left, setLeft] = useState(0)
      const primary = useRef(null)

      useEffect(() => {
        if (pending === null) { setLeft(0); return }
        const compute = () => setLeft(Math.max(0, Math.round(((pending.expiresAt ?? 0) - Date.now()) / 1000)))
        compute()
        const timer = setInterval(compute, 1000)
        primary.current?.focus?.()
        const onKey = event => {
          if (event.key === 'Escape') { event.preventDefault(); void answer(false) }
        }
        window.addEventListener('keydown', onKey)
        return () => { clearInterval(timer); window.removeEventListener('keydown', onKey) }
      }, [pending?.id])

      const answer = async allow => {
        if (pending === null || busy) return
        setBusy(true)
        setError('')
        try {
          const response = await fetch(`${API}/decide`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: pending.id, allow }),
          })
          const payload = await response.json().catch(() => ({}))
          if (!response.ok || payload?.ok !== true) throw new Error(payload?.error ?? `HTTP ${response.status}`)
          setPending(null)
        } catch (cause) {
          setError(`提交失败：${String(cause?.message ?? cause)}`)
        } finally {
          setBusy(false)
        }
      }

      if (pending === null) return null

      return h('div', { className: 'dsh-wsg-backdrop', role: 'presentation' },
        h('style', null, CSS),
        h('div', {
          className: 'dsh-wsg-card',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-labelledby': 'dsh-wsg-title',
        },
          h('div', { className: 'dsh-wsg-head' },
            h('span', { className: 'dsh-wsg-badge' }, '需要你确认'),
            h('div', { className: 'dsh-wsg-title', id: 'dsh-wsg-title' }, '新建工作区请求'),
          ),
          h('div', { className: 'dsh-wsg-body' },
            h('div', { className: 'dsh-wsg-path' }, pending.path),
            h('div', { className: 'dsh-wsg-reason' }, pending.reason),
            h('div', { className: 'dsh-wsg-note' },
              '模型想在这里创建目录。这一步不受文件权限模式影响——即使是完全访问权限，也必须由你点“允许”才会创建。Esc 等于拒绝。'),
            left > 0 ? h('div', { className: 'dsh-wsg-count' }, `${left} 秒后自动拒绝`) : null,
            error === '' ? null : h('div', { className: 'dsh-wsg-note', style: { color: 'var(--dsw-alias-state-error-primary)' }, 'aria-live': 'polite' }, error),
          ),
          h('div', { className: 'dsh-wsg-actions' },
            h('button', { className: 'dsh-wsg-btn', 'data-tone': 'danger', disabled: busy, onClick: () => answer(false) }, '拒绝'),
            h('button', {
              className: 'dsh-wsg-btn',
              'data-tone': 'primary',
              disabled: busy,
              ref: primary,
              onClick: () => answer(true),
            }, busy ? '处理中…' : '允许新建'),
          ),
        ),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'workspace-guard',
          order: 90,
        }, WorkspaceGate))
      },
    }
  },
})
