/**
 * Offline harness for the usage-insight plugin. Run with
 * `node tests/harness.mjs` after editing index.js.
 */

import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const temporary = await mkdtemp(path.join(os.tmpdir(), 'dsh-insights-test-'))
const priceFile = path.join(temporary, 'prices.json')
process.env.DSH_USAGE_PRICES = priceFile

const { apply } = await import('../index.js')

const now = Date.now()

/** One live-session stand-in with the events the fold reads. */
function session(id, cwd, events) {
  return { id, header: { cwd }, snapshotEvents: () => events }
}

const eventsA = [
  { type: 'turn/start', time: now - 3_600_000, data: { turn: 1 } },
  { type: 'tool/call', time: now - 3_500_000, data: { name: 'read' } },
  {
    type: 'assistant/message',
    time: now - 3_400_000,
    data: {
      message: { source: { provider: 'fake', model: 'priced-model' } },
      usage: { inputTokens: 1_000_000, outputTokens: 500_000, cacheReadTokens: 2_000_000, cacheWriteTokens: 0, reasoningTokens: 100 },
    },
  },
  {
    type: 'assistant/message',
    time: now - 3_300_000,
    data: {
      message: { source: { provider: 'fake', model: 'unpriced-model' } },
      usage: { inputTokens: 10, outputTokens: 20 },
    },
  },
]

const eventsB = [
  // Outside a 1h window: must be excluded from a 1h report.
  {
    type: 'assistant/message',
    time: now - 5 * 3_600_000,
    data: {
      message: { source: { provider: 'fake', model: 'priced-model' } },
      usage: { inputTokens: 99, outputTokens: 99 },
    },
  },
  {
    type: 'assistant/message',
    time: now - 60_000,
    data: {
      message: { source: { provider: 'fake', model: 'priced-model' } },
      usage: { inputTokens: 100, outputTokens: 200 },
    },
  },
]

const sessions = {
  'session-a': session('session-a', 'C:\\alpha', eventsA),
  'session-b': session('session-b', 'C:\\beta', eventsB),
}

const tools = new Map()
const ctx = {
  tools: { register: (definition) => { tools.set(definition.name, definition); return () => tools.delete(definition.name) } },
  sessions: { list: () => Object.values(sessions) },
}

await writeFile(priceFile, JSON.stringify({
  currency: 'CNY',
  models: {
    'fake/priced-model': { input: 1, output: 4, cacheRead: 0.1, cacheWrite: 1 },
  },
}), 'utf8')

await apply(ctx)
const tool = tools.get('usage_report')
assert.ok(tool, 'usage_report registers')

// 1. Full window: both sessions, priced and unpriced requests separated.
const all = await tool.execute({ hours: 24 }, {})
assert.equal(all.sessions, 2)
assert.equal(all.requests, 4)
assert.equal(all.turns, 1)
assert.equal(all.toolCalls, 1)
assert.equal(all.input, 1_000_000 + 10 + 99 + 100)
assert.equal(all.output, 500_000 + 20 + 99 + 200)
assert.equal(all.cacheRead, 2_000_000)
assert.equal(all.reasoning, 100)
assert.equal(all.unpricedRequests, 1)
assert.equal(all.currency, 'CNY')
assert.equal(all.priceFile, priceFile)

// 2. Cost maths, per million tokens, over the three priced requests.
const expectedCost = ((1_000_000 + 99 + 100) * 1
  + (500_000 + 99 + 200) * 4
  + 2_000_000 * 0.1) / 1_000_000
assert.equal(all.cost, Math.round(expectedCost * 10_000) / 10_000)

// 3. Model breakdown ranks by total tokens and keeps the unpriced flag.
const priced = all.byModel.find(row => row.model === 'priced-model')
const unpriced = all.byModel.find(row => row.model === 'unpriced-model')
assert.ok(priced && unpriced)
assert.equal(unpriced.cost, 0)
assert.equal(unpriced.unpriced, 1)
assert.equal(priced.unpriced, 0)

// 4. Window filtering: a 1h report drops the 5h-old event.
const recent = await tool.execute({ hours: 1 }, {})
assert.equal(recent.requests, 3, 'the 5h-old request leaves the window')
assert.equal(recent.topSessions.find(row => row.id === 'session-b').requests, 1)

// 5. Current scope narrows to the calling session.
const current = await tool.execute({ hours: 24, scope: 'current' }, { agent: { id: 'session-a' } })
assert.equal(current.sessions, 1)
assert.equal(current.requests, 2)
assert.ok(current.topSessions.every(row => row.id === 'session-a'))

// 6. A missing price table is created with the skeleton and costs nothing blindly.
const freshFile = path.join(temporary, 'fresh', 'prices.json')
process.env.DSH_USAGE_PRICES = freshFile
const freshTools = new Map()
const freshCtx = {
  tools: { register: (definition) => { freshTools.set(definition.name, definition); return () => {} } },
  sessions: { list: () => Object.values(sessions) },
}
await apply(freshCtx)
const fresh = await freshTools.get('usage_report').execute({ hours: 24 }, {})
assert.ok((await readFile(freshFile, 'utf8')).includes('per 1M tokens'), 'the template is written')
assert.equal(fresh.unpricedRequests, 4, 'an unconfigured table prices nothing')

await rm(temporary, { recursive: true, force: true })
console.log('usage-insight harness: all assertions passed')
