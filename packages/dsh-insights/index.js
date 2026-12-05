/**
 * Usage insights for DeepSeek Harness.
 *
 * The shipped stats tab renders one session's turns. This plugin adds the
 * cross-cutting number that tab does not carry: token totals and an estimated
 * cost by model and by session, folded from durable session events.
 *
 * Cost is never guessed: prices come from a user-owned JSON table. A model
 * without a price is reported as unpriced instead of contributing a fake zero.
 */

import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { zstdDecompress } from 'node:zlib'

const zstd = promisify(zstdDecompress)

/** Zstandard frame magic; a session log is a concatenation of these frames. */
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

/**
 * Decompress every frame in one session log. Node's `zstdDecompress` decodes
 * only the first frame, and a persisted log grows by appending frames, so a
 * single call would return just the session header. Frames are split on the
 * zstandard magic; a false-positive split fails to decode and is merged back
 * into the following segment.
 * @param {Buffer} raw complete file bytes.
 * @returns {Promise<string>} concatenated UTF-8 text of every frame.
 */
async function decodeAllFrames(raw) {
  const starts = []
  let cursor = raw.indexOf(ZSTD_MAGIC, 0)
  while (cursor !== -1) {
    starts.push(cursor)
    cursor = raw.indexOf(ZSTD_MAGIC, cursor + ZSTD_MAGIC.length)
  }
  if (starts.length <= 1) return (await zstd(raw)).toString('utf8')
  const texts = []
  let index = 0
  while (index < starts.length) {
    let end = index + 1
    let decoded
    // Grow the candidate segment until it decodes, so a magic inside compressed
    // bytes cannot lose data.
    while (end <= starts.length) {
      const segment = raw.subarray(starts[index], end < starts.length ? starts[end] : raw.length)
      try {
        decoded = (await zstd(segment)).toString('utf8')
        break
      } catch {
        end += 1
      }
    }
    if (decoded === undefined) break
    texts.push(decoded)
    index = end
  }
  return texts.join('\n')
}

export const name = 'usage-insight'
export const inject = ['tools', 'sessions']

/** Default reporting window. */
const DEFAULT_HOURS = 24
/** How many rows each breakdown keeps. */
const TOP_N = 10
/** Prices are quoted per million tokens. */
const PRICE_UNIT = 1_000_000

/** Price-table skeleton written on first run; no model is priced by default. */
const PRICE_TEMPLATE = {
  currency: 'CNY',
  unit: 'per 1M tokens',
  note: 'Fill in real rates from your bill. Key by "provider/model" or by model id. Unlisted models are reported as unpriced instead of costing 0.',
  models: {},
  example: {
    'provider/model-id': { input: 1, output: 4, cacheRead: 0.1, cacheWrite: 1 },
  },
}

/** Resolve the Harness home directory. */
function resolveHome() {
  const configured = process.env.DSH_HOME
  if (configured !== undefined && configured !== '') return configured
  const profileDirectory = process.env.DSH_PROFILE_DIR
  if (profileDirectory !== undefined && profileDirectory !== '') {
    return path.dirname(path.dirname(profileDirectory))
  }
  return path.join(os.homedir(), '.dsh')
}

/** Price table path; DSH_USAGE_PRICES overrides it. */
function resolvePriceFile() {
  const explicit = process.env.DSH_USAGE_PRICES
  if (explicit !== undefined && explicit !== '') return path.resolve(explicit)
  return path.join(resolveHome(), 'usage-prices.json')
}

/**
 * Read the price table, writing the skeleton when the file is absent.
 * @returns {Promise<{file: string, currency: string, models: Record<string, Record<string, number>>, created: boolean}>}
 */
async function loadPrices() {
  const file = resolvePriceFile()
  try {
    const parsed = JSON.parse(await fsp.readFile(file, 'utf8'))
    return {
      file,
      currency: typeof parsed?.currency === 'string' ? parsed.currency : 'CNY',
      models: parsed?.models !== null && typeof parsed?.models === 'object' ? parsed.models : {},
      created: false,
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      console.warn(`[insights] unreadable price table at ${file}: ${error?.message ?? error}`)
      return { file, currency: 'CNY', models: {}, created: false }
    }
    try {
      await fsp.mkdir(path.dirname(file), { recursive: true })
      await fsp.writeFile(file, JSON.stringify(PRICE_TEMPLATE, null, 2), 'utf8')
    } catch (writeError) {
      console.warn(`[insights] cannot write price template ${file}: ${writeError?.message ?? writeError}`)
    }
    return { file, currency: PRICE_TEMPLATE.currency, models: PRICE_TEMPLATE.models, created: true }
  }
}

/**
 * Resolve one route's price. Exact `provider/model`, then bare model id.
 * @param {Record<string, unknown>} models price table.
 * @param {string} provider provider route.
 * @param {string} model model id.
 * @returns {{input: number, output: number, cacheRead: number, cacheWrite: number}|undefined} rates.
 */
function priceOf(models, provider, model) {
  const candidates = [`${provider}/${model}`, model]
  for (const key of candidates) {
    const entry = models[key]
    if (entry === null || typeof entry !== 'object') continue
    const rate = name => (typeof entry[name] === 'number' && Number.isFinite(entry[name]) ? entry[name] : 0)
    return { input: rate('input'), output: rate('output'), cacheRead: rate('cacheRead'), cacheWrite: rate('cacheWrite') }
  }
  return undefined
}

/** Usable numbers from one `TokenUsage` report. */
function usageOf(report) {
  const value = report !== null && typeof report === 'object' ? report : {}
  const number = name => (typeof value[name] === 'number' && Number.isFinite(value[name]) ? value[name] : 0)
  return {
    input: number('inputTokens'),
    output: number('outputTokens'),
    cacheRead: number('cacheReadTokens'),
    cacheWrite: number('cacheWriteTokens'),
    reasoning: number('reasoningTokens'),
  }
}

/** Cost of one usage record against one rate, in the table's currency. */
function costOf(usage, rate) {
  if (rate === undefined) return 0
  return (usage.input * rate.input
    + usage.output * rate.output
    + usage.cacheRead * rate.cacheRead
    + usage.cacheWrite * rate.cacheWrite) / PRICE_UNIT
}

/** One accumulator row. */
function emptyRow() {
  return {
    requests: 0,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 0,
    cost: 0,
    unpricedRequests: 0,
  }
}

/** Add one usage record into a row. */
function addTo(row, usage, rate) {
  row.requests += 1
  row.input += usage.input
  row.output += usage.output
  row.cacheRead += usage.cacheRead
  row.cacheWrite += usage.cacheWrite
  row.reasoning += usage.reasoning
  if (rate === undefined) row.unpricedRequests += 1
  else row.cost += costOf(usage, rate)
}

/** Total tokens, matching how the stats tab counts a prompt plus its output. */
function totalTokens(row) {
  return row.input + row.output + row.cacheRead + row.cacheWrite
}

/** Round a money value to four decimals. */
function money(value) {
  return Math.round(value * 10_000) / 10_000
}

/**
 * Fold one live session's events inside the window.
 * @param {object} session live Session.
 * @param {number} since epoch milliseconds.
 * @param {Record<string, Record<string, number>>} prices model price map.
 * @returns {{byModel: Map<string, object>, toolCalls: number, turns: number}} session aggregate.
 */
function foldSession(session, since, prices) {
  const byModel = new Map()
  let toolCalls = 0
  let turns = 0
  let events = []
  try {
    events = typeof session.snapshotEvents === 'function'
      ? session.snapshotEvents()
      : (typeof session.ownEvents === 'function' ? session.ownEvents() : [])
  } catch {
    events = []
  }
  for (const event of events) {
    if (event === null || typeof event !== 'object') continue
    if (typeof event.time === 'number' && event.time < since) continue
    if (event.type === 'tool/call') {
      toolCalls += 1
      continue
    }
    if (event.type === 'turn/start') {
      turns += 1
      continue
    }
    if (event.type !== 'assistant/message') continue
    const data = event.data !== null && typeof event.data === 'object' ? event.data : {}
    const usage = usageOf(data.usage)
    const source = data.message !== null && typeof data.message === 'object' ? data.message.source : undefined
    const provider = typeof source?.provider === 'string' ? source.provider : 'unknown'
    const model = typeof source?.model === 'string' ? source.model : 'unknown'
    const key = `${provider}/${model}`
    const row = byModel.get(key) ?? { provider, model, ...emptyRow() }
    addTo(row, usage, priceOf(prices, provider, model))
    byModel.set(key, row)
  }
  return { byModel, toolCalls, turns }
}

/** Shape one accumulator row for the tool result. */
function rowView(row) {
  return {
    requests: row.requests,
    input: row.input,
    output: row.output,
    cacheRead: row.cacheRead,
    cacheWrite: row.cacheWrite,
    reasoning: row.reasoning,
    cost: money(row.cost),
    unpriced: row.unpricedRequests,
  }
}

/** Local calendar day key (`YYYY-MM-DD`) for one epoch millisecond. */
function dayKey(ms) {
  const date = new Date(ms)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/** Monday-anchored week key for one epoch millisecond. */
function weekKey(ms) {
  const date = new Date(ms)
  const offset = (date.getDay() + 6) % 7
  return dayKey(new Date(date.getFullYear(), date.getMonth(), date.getDate() - offset).getTime())
}

/** Sessions root; DSH_SESSIONS_DIR overrides it. */
function resolveSessionsRoot() {
  const explicit = process.env.DSH_SESSIONS_DIR
  if (explicit !== undefined && explicit !== '') return path.resolve(explicit)
  return path.join(resolveHome(), 'sessions')
}

/** Every persisted session log below one root. */
async function listSessionFiles(root) {
  const files = []
  const walk = async directory => {
    let entries
    try {
      entries = await fsp.readdir(directory, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const target = path.join(directory, entry.name)
      if (entry.isDirectory()) await walk(target)
      else if (entry.name.endsWith('.jsonl.zstd') || entry.name.endsWith('.jsonl')) files.push(target)
    }
  }
  await walk(root)
  return files
}

/** Per-file decoded cache, keyed by size+mtime so repeated reports stay cheap. */
const fileCache = new Map()

/**
 * Decode one persisted session log into per-day, per-model token rows.
 * Prices are applied later, so editing the price table never needs a re-decode.
 * @param {string} file absolute log path.
 * @returns {Promise<Array<{day: string, provider: string, model: string, requests: number,
 *   input: number, output: number, cacheRead: number, cacheWrite: number, reasoning: number}>>} rows.
 */
async function decodeSessionFile(file) {
  const stat = await fsp.stat(file)
  const signature = `${stat.size}:${stat.mtimeMs}`
  const cached = fileCache.get(file)
  if (cached !== undefined && cached.signature === signature) return cached.rows
  const raw = await fsp.readFile(file)
  const text = file.endsWith('.jsonl') ? raw.toString('utf8') : await decodeAllFrames(raw)
  const buckets = new Map()
  for (const line of text.split('\n')) {
    if (line === '') continue
    let record
    try {
      record = JSON.parse(line)
    } catch {
      continue
    }
    if (record?.type !== 'assistant/message') continue
    const time = typeof record.time === 'number' ? record.time : undefined
    if (time === undefined) continue
    const data = record.data !== null && typeof record.data === 'object' ? record.data : {}
    const usage = usageOf(data.usage)
    const source = data.message !== null && typeof data.message === 'object' ? data.message.source : undefined
    const provider = typeof source?.provider === 'string' ? source.provider : 'unknown'
    const model = typeof source?.model === 'string' ? source.model : 'unknown'
    const day = dayKey(time)
    const key = `${day}\u0000${provider}/${model}`
    const row = buckets.get(key) ?? {
      day,
      provider,
      model,
      requests: 0,
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: 0,
    }
    row.requests += 1
    row.input += usage.input
    row.output += usage.output
    row.cacheRead += usage.cacheRead
    row.cacheWrite += usage.cacheWrite
    row.reasoning += usage.reasoning
    buckets.set(key, row)
  }
  const rows = [...buckets.values()]
  fileCache.set(file, { signature, rows })
  return rows
}

/**
 * Scan every persisted session log and aggregate usage into day or week
 * buckets. Exported so a maintenance script can reuse the exact fold.
 * @param {{days?: number, unit?: 'day'|'week', sinceMs?: number}} [options]
 * @returns {Promise<{unit: string, root: string, files: number, buckets: Array<Record<string, unknown>>, totals: Record<string, number>, currency: string, unpriced: number}>}
 */
export async function scanUsage(options = {}) {
  const unit = options.unit === 'week' ? 'week' : 'day'
  const days = Number.isFinite(options.days) && options.days > 0 ? options.days : 30
  const now = new Date()
  // Local midnight of the first day inside the window, so a 1-day report means today only.
  const windowStart = options.sinceMs ?? new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1)).getTime()
  const prices = await loadPrices()
  const root = resolveSessionsRoot()
  const files = await listSessionFiles(root)
  const buckets = new Map()
  const totals = emptyRow()
  const byModel = new Map()
  let scanned = 0
  for (const file of files) {
    let stat
    try {
      stat = await fsp.stat(file)
    } catch {
      continue
    }
    // Logs are append-only: a file untouched since the window holds nothing in it.
    if (stat.mtimeMs < windowStart - 86_400_000) continue
    let rows = []
    try {
      rows = await decodeSessionFile(file)
    } catch (error) {
      console.warn(`[insights] skipping ${file}: ${error?.message ?? error}`)
      continue
    }
    scanned += 1
    for (const row of rows) {
      const stamp = Date.parse(`${row.day}T00:00:00`)
      if (Number.isFinite(stamp) && stamp < windowStart) continue
      const key = unit === 'week' ? weekKey(stamp) : row.day
      const bucket = buckets.get(key) ?? emptyRow()
      const rate = priceOf(prices.models, row.provider, row.model)
      const cost = rate === undefined ? 0 : costOf(row, rate)
      const unpriced = rate === undefined ? row.requests : 0
      const modelKey = `${row.provider}/${row.model}`
      const modelRow = byModel.get(modelKey) ?? { provider: row.provider, model: row.model, tokens: 0, requests: 0, cost: 0 }
      modelRow.tokens += row.input + row.output + row.cacheRead + row.cacheWrite
      modelRow.requests += row.requests
      modelRow.cost += cost
      byModel.set(modelKey, modelRow)
      bucket.requests += row.requests
      bucket.input += row.input
      bucket.output += row.output
      bucket.cacheRead += row.cacheRead
      bucket.cacheWrite += row.cacheWrite
      bucket.reasoning += row.reasoning
      bucket.cost += cost
      bucket.unpricedRequests += unpriced
      totals.requests += row.requests
      totals.input += row.input
      totals.output += row.output
      totals.cacheRead += row.cacheRead
      totals.cacheWrite += row.cacheWrite
      totals.reasoning += row.reasoning
      totals.cost += cost
      totals.unpricedRequests += unpriced
      buckets.set(key, bucket)
    }
  }
  const ordered = [...buckets.entries()]
    .sort((left, right) => (left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0))
    .map(([key, row]) => ({
      key,
      requests: row.requests,
      input: row.input,
      output: row.output,
      cacheRead: row.cacheRead,
      cacheWrite: row.cacheWrite,
      tokens: totalTokens(row),
      cost: money(row.cost),
      unpriced: row.unpricedRequests,
    }))
  return {
    unit,
    root,
    files: scanned,
    buckets: ordered,
    totals: {
      requests: totals.requests,
      input: totals.input,
      output: totals.output,
      cacheRead: totals.cacheRead,
      cacheWrite: totals.cacheWrite,
      tokens: totalTokens(totals),
      cost: money(totals.cost),
    },
    models: [...byModel.values()]
      .sort((left, right) => right.tokens - left.tokens)
      .slice(0, 8),
    currency: prices.currency,
    unpriced: totals.unpricedRequests,
  }
}

/** Unicode sparkline of one numeric series. */
function sparkline(values) {
  const ramp = '▁▂▃▄▅▆▇█'
  const max = Math.max(...values, 0)
  if (max <= 0) return ''
  return values.map(value => ramp[Math.min(ramp.length - 1, Math.round((value / max) * (ramp.length - 1)))]).join('')
}

/** Human token count. */
function compact(value) {
  if (value >= 1e9) return `${Math.round(value / 1e8) / 10}B`
  if (value >= 1e6) return `${Math.round(value / 1e5) / 10}M`
  if (value >= 1e3) return `${Math.round(value / 100) / 10}K`
  return String(value)
}

export async function apply(ctx) {
  /** Resolve the sessions this report covers. */
  const collect = (args, exec) => {
    const hours = typeof args?.hours === 'number' && Number.isFinite(args.hours) && args.hours > 0
      ? Math.min(args.hours, 24 * 365)
      : DEFAULT_HOURS
    const since = Date.now() - hours * 3600 * 1000
    const currentOnly = args?.scope === 'current' && exec?.agent !== undefined
    let sessions = []
    try {
      sessions = ctx.sessions.list()
    } catch {
      sessions = []
    }
    if (currentOnly) sessions = sessions.filter(session => session.id === exec.agent.id)
    return { hours, since, sessions }
  }

  ctx.tools.register({
    name: 'usage_report',
    description: 'Report token usage and estimated cost for live sessions in a time window, folded from durable session events. Prices come from a user-owned JSON table, so a model without a price is reported as unpriced instead of costing zero. Use it when the user asks how much was used or spent, which model dominates, or which sessions are expensive.',
    parameters: {
      type: 'object',
      properties: {
        hours: {
          type: 'integer',
          description: 'Window length in hours; default 24. Maximum 8760.',
        },
        scope: {
          type: 'string',
          enum: ['all', 'current'],
          description: 'all (default) covers every live session; current covers only the calling session.',
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          windowHours: { type: 'integer' },
          sessions: { type: 'integer' },
          turns: { type: 'integer' },
          requests: { type: 'integer' },
          toolCalls: { type: 'integer' },
          input: { type: 'integer' },
          output: { type: 'integer' },
          cacheRead: { type: 'integer' },
          cacheWrite: { type: 'integer' },
          reasoning: { type: 'integer' },
          cost: { type: 'number' },
          currency: { type: 'string' },
          unpricedRequests: { type: 'integer' },
          priceFile: { type: 'string' },
          byModel: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                provider: { type: 'string' },
                model: { type: 'string' },
                requests: { type: 'integer' },
                input: { type: 'integer' },
                output: { type: 'integer' },
                cacheRead: { type: 'integer' },
                cacheWrite: { type: 'integer' },
                reasoning: { type: 'integer' },
                cost: { type: 'number' },
                unpriced: { type: 'integer' },
              },
              required: ['provider', 'model', 'requests', 'input', 'output', 'cacheRead', 'cacheWrite', 'reasoning', 'cost', 'unpriced'],
              additionalProperties: false,
            },
          },
          topSessions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                cwd: { type: 'string' },
                requests: { type: 'integer' },
                input: { type: 'integer' },
                output: { type: 'integer' },
                cost: { type: 'number' },
              },
              required: ['id', 'cwd', 'requests', 'input', 'output', 'cost'],
              additionalProperties: false,
            },
          },
        },
        required: ['windowHours', 'sessions', 'turns', 'requests', 'toolCalls', 'input', 'output', 'cacheRead', 'cacheWrite', 'reasoning', 'cost', 'currency', 'unpricedRequests', 'priceFile', 'byModel', 'topSessions'],
        additionalProperties: false,
      },
      render: (_args, value) => [{
        type: 'text',
        text: [
          `Last ${value.windowHours}h across ${value.sessions} session(s): ${value.requests} model request(s), ${value.turns} turn(s), ${value.toolCalls} tool call(s).`,
          `Tokens — input ${value.input}, output ${value.output}, cache read ${value.cacheRead}, cache write ${value.cacheWrite}.`,
          value.unpricedRequests === 0
            ? `Estimated cost ${value.cost} ${value.currency}.`
            : `Estimated cost ${value.cost} ${value.currency}; ${value.unpricedRequests} request(s) had no configured price (${value.priceFile}).`,
        ].join('\n'),
      }],
    },
    async execute(args, exec) {
      const { hours, since, sessions } = collect(args, exec)
      const prices = await loadPrices()
      const byModel = new Map()
      const perSession = []
      const totals = { ...emptyRow(), turns: 0, toolCalls: 0 }
      for (const session of sessions) {
        const folded = foldSession(session, since, prices.models)
        if (folded.byModel.size === 0) continue
        const sessionRow = { id: String(session.id), cwd: typeof session.header?.cwd === 'string' ? session.header.cwd : '', ...emptyRow() }
        for (const [key, row] of folded.byModel) {
          const target = byModel.get(key) ?? { provider: row.provider, model: row.model, ...emptyRow() }
          for (const field of ['requests', 'input', 'output', 'cacheRead', 'cacheWrite', 'reasoning', 'cost', 'unpricedRequests']) {
            target[field] += row[field]
            sessionRow[field] += row[field]
          }
          byModel.set(key, target)
        }
        for (const field of ['requests', 'input', 'output', 'cacheRead', 'cacheWrite', 'reasoning', 'cost', 'unpricedRequests']) {
          totals[field] += sessionRow[field]
        }
        totals.turns += folded.turns
        totals.toolCalls += folded.toolCalls
        perSession.push(sessionRow)
      }
      const modelRows = [...byModel.values()]
        .sort((left, right) => totalTokens(right) - totalTokens(left))
        .slice(0, TOP_N)
        .map(row => ({ provider: row.provider, model: row.model, ...rowView(row) }))
      const sessionRows = perSession
        .sort((left, right) => totalTokens(right) - totalTokens(left))
        .slice(0, TOP_N)
        .map(row => ({
          id: row.id,
          cwd: row.cwd,
          requests: row.requests,
          input: row.input,
          output: row.output,
          cost: money(row.cost),
        }))
      return {
        windowHours: hours,
        sessions: perSession.length,
        turns: totals.turns,
        requests: totals.requests,
        toolCalls: totals.toolCalls,
        input: totals.input,
        output: totals.output,
        cacheRead: totals.cacheRead,
        cacheWrite: totals.cacheWrite,
        reasoning: totals.reasoning,
        cost: money(totals.cost),
        currency: prices.currency,
        unpricedRequests: totals.unpricedRequests,
        priceFile: prices.file,
        byModel: modelRows,
        topSessions: sessionRows,
      }
    },
    presentCall: args => ({
      card: 'generic',
      title: 'Usage report',
      kind: 'other',
      rawInput: { hours: args?.hours, scope: args?.scope },
    }),
  })

  ctx.tools.register({
    name: 'usage_trend',
    description: 'Scan every persisted session log on this machine and report cross-day usage: model tokens and estimated cost per day or per Monday-anchored week, with a sparkline. Unlike usage_report it covers closed sessions too, because it reads the on-disk logs. Use it for trends, "which day was expensive", or weekly totals.',
    parameters: {
      type: 'object',
      properties: {
        days: { type: 'integer', description: 'Window length in days; default 30.' },
        unit: {
          type: 'string',
          enum: ['day', 'week'],
          description: 'day (default) buckets by local calendar day; week buckets by Monday.',
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          unit: { type: 'string', enum: ['day', 'week'] },
          root: { type: 'string' },
          files: { type: 'integer' },
          currency: { type: 'string' },
          unpriced: { type: 'integer' },
          buckets: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                key: { type: 'string' },
                requests: { type: 'integer' },
                input: { type: 'integer' },
                output: { type: 'integer' },
                cacheRead: { type: 'integer' },
                cacheWrite: { type: 'integer' },
                tokens: { type: 'integer' },
                cost: { type: 'number' },
                unpriced: { type: 'integer' },
              },
              required: ['key', 'requests', 'input', 'output', 'cacheRead', 'cacheWrite', 'tokens', 'cost', 'unpriced'],
              additionalProperties: false,
            },
          },
          totals: {
            type: 'object',
            properties: {
              requests: { type: 'integer' },
              input: { type: 'integer' },
              output: { type: 'integer' },
              cacheRead: { type: 'integer' },
              cacheWrite: { type: 'integer' },
              tokens: { type: 'integer' },
              cost: { type: 'number' },
            },
            required: ['requests', 'input', 'output', 'cacheRead', 'cacheWrite', 'tokens', 'cost'],
            additionalProperties: false,
          },
        },
        required: ['unit', 'root', 'files', 'currency', 'unpriced', 'buckets', 'totals'],
        additionalProperties: false,
      },
      render: (_args, value) => {
        const line = sparkline(value.buckets.map(bucket => bucket.tokens))
        const busiest = [...value.buckets].sort((left, right) => right.tokens - left.tokens).slice(0, 3)
        return [{
          type: 'text',
          text: [
            `${value.buckets.length} ${value.unit}(s) from ${value.files} session log(s) under ${value.root}.`,
            line === '' ? 'No usage in the window.' : `Tokens per ${value.unit}: ${line}`,
            `Totals — ${value.totals.requests} request(s), ${compact(value.totals.input)} input, ${compact(value.totals.output)} output, ${compact(value.totals.cacheRead)} cache read.`,
            value.unpriced === 0
              ? `Estimated cost ${value.totals.cost} ${value.currency}.`
              : `Estimated cost ${value.totals.cost} ${value.currency}; ${value.unpriced} request(s) unpriced.`,
            busiest.length === 0 ? '' : `Busiest: ${busiest.map(row => `${row.key} ${compact(row.tokens)}`).join(', ')}.`,
          ].filter(part => part !== '').join('\n'),
        }]
      },
    },
    async execute(args) {
      const days = typeof args?.days === 'number' && Number.isFinite(args.days) && args.days > 0
        ? Math.min(args.days, 3650)
        : 30
      const unit = args?.unit === 'week' ? 'week' : 'day'
      const scanned = await scanUsage({ days, unit })
      return {
        unit: scanned.unit,
        root: scanned.root,
        files: scanned.files,
        currency: scanned.currency,
        unpriced: scanned.unpriced,
        buckets: scanned.buckets,
        totals: scanned.totals,
      }
    },
    presentCall: args => ({
      card: 'generic',
      title: 'Usage trend',
      kind: 'search',
      rawInput: { days: args?.days, unit: args?.unit },
    }),
  })

  // The Settings page reads the same fold through one JSON route.
  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], scope => {
      scope.webServer.register({
        kind: 'exact',
        path: '/dsh-insights/trend',
        resource: async request => {
          const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
          if (request.method !== 'GET' && request.method !== 'HEAD') {
            return new Response(JSON.stringify({ error: 'method not allowed' }), { status: 405, headers })
          }
          try {
            const url = new URL(request.url, 'http://localhost')
            const requested = Number(url.searchParams.get('days'))
            const days = Number.isFinite(requested) && requested > 0 ? Math.min(requested, 3650) : 30
            const daily = await scanUsage({ days, unit: 'day' })
            const weekly = await scanUsage({ days: 3650, unit: 'week' })
            return new Response(JSON.stringify({ daily, weekly, generatedAt: Date.now() }), { headers })
          } catch (error) {
            console.warn(`[insights] trend route failed: ${error?.message ?? error}`)
            return new Response(JSON.stringify({ error: String(error?.message ?? error) }), { status: 500, headers })
          }
        },
      })
    })
  }
}
