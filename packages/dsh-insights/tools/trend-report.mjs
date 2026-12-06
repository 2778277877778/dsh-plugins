/**
 * Render the persisted-usage trend as a single dashboard SVG.
 * Usage: node tools/trend-report.mjs [outDir]
 *
 * Visual language follows LobeHub's calm data dashboards: light paper canvas,
 * white cards with hairline borders, one blue accent, muted supporting text,
 * smoothed area curve with a soft gradient, and rounded bars.
 */

import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { scanUsage } from '../index.js'

const outDir = path.resolve(process.argv[2] ?? '.')

const FONT = "'Segoe UI','Microsoft YaHei',sans-serif"
const INK = '#0b0d12'
const MUTED = '#6b7280'
const FAINT = '#9aa3af'
const LINE = '#e9ecf2'
const PAPER = '#f6f7f9'
const CARD = '#ffffff'
const BLUE = '#4f7cff'
const BLUE_SOFT = '#c7d6ff'
const AMBER = '#e5a13a'
const GREEN = '#2f9e6b'

/** Escape XML text. */
function xml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Compact number label. */
function compact(value, digits = 1) {
  if (value >= 1e9) return `${(value / 1e9).toFixed(digits)}B`
  if (value >= 1e6) return `${(value / 1e6).toFixed(digits)}M`
  if (value >= 1e3) return `${(value / 1e3).toFixed(digits)}K`
  return String(Math.round(value))
}

/** Catmull-Rom through the points, emitted as cubic beziers. */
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

/** One white card with a hairline border. */
function card(x, y, w, h, radius = 14) {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${radius}" fill="${CARD}" stroke="${LINE}"/>`
}

/** One KPI tile. */
function kpi(x, y, w, h, label, value, hint, accent) {
  const parts = [
    card(x, y, w, h),
    `<text x="${x + 18}" y="${y + 26}" fill="${MUTED}" font-size="11" letter-spacing="0.06em">${xml(label)}</text>`,
    `<text x="${x + 18}" y="${y + 60}" fill="${INK}" font-size="26" font-weight="600" font-variant-numeric="tabular-nums">${xml(value)}</text>`,
  ]
  if (hint !== '') {
    parts.push(`<text x="${x + 18}" y="${y + 80}" fill="${accent ?? FAINT}" font-size="11">${xml(hint)}</text>`)
  }
  return parts.join('')
}

const daily = await scanUsage({ days: 30, unit: 'day' })
const weekly = await scanUsage({ days: 3650, unit: 'week' })

const WIDTH = 1280
const HEIGHT = 780
const PAD = 28

const totals = daily.totals
const cacheRatio = totals.input + totals.cacheRead > 0
  ? totals.cacheRead / (totals.input + totals.cacheRead)
  : 0
const avgPerDay = daily.buckets.length > 0 ? totals.tokens / daily.buckets.length : 0
const peak = daily.buckets.reduce((best, row) => (row.tokens > (best?.tokens ?? -1) ? row : best), undefined)

const parts = []
parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" width="${WIDTH}" height="${HEIGHT}" font-family="${FONT}">`)
parts.push(`<rect x="0" y="0" width="${WIDTH}" height="${HEIGHT}" fill="${PAPER}"/>`)

// Header
parts.push(`<text x="${PAD}" y="${PAD + 22}" fill="${INK}" font-size="21" font-weight="600">用量趋势</text>`)
parts.push(`<text x="${PAD}" y="${PAD + 44}" fill="${MUTED}" font-size="12">来自 ${daily.files} 个持久化会话日志 · 最近 30 天 · 全历史 ${weekly.buckets.length} 周</text>`)
const chipY = PAD + 12
parts.push(`<rect x="${WIDTH - PAD - 168}" y="${chipY}" width="168" height="30" rx="15" fill="#eef2ff" stroke="#dfe6ff"/>`)
parts.push(`<text x="${WIDTH - PAD - 84}" y="${chipY + 19}" fill="${BLUE}" font-size="11.5" font-weight="600" text-anchor="middle">最近 30 天</text>`)

// KPI row
const kpiY = PAD + 66
const kpiH = 96
const kpiGap = 16
const kpiW = (WIDTH - PAD * 2 - kpiGap * 3) / 4
parts.push(kpi(PAD, kpiY, kpiW, kpiH, '总消耗 TOKEN', compact(totals.tokens), `日均 ${compact(avgPerDay)}`, BLUE))
parts.push(kpi(PAD + (kpiW + kpiGap), kpiY, kpiW, kpiH, '模型请求', totals.requests.toLocaleString('en-US'), `${daily.buckets.length} 天有活动`, FAINT))
parts.push(kpi(PAD + (kpiW + kpiGap) * 2, kpiY, kpiW, kpiH, '缓存命中', `${(cacheRatio * 100).toFixed(1)}%`, `缓存读取 ${compact(totals.cacheRead)}`, GREEN))
parts.push(kpi(PAD + (kpiW + kpiGap) * 3, kpiY, kpiW, kpiH, `预估费用（${daily.currency}）`,
  daily.unpriced === 0 ? totals.cost.toFixed(2) : '—',
  daily.unpriced === 0 ? '按自定义单价估算' : '未配置价格表',
  daily.unpriced === 0 ? AMBER : FAINT))

// Daily area chart
const chartX = PAD
const chartY = kpiY + kpiH + 20
const chartW = WIDTH - PAD * 2
const chartH = 268
parts.push(card(chartX, chartY, chartW, chartH))
parts.push(`<text x="${chartX + 18}" y="${chartY + 26}" fill="${INK}" font-size="13" font-weight="600">每日 token 用量</text>`)
parts.push(`<text x="${chartX + 18}" y="${chartY + 44}" fill="${FAINT}" font-size="11">${peak === undefined ? '' : `峰值 ${peak.key} · ${compact(peak.tokens)}`}</text>`)

const plotX = chartX + 62
const plotY = chartY + 62
const plotW = chartW - 62 - 24
const plotH = chartH - 62 - 34
const maxTokens = Math.max(...daily.buckets.map(row => row.tokens), 1)
const slot = daily.buckets.length > 1 ? plotW / (daily.buckets.length - 1) : plotW
const points = daily.buckets.map((row, index) => [plotX + index * slot, plotY + plotH - (row.tokens / maxTokens) * plotH])

for (let tick = 0; tick <= 3; tick += 1) {
  const value = (maxTokens / 3) * tick
  const y = plotY + plotH - (value / maxTokens) * plotH
  parts.push(`<line x1="${plotX}" y1="${y.toFixed(1)}" x2="${plotX + plotW}" y2="${y.toFixed(1)}" stroke="${LINE}" ${tick === 0 ? '' : 'stroke-dasharray="3 5"'}/>`)
  parts.push(`<text x="${plotX - 12}" y="${(y + 4).toFixed(1)}" fill="${FAINT}" font-size="10" text-anchor="end">${compact(value)}</text>`)
}

if (points.length > 0) {
  const area = `${smoothPath(points)} L${points[points.length - 1][0].toFixed(1)},${plotY + plotH} L${points[0][0].toFixed(1)},${plotY + plotH} Z`
  parts.push(`<defs>
    <linearGradient id="areaFill" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${BLUE}" stop-opacity="0.26"/>
      <stop offset="1" stop-color="${BLUE}" stop-opacity="0.02"/>
    </linearGradient>
  </defs>`)
  parts.push(`<path d="${area}" fill="url(#areaFill)"/>`)
  parts.push(`<path d="${smoothPath(points)}" fill="none" stroke="${BLUE}" stroke-width="2.2" stroke-linecap="round"/>`)
  const last = points[points.length - 1]
  parts.push(`<circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3.6" fill="${CARD}" stroke="${BLUE}" stroke-width="2.2"/>`)
}

const labelEvery = Math.max(1, Math.ceil(daily.buckets.length / 8))
daily.buckets.forEach((row, index) => {
  if (index % labelEvery !== 0 && index !== daily.buckets.length - 1) return
  parts.push(`<text x="${(plotX + index * slot).toFixed(1)}" y="${plotY + plotH + 20}" fill="${FAINT}" font-size="10" text-anchor="middle">${xml(row.key.slice(5))}</text>`)
})

// Bottom row: weekly bars + model breakdown
const bottomY = chartY + chartH + 20
const bottomH = HEIGHT - bottomY - PAD
const leftW = Math.round((WIDTH - PAD * 2 - 16) * 0.56)
const rightW = WIDTH - PAD * 2 - 16 - leftW
parts.push(card(PAD, bottomY, leftW, bottomH))
parts.push(`<text x="${PAD + 18}" y="${bottomY + 26}" fill="${INK}" font-size="13" font-weight="600">每周用量</text>`)
parts.push(`<text x="${PAD + 18}" y="${bottomY + 44}" fill="${FAINT}" font-size="11">周一锚定 · 全历史</text>`)

const barPlotX = PAD + 62
const barPlotY = bottomY + 62
const barPlotW = leftW - 86
const barPlotH = bottomH - 62 - 34
const weeklyMax = Math.max(...weekly.buckets.map(row => row.tokens), 1)
const barSlot = weekly.buckets.length > 0 ? barPlotW / weekly.buckets.length : barPlotW
const barWidth = Math.max(6, barSlot * 0.52)
weekly.buckets.forEach((row, index) => {
  const height = (row.tokens / weeklyMax) * barPlotH
  const x = barPlotX + index * barSlot + (barSlot - barWidth) / 2
  const y = barPlotY + barPlotH - height
  const lastBar = index === weekly.buckets.length - 1
  parts.push(`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${Math.max(height, 1).toFixed(1)}" rx="5" fill="${lastBar ? BLUE : BLUE_SOFT}"/>`)
  if (index % Math.max(1, Math.ceil(weekly.buckets.length / 6)) === 0 || lastBar) {
    parts.push(`<text x="${(x + barWidth / 2).toFixed(1)}" y="${barPlotY + barPlotH + 18}" fill="${FAINT}" font-size="9.5" text-anchor="middle">${xml(row.key.slice(5))}</text>`)
  }
})
parts.push(`<line x1="${barPlotX}" y1="${barPlotY + barPlotH}" x2="${barPlotX + barPlotW}" y2="${barPlotY + barPlotH}" stroke="${LINE}"/>`)
parts.push(`<text x="${barPlotX - 12}" y="${barPlotY + 10}" fill="${FAINT}" font-size="10" text-anchor="end">${compact(weeklyMax)}</text>`)
parts.push(`<text x="${barPlotX - 12}" y="${barPlotY + barPlotH + 4}" fill="${FAINT}" font-size="10" text-anchor="end">0</text>`)

parts.push(card(PAD + leftW + 16, bottomY, rightW, bottomH))
parts.push(`<text x="${PAD + leftW + 34}" y="${bottomY + 26}" fill="${INK}" font-size="13" font-weight="600">模型分布</text>`)
parts.push(`<text x="${PAD + leftW + 34}" y="${bottomY + 44}" fill="${FAINT}" font-size="11">近 30 天 token 占比</text>`)
const modelTotal = daily.models.reduce((sum, row) => sum + row.tokens, 0) || 1
daily.models.slice(0, 5).forEach((row, index) => {
  const y = bottomY + 66 + index * 30
  const width = (row.tokens / (daily.models[0]?.tokens || 1)) * (rightW - 150)
  parts.push(`<text x="${PAD + leftW + 34}" y="${y + 10}" fill="${MUTED}" font-size="11">${xml(row.model)}</text>`)
  parts.push(`<rect x="${PAD + leftW + 34}" y="${y + 15}" width="${rightW - 56}" height="6" rx="3" fill="#f1f3f7"/>`)
  parts.push(`<rect x="${PAD + leftW + 34}" y="${y + 15}" width="${Math.max(width, 2).toFixed(1)}" height="6" rx="3" fill="${index === 0 ? BLUE : BLUE_SOFT}"/>`)
  parts.push(`<text x="${PAD + leftW + rightW - 22}" y="${y + 10}" fill="${FAINT}" font-size="10" text-anchor="end">${((row.tokens / modelTotal) * 100).toFixed(1)}%</text>`)
})

parts.push('</svg>')

await mkdir(outDir, { recursive: true })
await writeFile(path.join(outDir, 'usage-dashboard.svg'), parts.join('\n'), 'utf8')

console.log(JSON.stringify({
  files: daily.files,
  days: daily.buckets.length,
  weeks: weekly.buckets.length,
  totals: daily.totals,
  currency: daily.currency,
  unpriced: daily.unpriced,
  models: daily.models,
}, null, 1))

