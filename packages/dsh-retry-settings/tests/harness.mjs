/**
 * Offline harness for the retry settings row. Run with `node tests/harness.mjs`.
 */

import assert from 'node:assert/strict'

const { apply } = await import('../index.js')

/** Fake config editor holding one adapter row. */
function makeEditor(row) {
  const state = {
    entry: { options: { id: row.id, name: row.name, config: row.config ?? {} }, fiber: { state: 'active' } },
    inherited: row.inherited ?? {},
    override: row.override ?? row.config ?? {},
    edits: [],
  }
  const editor = {
    configuration: () => [{ entry: state.entry, inherited: state.inherited, override: state.override }],
    edit: async (entry, change) => {
      const next = change(state.entry.options.config ?? {}, state.inherited)
      state.edits.push(next)
      // Mirror the persisted result back into the effective layer.
      state.override = next
    },
  }
  return { editor, state }
}

/** Mount with a provider selection. */
function mount(box, provider) {
  const routes = []
  const ctx = {
    get: name => {
      if (name === 'configEditor') return box.editor
      if (name === 'agentDefaultModel') return { currentSelection: () => (provider === undefined ? undefined : { provider, model: 'x' }) }
      return undefined
    },
    inject: (deps, callback) => {
      if (!deps.includes('webServer')) return () => {}
      callback({ webServer: { register: route => { routes.push(route); return () => {} } } })
      return () => {}
    },
  }
  apply(ctx)
  return {
    get: routes.find(route => route.path === '/dsh-retry/get'),
    set: routes.find(route => route.path === '/dsh-retry/set'),
  }
}

/** Drive the mutation handler. */
async function post(set, body) {
  const response = { statusCode: 0, setHeader() {}, end(payload) { this.body = payload } }
  const request = { method: 'POST', async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)) } }
  await set.handler(request, response)
  return { status: response.statusCode, body: JSON.parse(response.body) }
}

// 1. Nested provider profile (pi-ai): defaults are reported before any policy exists.
const piBox = makeEditor({
  id: 'llm-pi-ai',
  name: '@deepseek-ai/dsh-llm-pi-ai',
  inherited: { providers: { 'opencode-go': { apiKeyEnv: 'OPENCODE_GO_API_KEY' } } },
  override: {},
})
const pi = mount(piBox, 'opencode-go')
const initial = await (await pi.get.resource(new Request('http://local/dsh-retry/get'))).json()
assert.equal(initial.ok, true)
assert.equal(initial.provider, 'opencode-go')
assert.equal(initial.nested, true)
assert.equal(initial.configured, false)
assert.deepEqual(
  { maxRetries: initial.maxRetries, initialDelayMs: initial.initialDelayMs, maxDelayMs: initial.maxDelayMs, jitterRatio: initial.jitterRatio },
  { maxRetries: 5, initialDelayMs: 500, maxDelayMs: 10000, jitterRatio: 0.1 },
)

// 2. Saving writes the nested policy and keeps the rest of the profile.
const saved = await post(pi.set, { maxRetries: 7, initialDelayMs: 1200 })
assert.equal(saved.status, 200)
assert.equal(saved.body.ok, true)
assert.equal(saved.body.maxRetries, 7)
assert.equal(saved.body.initialDelayMs, 1200)
const next = piBox.state.edits[0]
assert.equal(next.providers['opencode-go'].apiKeyEnv, 'OPENCODE_GO_API_KEY', 'sibling profile keys survive')
assert.equal(next.providers['opencode-go'].retryPolicy.mode, 'normal')
assert.equal(next.providers['opencode-go'].retryPolicy.maxRetries, 7)
assert.equal(next.providers['opencode-go'].retryPolicy.backoff.initialDelayMs, 1200)
assert.ok(next.providers['opencode-go'].retryPolicy.backoff.maxDelayMs >= 12000)
assert.ok([undefined, 0.1].includes(next.providers['opencode-go'].retryPolicy.backoff.jitterRatio), 'jitter is left to the schema default')

// 3. A second save reads the first one back.
const again = await post(pi.set, { maxRetries: 3, initialDelayMs: 800 })
assert.equal(again.body.maxRetries, 3)
assert.equal(again.body.initialDelayMs, 800)

// 4. Validation rejects out-of-range input without editing.
const before = piBox.state.edits.length
assert.equal((await post(pi.set, { maxRetries: -1, initialDelayMs: 500 })).status, 400)
assert.equal((await post(pi.set, { maxRetries: 2, initialDelayMs: 10 })).status, 400)
assert.equal((await post(pi.set, { maxRetries: 1.5, initialDelayMs: 500 })).status, 400)
assert.equal(piBox.state.edits.length, before, 'invalid input never reaches the editor')

// 5. A top-level adapter row (deepseek) writes the policy at the root.
const dsBox = makeEditor({
  id: 'llm-deepseek',
  name: '@deepseek-ai/dsh-llm-deepseek-api-key',
  inherited: { apiKeyEnv: 'DEEPSEEK_API_KEY', retryPolicy: { mode: 'normal', retryableCodes: ['RATE_LIMIT'] } },
})
const ds = mount(dsBox, 'deepseek')
const dsInitial = await (await ds.get.resource(new Request('http://local/dsh-retry/get'))).json()
assert.equal(dsInitial.nested, false)
assert.equal(dsInitial.configured, true)
const dsSaved = await post(ds.set, { maxRetries: 9, initialDelayMs: 2000 })
assert.equal(dsSaved.body.ok, true)
const dsNext = dsBox.state.edits[0]
assert.equal(dsNext.retryPolicy.maxRetries, 9)
assert.deepEqual(dsNext.retryPolicy.retryableCodes, ['RATE_LIMIT'], 'eligible codes are preserved')
assert.equal(dsNext.apiKeyEnv, 'DEEPSEEK_API_KEY')

// 6. No adapter row or no provider selection is reported, not thrown.
const missing = mount(makeEditor({ id: 'other', name: '@deepseek-ai/dsh-llm-pi-ai', inherited: {} }), 'opencode-go')
const missingState = await (await missing.get.resource(new Request('http://local/dsh-retry/get'))).json()
assert.equal(missingState.ok, false)
const noProvider = mount(piBox, undefined)
assert.equal((await (await noProvider.get.resource(new Request('http://local/dsh-retry/get'))).json()).ok, false)

// 7. Method guard on the read route.
assert.equal((await pi.get.resource(new Request('http://local/dsh-retry/get', { method: 'POST' }))).status, 405)

console.log('retry-settings harness: all assertions passed')
