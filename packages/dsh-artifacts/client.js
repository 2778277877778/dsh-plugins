window.__ModuleLoader__.load({
  id: '@local/dsh-artifacts',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React

    const CSS = `
.dsh-art { position: relative; display: inline-flex; align-items: center; gap: 6px; max-width: 100%; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dsh-art-label { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; font-size: 11px; letter-spacing: 0.04em; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }
.dsh-art-chip { max-width: 148px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 2px 8px; border-radius: 9999px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-size: 11.5px; }
.dsh-art-chip[data-tone="new"] { border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 40%, transparent); color: var(--dsw-alias-brand-primary); }
.dsh-art-more { height: 22px; padding: 0 8px; border-radius: 9999px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-size: 11.5px; cursor: pointer; }
.dsh-art-more:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-art-panel { position: absolute; top: 26px; right: 0; z-index: 40; width: 320px; max-height: 320px; overflow: auto; padding: 6px; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); box-shadow: var(--dsw-shadow-lv2, 0 10px 30px rgba(0,0,0,.18)); }
.dsh-art-hint { padding: 6px 8px 8px; font-size: 11px; color: var(--dsw-alias-label-secondary); word-break: break-all; }
.dsh-art-row { display: grid; grid-template-columns: 1fr auto; gap: 8px; padding: 6px 8px; border-radius: 8px; align-items: baseline; }
.dsh-art-row:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-art-name { font-size: 12px; color: var(--dsw-alias-label-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-art-meta { font-size: 10.5px; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); font-variant-numeric: tabular-nums; white-space: nowrap; }
.dsh-art-empty { padding: 8px; font-size: 11.5px; color: var(--dsw-alias-label-secondary); }
`

    const when = ms => {
      const minutes = Math.max(0, Math.round((Date.now() - ms) / 60_000))
      if (minutes < 1) return '刚刚'
      if (minutes < 60) return `${minutes} 分钟前`
      const hours = Math.round(minutes / 60)
      if (hours < 24) return `${hours} 小时前`
      return `${Math.round(hours / 24)} 天前`
    }

    /** Artifacts strip for the conversation header. */
    function ArtifactsBar(props) {
      const [data, setData] = useState(undefined)
      const [open, setOpen] = useState(false)
      const box = useRef(undefined)

      const sessionId = props?.sessionId ?? props?.session?.id ?? props?.session?.sessionId

      const load = () => {
        const query = new URLSearchParams({ limit: '40' })
        if (typeof sessionId === 'string' && sessionId !== '') query.set('sessionId', sessionId)
        fetch(`/dsh-artifacts/list?${query.toString()}`, { credentials: 'same-origin' })
          .then(response => (response.ok ? response.json() : { items: [] }))
          .then(payload => setData(payload))
          .catch(() => setData({ items: [] }))
      }

      useEffect(() => {
        load()
        const timer = setInterval(load, 20_000)
        return () => clearInterval(timer)
      }, [sessionId])

      useEffect(() => {
        if (!open) return
        const close = event => {
          if (box.current !== undefined && event.target instanceof Node && !box.current.contains(event.target)) setOpen(false)
        }
        document.addEventListener('pointerdown', close, true)
        return () => document.removeEventListener('pointerdown', close, true)
      }, [open])

      const items = Array.isArray(data?.items) ? data.items : []
      const style = h('style', { key: 'style' }, CSS)

      if (data === undefined || items.length === 0) {
        return h('div', { className: 'dsh-art', ref: box }, style,
          h('span', { className: 'dsh-art-label' }, '📦 产物'),
          h('span', { className: 'dsh-art-empty', style: { padding: 0 } }, data === undefined ? '读取中…' : '暂无成品'),
        )
      }

      const shown = items.slice(0, 2)
      const rest = items.slice(2)
      return h('div', { className: 'dsh-art', ref: box }, style,
        h('span', { className: 'dsh-art-label' }, `📦 产物 · ${items.length}`),
        ...shown.map(item => h('span', {
          key: item.rel,
          className: 'dsh-art-chip',
          'data-tone': Date.now() - item.mtime < 30 * 60_000 ? 'new' : undefined,
          title: `${item.rel} · ${item.sizeLabel}`,
        }, item.name)),
        rest.length === 0 ? null : h('button', {
          className: 'dsh-art-more',
          onClick: () => setOpen(value => !value),
        }, `更多 ${rest.length} ▾`),
        open ? h('div', { className: 'dsh-art-panel' },
          h('div', { className: 'dsh-art-hint' }, data?.cwd ?? ''),
          ...items.map(item => h('div', { key: item.rel, className: 'dsh-art-row' },
            h('div', { className: 'dsh-art-name', title: item.rel }, item.rel),
            h('div', { className: 'dsh-art-meta' }, `${item.sizeLabel} · ${when(item.mtime)}`),
          )),
        ) : null,
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities',
          id: 'artifacts-bar',
          order: 20,
        }, ArtifactsBar))
      },
    }
  },
})
