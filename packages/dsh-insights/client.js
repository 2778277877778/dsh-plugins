window.__ModuleLoader__.load({
  id: '@local/dsh-insights',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useMemo, useState } = React

    const CSS = `
.dsh-trend-page { display: flex; flex-direction: column; gap: 16px; padding: 4px 2px 28px; color: var(--dsw-alias-label-primary); font-size: 13px; }
.dsh-trend-head { display: flex; flex-direction: column; gap: 6px; }
.dsh-trend-title-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.dsh-trend-title { font-size: 19px; font-weight: 600; letter-spacing: -0.01em; }
.dsh-trend-sub { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.67; max-width: 72ch; }
.dsh-trend-seg { margin-left: auto; display: inline-flex; padding: 3px; gap: 2px; border-radius: 9999px; background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1); }
.dsh-trend-seg button { border: 0; background: transparent; color: var(--dsw-alias-label-secondary); font-size: 12px; padding: 4px 12px; border-radius: 9999px; cursor: pointer; }
.dsh-trend-seg button[data-on="true"] { background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-weight: 600; box-shadow: var(--dsw-shadow-lv1); }
.dsh-trend-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
.dsh-trend-kpi { display: flex; flex-direction: column; gap: 4px; padding: 14px 16px; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); }
.dsh-trend-kpi-v { font-size: 21px; font-weight: 600; line-height: 1.2; font-variant-numeric: tabular-nums; }
.dsh-trend-kpi-l { font-size: 11px; letter-spacing: 0.05em; color: var(--dsw-alias-label-secondary); }
.dsh-trend-kpi-h { font-size: 11px; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }
.dsh-trend-card { display: flex; flex-direction: column; gap: 10px; padding: 14px 16px 16px; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); }
.dsh-trend-card-head { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.dsh-trend-card-title { font-size: 13px; font-weight: 600; }
.dsh-trend-card-hint { font-size: 11px; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }
.dsh-trend-cols { display: grid; grid-template-columns: 1.4fr 1fr; gap: 12px; }
@media (max-width: 780px) { .dsh-trend-cols { grid-template-columns: 1fr; } }
.dsh-trend-model { display: grid; grid-template-columns: 1fr auto; gap: 4px 10px; align-items: baseline; }
.dsh-trend-model-name { font-size: 11.5px; color: var(--dsw-alias-label-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-trend-model-pct { font-size: 10.5px; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); font-variant-numeric: tabular-nums; }
.dsh-trend-track { grid-column: 1 / -1; height: 6px; border-radius: 3px; background: var(--dsw-alias-bg-layer-2); overflow: hidden; margin-bottom: 6px; }
.dsh-trend-fill { height: 100%; border-radius: 3px; }
.dsh-trend-error { color: var(--dsw-alias-state-error-primary); font-size: 12.5px; }
.dsh-trend-footer { display: flex; align-items: center; gap: 10px; font-size: 11px; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }
.dsh-trend-btn:focus-visible, .dsh-trend-seg button:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 1px; }
.dsh-trend-btn { height: 28px; padding: 0 12px; border-radius: 9px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-size: 12px; cursor: pointer; }
.dsh-trend-btn:hover { background: var(--dsw-alias-interactive-bg-hover); }
`

    /** Compact number label. */
    function compact(value) {
      if (value >= 1e9) return `${(value / 1e9).toFixed(1)}B`
      if (value >= 1e6) return `${(value / 1e6).toFixed(1)}M`
      if (value >= 1e3) return `${(value / 1e3).toFixed(1)}K`
      return String(Math.round(value))
    }

    /** Catmull-Rom spline through points, emitted as cubic beziers. */
    function smoothPath(points) {
      if (points.length === 0) return ''
      if (points.length === 1) return `M${points[0][0]},${points[0][1]}`
      const parts = [`M${points[0][0].toFixed(1)},${points[0][1].toFixed(1)}`]
      for (let index = 0; index < points.length - 1; index += 1) {
        const p0 = points[index - 1] ?? points[index]
        const p1 = points[index]
        const p2 = points[index + 1]
        const p3 = points[index + 2] ?? p2
        const cp1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]
        const cp2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]
        parts.push(`C${cp1[0].toFixed(1)},${cp1[1].toFixed(1)} ${cp2[0].toFixed(1)},${cp2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`)
      }
      return parts.join(' ')
    }

    /** Area chart in a fixed viewBox so it scales with the panel. */
    function AreaChart({ buckets, color }) {
      const width = 760
      const height = 220
      const padX = 46
      const padTop = 14
      const padBottom = 26
      const innerW = width - padX - 16
      const innerH = height - padTop - padBottom
      if (buckets.length === 0) {
        return h('div', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: '12px', padding: '28px 0' } }, '窗口内没有用量记录。')
      }
      const max = Math.max(...buckets.map(row => row.tokens), 1)
      const slot = buckets.length > 1 ? innerW / (buckets.length - 1) : innerW
      const points = buckets.map((row, index) => [padX + index * slot, padTop + innerH - (row.tokens / max) * innerH])
      const line = smoothPath(points)
      const area = `${line} L${points[points.length - 1][0].toFixed(1)},${padTop + innerH} L${padX},${padTop + innerH} Z`
      const labelEvery = Math.max(1, Math.ceil(buckets.length / 8))
      return h('svg', { viewBox: `0 0 ${width} ${height}`, width: '100%', height: 'auto', role: 'img' },
        h('defs', null,
          h('linearGradient', { id: 'dshTrendFill', x1: '0', y1: '0', x2: '0', y2: '1' },
            h('stop', { offset: '0', stopColor: color, stopOpacity: 0.24 }),
            h('stop', { offset: '1', stopColor: color, stopOpacity: 0.02 }),
          )),
        ...[0, 1, 2, 3].map(tick => {
          const y = padTop + innerH - (innerH / 3) * tick
          return h('g', { key: `grid-${tick}` },
            h('line', {
              x1: padX, y1: y, x2: padX + innerW, y2: y,
              stroke: 'var(--dsw-alias-border-l1)', strokeDasharray: tick === 0 ? undefined : '3 5',
            }),
            h('text', {
              x: padX - 10, y: y + 4, fill: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
              fontSize: 10, textAnchor: 'end',
            }, compact((max / 3) * tick)))
        }),
        h('path', { d: area, fill: 'url(#dshTrendFill)' }),
        h('path', { d: line, fill: 'none', stroke: color, strokeWidth: 2.2, strokeLinecap: 'round' }),
        h('circle', {
          cx: points[points.length - 1][0], cy: points[points.length - 1][1], r: 3.6,
          fill: 'var(--dsw-alias-bg-layer-1)', stroke: color, strokeWidth: 2.2,
        }),
        ...buckets.map((row, index) => {
          if (index % labelEvery !== 0 && index !== buckets.length - 1) return null
          return h('text', {
            key: `x-${index}`, x: padX + index * slot, y: height - 8,
            fill: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
            fontSize: 10, textAnchor: 'middle',
          }, row.key.slice(5))
        }),
      )
    }

    /** Rounded bar chart in a fixed viewBox. */
    function BarChart({ buckets, color, highlight }) {
      const width = 420
      const height = 200
      const padX = 44
      const padTop = 10
      const padBottom = 24
      const innerW = width - padX - 10
      const innerH = height - padTop - padBottom
      if (buckets.length === 0) return h('div', { style: { fontSize: '12px' } }, '—')
      const max = Math.max(...buckets.map(row => row.tokens), 1)
      const slot = innerW / buckets.length
      const barWidth = Math.max(5, slot * 0.5)
      const labelEvery = Math.max(1, Math.ceil(buckets.length / 6))
      return h('svg', { viewBox: `0 0 ${width} ${height}`, width: '100%', height: 'auto', role: 'img' },
        ...buckets.map((row, index) => {
          const barHeight = (row.tokens / max) * innerH
          const x = padX + index * slot + (slot - barWidth) / 2
          const y = padTop + innerH - barHeight
          const last = index === buckets.length - 1
          return h('rect', {
            key: `bar-${index}`, x, y, width: barWidth, height: Math.max(barHeight, 1), rx: 5,
            fill: last ? color : highlight,
          })
        }),
        h('line', { x1: padX, y1: padTop + innerH, x2: padX + innerW, y2: padTop + innerH, stroke: 'var(--dsw-alias-border-l1)' }),
        h('text', { x: padX - 10, y: padTop + 8, fill: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))', fontSize: 10, textAnchor: 'end' }, compact(max)),
        ...buckets.map((row, index) => {
          if (index % labelEvery !== 0 && index !== buckets.length - 1) return null
          return h('text', {
            key: `lab-${index}`, x: padX + index * slot + slot / 2, y: height - 8,
            fill: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
            fontSize: 9.5, textAnchor: 'middle',
          }, row.key.slice(5))
        }),
      )
    }

    /** Settings → 用量趋势. */
    function UsageTrend() {
      const [state, setState] = useState({ status: 'loading' })
      const [unit, setUnit] = useState('day')
      const [stamp, setStamp] = useState('')

      const reload = () => {
        fetch('/dsh-insights/trend?days=30', { credentials: 'same-origin' })
          .then(response => {
            if (!response.ok) throw new Error(`HTTP ${response.status}`)
            return response.json()
          })
          .then(data => {
            setState({ status: 'ready', data })
            setStamp(new Date().toLocaleTimeString())
          })
          .catch(error => setState({ status: 'error', message: String(error?.message ?? error) }))
      }
      useEffect(() => { reload() }, [])

      const style = h('style', { key: 'style' }, CSS)
      if (state.status === 'loading') {
        return h('div', { className: 'dsh-trend-page' }, style, h('div', { className: 'dsh-trend-sub' }, '正在扫描持久化会话日志…'))
      }
      if (state.status === 'error') {
        return h('div', { className: 'dsh-trend-page' }, style,
          h('div', { className: 'dsh-trend-error', 'aria-live': 'polite' }, `用量数据读取失败：${state.message}`),
          h('button', { className: 'dsh-trend-btn', onClick: reload }, '重试'))
      }

      const { daily, weekly, currency } = state.data
      const totals = daily.totals
      const cacheRatio = totals.input + totals.cacheRead > 0 ? totals.cacheRead / (totals.input + totals.cacheRead) : 0
      const series = unit === 'week' ? weekly.buckets : daily.buckets
      const modelTotal = daily.models.reduce((sum, row) => sum + row.tokens, 0) || 1
      const peak = series.reduce((best, row) => (row.tokens > (best?.tokens ?? -1) ? row : best), undefined)

      return h('div', { className: 'dsh-trend-page' }, style,
        h('div', { className: 'dsh-trend-head' },
          h('div', { className: 'dsh-trend-title-row' },
            h('div', { className: 'dsh-trend-title' }, '用量趋势'),
            h('div', { className: 'dsh-trend-seg' },
              h('button', { 'data-on': unit === 'day' ? 'true' : undefined, onClick: () => setUnit('day') }, '按天'),
              h('button', { 'data-on': unit === 'week' ? 'true' : undefined, onClick: () => setUnit('week') }, '按周'),
            ),
          ),
          h('div', { className: 'dsh-trend-sub' },
            `扫描 ${daily.files} 个持久化会话日志 · 最近 30 天 · 全历史 ${weekly.buckets.length} 周`),
        ),
        h('div', { className: 'dsh-trend-kpis' },
          h('div', { className: 'dsh-trend-kpi' },
            h('div', { className: 'dsh-trend-kpi-v' }, compact(totals.tokens)),
            h('div', { className: 'dsh-trend-kpi-l' }, '总消耗 TOKEN'),
            h('div', { className: 'dsh-trend-kpi-h' }, `日均 ${compact(daily.buckets.length > 0 ? totals.tokens / daily.buckets.length : 0)}`)),
          h('div', { className: 'dsh-trend-kpi' },
            h('div', { className: 'dsh-trend-kpi-v' }, totals.requests.toLocaleString('en-US')),
            h('div', { className: 'dsh-trend-kpi-l' }, '模型请求'),
            h('div', { className: 'dsh-trend-kpi-h' }, `${daily.buckets.length} 天有活动`)),
          h('div', { className: 'dsh-trend-kpi' },
            h('div', { className: 'dsh-trend-kpi-v' }, `${(cacheRatio * 100).toFixed(1)}%`),
            h('div', { className: 'dsh-trend-kpi-l' }, '缓存命中'),
            h('div', { className: 'dsh-trend-kpi-h' }, `缓存读取 ${compact(totals.cacheRead)}`)),
          h('div', { className: 'dsh-trend-kpi' },
            h('div', { className: 'dsh-trend-kpi-v' }, daily.unpriced === 0 ? totals.cost.toFixed(2) : '—'),
            h('div', { className: 'dsh-trend-kpi-l' }, `预估费用（${currency}）`),
            h('div', { className: 'dsh-trend-kpi-h' }, daily.unpriced === 0 ? '按自定义单价估算' : '未配置价格表')),
        ),
        h('div', { className: 'dsh-trend-card' },
          h('div', { className: 'dsh-trend-card-head' },
            h('div', { className: 'dsh-trend-card-title' }, unit === 'week' ? '每周 token 用量' : '每日 token 用量'),
            h('div', { className: 'dsh-trend-card-hint' }, peak === undefined ? '' : `峰值 ${peak.key} · ${compact(peak.tokens)}`),
          ),
          h(AreaChart, { buckets: series, color: 'var(--dsw-alias-brand-primary)' }),
        ),
        h('div', { className: 'dsh-trend-cols' },
          h('div', { className: 'dsh-trend-card' },
            h('div', { className: 'dsh-trend-card-head' },
              h('div', { className: 'dsh-trend-card-title' }, '每周用量'),
              h('div', { className: 'dsh-trend-card-hint' }, '周一锚定 · 全历史'),
            ),
            h(BarChart, {
              buckets: weekly.buckets,
              color: 'var(--dsw-alias-brand-primary)',
              highlight: 'color-mix(in srgb, var(--dsw-alias-brand-primary) 32%, transparent)',
            }),
          ),
          h('div', { className: 'dsh-trend-card' },
            h('div', { className: 'dsh-trend-card-head' },
              h('div', { className: 'dsh-trend-card-title' }, '模型分布'),
              h('div', { className: 'dsh-trend-card-hint' }, '近 30 天 token 占比'),
            ),
            ...daily.models.slice(0, 5).map((row, index) => h('div', { key: row.model, className: 'dsh-trend-model' },
              h('div', { className: 'dsh-trend-model-name' }, row.model),
              h('div', { className: 'dsh-trend-model-pct' }, `${((row.tokens / modelTotal) * 100).toFixed(1)}%`),
              h('div', { className: 'dsh-trend-track' },
                h('div', {
                  className: 'dsh-trend-fill',
                  style: {
                    width: `${Math.max((row.tokens / (daily.models[0]?.tokens || 1)) * 100, 1)}%`,
                    background: index === 0
                      ? 'var(--dsw-alias-brand-primary)'
                      : 'color-mix(in srgb, var(--dsw-alias-brand-primary) 32%, transparent)',
                  },
                }),
              ),
            )),
          ),
        ),
        h('div', { className: 'dsh-trend-footer' },
          h('span', null, stamp === '' ? '' : `更新于 ${stamp}`),
          h('button', { className: 'dsh-trend-btn', onClick: reload }, '刷新'),
        ),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'usage-trend',
          order: 26,
          label: () => '用量趋势',
        }, UsageTrend))
      },
    }
  },
})
