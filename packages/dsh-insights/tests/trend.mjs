/**
 * Offline harness for the persisted-history scan and its day/week fold.
 * Run with `node tests/trend.mjs`.
 */

import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import assert from 'node:assert/strict'

const temporary = await mkdtemp(path.join(os.tmpdir(), 'dsh-trend-test-'))
const sessionsRoot = path.join(temporary, 'sessions')
const priceFile = path.join(temporary, 'prices.json')
process.env.DSH_SESSIONS_DIR = sessionsRoot
process.env.DSH_USAGE_PRICES = priceFile

await writeFile(priceFile, JSON.stringify({
  currency: 'CNY',
  models: { 'p/history-model': { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 0 } },
}), 'utf8')

const DAY = 86_400_000
const today = new Date()
const dayStart = (offset) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset, 12, 0, 0).getTime()

/** One assistant/message record with usage. */
function message(time, input, output, cacheRead = 0) {
  return {
    type: 'assistant/message',
    seq: 1,
    time,
    data: {
      message: { source: { provider: 'p', model: 'history-model' } },
      usage: { inputTokens: input, outputTokens: output, cacheReadTokens: cacheRead },
    },
  }
}

/** Write one compressed session log. */
async function writeSession(id, records) {
  const directory = path.join(sessionsRoot, '--workspace--', id)
  await mkdir(directory, { recursive: true })
  const body = `${records.map(record => JSON.stringify(record)).join('\n')}\n`
  await writeFile(path.join(directory, 'session.v4.jsonl.zstd'), zlib.zstdCompressSync(Buffer.from(body, 'utf8')))
}

await writeSession('session-a', [
  { type: 'turn/start', seq: 0, time: dayStart(0), data: { turn: 1 } },
  message(dayStart(0), 1_000_000, 100_000),
  { type: 'tool/call', seq: 2, time: dayStart(0), data: { name: 'read' } },
])
await writeSession('session-b', [
  message(dayStart(1), 2_000_000, 200_000, 1_000_000),
  message(dayStart(2), 500_000, 50_000),
])
// An uncompressed older log proves both encodings are read.
await mkdir(path.join(sessionsRoot, '--workspace--', 'session-c'), { recursive: true })
await writeFile(
  path.join(sessionsRoot, '--workspace--', 'session-c', 'session.v4.jsonl'),
  `${JSON.stringify(message(dayStart(3), 10_000, 1_000))}\n`,
  'utf8',
)

const { scanUsage } = await import('../index.js')

// 1. Daily fold across three logs and two encodings.
const daily = await scanUsage({ days: 30, unit: 'day' })
assert.equal(daily.files, 3, 'every session log is scanned')
assert.equal(daily.buckets.length, 4, 'four distinct days')
assert.deepEqual(daily.buckets.map(bucket => bucket.key), daily.buckets.map(bucket => bucket.key).slice().sort())
assert.equal(daily.totals.requests, 4)
assert.equal(daily.totals.input, 3_510_000)
assert.equal(daily.totals.output, 351_000)
assert.equal(daily.totals.cacheRead, 1_000_000)
assert.equal(daily.totals.tokens, 3_510_000 + 351_000 + 1_000_000)
assert.equal(daily.unpriced, 0)

// 2. Cost: 3.51M input @1 + 0.351M output @2 + 1M cacheRead @0.1, per million.
const expected = (3_510_000 * 1 + 351_000 * 2 + 1_000_000 * 0.1) / 1_000_000
assert.equal(daily.totals.cost, Math.round(expected * 10_000) / 10_000)

// 3. The window drops older buckets: only today survives a 1-day window.
const recent = await scanUsage({ days: 1, unit: 'day' })
assert.equal(recent.buckets.length, 1)
assert.equal(recent.buckets[0].requests, 1)

// 4. Weekly fold collapses days into Monday-anchored keys and keeps totals.
const weekly = await scanUsage({ days: 30, unit: 'week' })
assert.ok(weekly.buckets.length >= 1 && weekly.buckets.length <= 4)
assert.equal(weekly.totals.tokens, daily.totals.tokens)
for (const bucket of weekly.buckets) {
  assert.equal(new Date(`${bucket.key}T00:00:00`).getDay(), 1, 'week buckets start on Monday')
}

// 5. A second scan reuses the decoded cache instead of re-reading the logs.
await writeFile(priceFile, JSON.stringify({ currency: 'CNY', models: {} }), 'utf8')
const cached = await scanUsage({ days: 30, unit: 'day' })
assert.equal(cached.totals.tokens, daily.totals.tokens, 'cached rows still fold')
assert.equal(cached.unpriced, 4, 'a cleared price table reports unpriced requests')

// 6. A log appended as several zstd frames is read completely.
// Node's one-shot zstd decode stops after the first frame; a persisted log is a
// concatenation of frames, so the scanner must stitch them.
const beforeAppend = await scanUsage({ days: 30, unit: 'day' })
const framePayloads = [
  { inputTokens: 100, outputTokens: 10 },
  { inputTokens: 200, outputTokens: 20 },
].map(usage => Buffer.from(`${JSON.stringify({
  type: 'assistant/message',
  seq: 1,
  time: dayStart(0),
  data: { message: { source: { provider: 'p', model: 'history-model' } }, usage },
})}\n`, 'utf8'))
const multiDirectory = path.join(sessionsRoot, '--workspace--', 'session-d')
await mkdir(multiDirectory, { recursive: true })
await writeFile(
  path.join(multiDirectory, 'session.v4.jsonl.zstd'),
  Buffer.concat(framePayloads.map(payload => zlib.zstdCompressSync(payload))),
)
const afterAppend = await scanUsage({ days: 30, unit: 'day' })
assert.equal(afterAppend.totals.requests, beforeAppend.totals.requests + 2, 'both frames are counted')
assert.equal(afterAppend.totals.input, beforeAppend.totals.input + 300)
assert.equal(afterAppend.totals.output, beforeAppend.totals.output + 30)
assert.equal(afterAppend.files, beforeAppend.files + 1)

// 7. The Settings page route serves the same fold as JSON.
const routes = []
const tools = new Map()
const { apply } = await import('../index.js')
apply({
  tools: { register: definition => { tools.set(definition.name, definition); return () => {} } },
  inject: (deps, callback) => {
    if (!deps.includes('webServer')) return () => {}
    callback({ webServer: { register: route => { routes.push(route); return () => {} } } })
    return () => {}
  },
})
assert.ok(tools.has('usage_report') && tools.has('usage_trend'), 'both tools register')
const trendRoute = routes.find(route => route.path === '/dsh-insights/trend')
assert.ok(trendRoute?.resource, 'the trend route registers')
const trendResponse = await trendRoute.resource(new Request('http://local/dsh-insights/trend?days=30'))
assert.equal(trendResponse.status, 200)
const trendBody = await trendResponse.json()
assert.ok(Array.isArray(trendBody.daily.buckets) && trendBody.daily.buckets.length >= 1)
assert.ok(Array.isArray(trendBody.weekly.buckets) && trendBody.weekly.buckets.length >= 1)
assert.ok(Array.isArray(trendBody.daily.models), 'the route carries the model breakdown')
assert.equal((await trendRoute.resource(new Request('http://local/dsh-insights/trend', { method: 'POST' }))).status, 405)

await rm(temporary, { recursive: true, force: true })
console.log('usage trend harness: all assertions passed')
