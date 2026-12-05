/**
 * Offline harness for the memory plugin: no Harness process, a fake Cordis
 * context. Run with `node tests/harness.mjs` after editing index.js.
 * Exits non-zero on the first failed assertion.
 */

import { mkdtemp, readFile, writeFile, rm, mkdir } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const temporary = await mkdtemp(path.join(os.tmpdir(), 'dsh-memory-test-'))
const storeFile = path.join(temporary, 'memory.json')
process.env.DSH_MEMORY_FILE = storeFile

const { apply } = await import('../index.js')

/** Reply the fake model returns; tests set it before each turn. */
let nextReply = '{"facts":[]}'

/** Wait until `predicate` holds, or fail after `timeoutMs`. */
async function waitUntil(predicate, label, timeoutMs = 5000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (await predicate()) return
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw new Error(`timed out waiting for ${label}`)
}

/**
 * Minimal Cordis stand-in: records tools, the recall section, event listeners,
 * and every fake model call.
 * @param {Record<string, object>} sessions session lookup table.
 */
function harness(sessions) {
  const tools = new Map()
  const listeners = new Map()
  const calls = []
  const routes = []
  let section
  const ctx = {
    tools: { register: (definition) => { tools.set(definition.name, definition); return () => tools.delete(definition.name) } },
    systemPrompt: { section: (value) => { section = value; return () => { section = undefined } } },
    sessions: {
      get: id => sessions[id],
      list: () => Object.values(sessions),
    },
    inject: (deps, callback) => {
      if (!deps.includes('webServer')) return () => {}
      callback({ webServer: { register: route => { routes.push(route); return () => {} } } })
      return () => {}
    },
    get: (name) => (name === 'agentDefaultModel'
      ? { currentSelection: () => ({ provider: 'fake-provider', model: 'fake-model' }) }
      : undefined),
    on: (name, handler) => {
      const list = listeners.get(name) ?? []
      list.push(handler)
      listeners.set(name, list)
      return () => listeners.set(name, list.filter(item => item !== handler))
    },
    llm: {
      prepareCall: async (config) => ({
        config: { provider: config.provider, model: config.model },
        stream: async function* (options) {
          calls.push({ config, options })
          yield { type: 'text-delta', index: 0, text: nextReply }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }),
    },
  }
  return {
    ctx,
    tools,
    section: () => section,
    calls,
    routes,
    emit: (name, ...args) => {
      for (const handler of listeners.get(name) ?? []) handler(...args)
    },
  }
}

/** Drive one completed turn into the fake context. */
function emitTurn(box, session, turn, userText, assistantText) {
  box.emit('session/event', session, { type: 'turn/start', data: { turn } })
  box.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: userText }] } })
  box.emit('session/event', session, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: assistantText }] } },
  })
  box.emit('session/event', session, { type: 'turn/end', data: { turn, reason: { kind: 'completed' } } })
}

const sessions = {
  'session-a': {
    id: 'session-a',
    header: { cwd: 'C:\\project-alpha', createdAt: 1 },
    requestHeader: () => ({ config: { provider: 'fake-provider', model: 'fake-model' } }),
  },
  'session-b': {
    id: 'session-b',
    header: { cwd: 'C:\\project-beta', createdAt: 2 },
    requestHeader: () => ({ config: { provider: 'fake-provider', model: 'fake-model' } }),
  },
}

const box = harness(sessions)
await apply(box.ctx, {})
assert.equal(box.tools.size, 4, 'four tools register (save, search, forget, auto)')

const save = box.tools.get('memory_save')
const search = box.tools.get('memory_search')
const forget = box.tools.get('memory_forget')
const auto = box.tools.get('memory_auto')

// 1. Project default scope, then the same text twice must be idempotent.
const first = await save.execute({ text: 'Use PowerShell, not cmd.', tags: ['shell'] }, { agent: { id: 'session-a' } })
assert.equal(first.scope, 'project')
assert.equal(first.action, 'created')
const again = await save.execute({ text: 'Use PowerShell, not cmd.', tags: ['shell'] }, { agent: { id: 'session-a' } })
assert.equal(again.id, first.id, 'duplicate text refreshes the same entry')
assert.equal(again.action, 'updated')

// 2. A global memory and a second project's memory.
await save.execute({ text: 'Answer in Simplified Chinese.', scope: 'global' }, { agent: { id: 'session-b' } })
await save.execute({ text: 'Beta project uses pnpm.', tags: ['pnpm'] }, { agent: { id: 'session-b' } })

// 3. Search ranks by keyword, and an empty query lists everything.
const hit = await search.execute({ query: 'powershell' }, { agent: { id: 'session-a' } })
assert.equal(hit.total, 1)
assert.equal(hit.entries[0].id, first.id)
assert.equal(hit.entries[0].source, 'explicit')
assert.equal((await search.execute({}, {})).total, 3)
assert.equal((await search.execute({ scope: 'global' }, {})).total, 1)

// 4. Recall block: project entries first, only this project plus globals.
const recallA = box.section().text({ scope: { id: 'session-a' } })
assert.match(recallA, /长期记忆/)
assert.match(recallA, /PowerShell/)
assert.match(recallA, /Simplified Chinese/)
assert.doesNotMatch(recallA, /Beta project/, 'another project memory stays out')
const recallB = box.section().text({ scope: { id: 'session-b' } })
assert.match(recallB, /Beta project/)
assert.doesNotMatch(recallB, /PowerShell/, 'project memory is not global')
const recallAnonymous = box.section().text({})
assert.match(recallAnonymous, /Simplified Chinese/, 'anonymous assembly still recalls globals')
assert.doesNotMatch(recallAnonymous, /PowerShell/, 'anonymous assembly has no project')

// 5. Forget removes exactly one entry.
assert.deepEqual(await forget.execute({ id: first.id }, {}), { deleted: true, id: first.id })
assert.deepEqual(await forget.execute({ id: first.id }, {}), { deleted: false, id: first.id })

// 6. Persistence: the file mirrors the cache and is valid JSON.
const persisted = JSON.parse(await readFile(storeFile, 'utf8'))
assert.equal(persisted.version, 1)
assert.equal(persisted.entries.length, 2)

// 7. Plan B is off by default: a completed turn must make no model call.
assert.equal(auto.execute !== undefined, true)
emitTurn(box, sessions['session-b'], 1, '临时任务：改个文件名', '好的，已改。')
await new Promise(resolve => setTimeout(resolve, 150))
assert.equal(box.calls.length, 0, 'no extraction call while the switch is off')

// 8. Enabling the switch persists it and enables extraction on the next turn.
assert.deepEqual(
  { enabled: (await auto.execute({ enabled: true }, {})).enabled },
  { enabled: true },
)
assert.equal(JSON.parse(await readFile(storeFile, 'utf8')).settings.autoExtract, true)
assert.deepEqual(
  { enabled: (await auto.execute({ enabled: false }, {})).enabled },
  { enabled: false },
)
assert.deepEqual(
  { enabled: (await auto.execute({ enabled: true }, {})).enabled },
  { enabled: true },
  'the switch round-trips',
)

nextReply = '{"facts":[{"text":"用户在 Windows 上不使用 cmd。","scope":"project","tags":["shell"]}]}'
emitTurn(box, sessions['session-a'], 2, '以后别用 cmd，用 pwsh。', '收到。')
await waitUntil(() => box.calls.length === 1, 'the extraction model call')
assert.match(box.calls[0].options.system, /long-term memory/, 'extraction prompt is the dedicated one')
assert.equal(box.calls[0].options.messages.length, 1)
assert.equal(box.calls[0].options.sessionId, 'session-a')
await waitUntil(async () => (await search.execute({ query: 'cmd' }, {})).total >= 1, 'the extracted fact to persist')
const extracted = await search.execute({ query: 'cmd' }, {})
const autoEntry = extracted.entries.find(entry => entry.source === 'auto')
assert.ok(autoEntry, 'the extracted fact is tagged as automatic')
assert.equal(autoEntry.scope, 'project')

// 9. An aborted turn and a subagent session never extract.
const before = box.calls.length
box.emit('session/event', sessions['session-b'], { type: 'turn/start', data: { turn: 3 } })
box.emit('session/event', sessions['session-b'], { type: 'user/message', data: { content: [{ type: 'text', text: 'x' }] } })
box.emit('session/event', sessions['session-b'], {
  type: 'turn/end',
  data: { turn: 3, reason: { kind: 'aborted', reason: { kind: 'user' } } },
})
await new Promise(resolve => setTimeout(resolve, 100))
assert.equal(box.calls.length, before, 'an aborted turn is not extracted')
const subagentSession = {
  id: 'session-child',
  header: { cwd: 'C:\\project-alpha', origin: 'subagent' },
  requestHeader: () => ({ config: { provider: 'fake-provider', model: 'fake-model' } }),
}
sessions['session-child'] = subagentSession
emitTurn(box, subagentSession, 1, '探索代码', '看完了。')
await new Promise(resolve => setTimeout(resolve, 100))
assert.equal(box.calls.length, before, 'a subagent turn is not extracted')

// 9c. The settings page routes: list (resource) and mutate (handler).
const listRoute = box.routes.find(entry => entry.path === '/dsh-memory/list')
const mutateRoute = box.routes.find(entry => entry.path === '/dsh-memory/mutate')
assert.ok(listRoute?.resource, 'the list resource route registers')
assert.ok(mutateRoute?.handler, 'the mutation handler route registers')

/** Drive one handler route with a fake Node request and response. */
async function postJson(route, body) {
  const response = {
    statusCode: 0,
    headers: {},
    setHeader(name, value) { this.headers[name] = value },
    end(payload) { this.body = payload },
  }
  const request = {
    method: 'POST',
    async *[Symbol.asyncIterator]() { yield Buffer.from(body) },
  }
  await route.handler(request, response)
  return { status: response.statusCode, body: JSON.parse(response.body) }
}

const listed = await (await listRoute.resource(new Request('http://local/dsh-memory/list'))).json()
assert.ok(Array.isArray(listed.entries) && listed.entries.length >= 1, 'list returns entries')
assert.equal(typeof listed.file, 'string')
const savedFromUi = (await postJson(mutateRoute, JSON.stringify({ op: 'save', text: '从设置页写入的项目记忆', scope: 'project' }))).body
const written = savedFromUi.entries.find(entry => entry.text === '从设置页写入的项目记忆')
assert.ok(written, 'the UI save is stored')
assert.equal(written.scope, 'project', 'a UI project write uses the newest session directory')
assert.equal(written.project, 'c:\\project-beta')
assert.equal((await postJson(mutateRoute, JSON.stringify({ op: 'auto', enabled: true }))).body.autoExtract, true, 'the UI toggles automatic extraction')
assert.equal((await postJson(mutateRoute, 'not json')).status, 400)
assert.equal((await listRoute.resource(new Request('http://local/dsh-memory/list', { method: 'POST' }))).status, 405)

// 10. Legacy adoption: a store absent while `default.json` exists is migrated.
const legacyDirectory = path.join(temporary, 'legacy')
const legacyStore = path.join(legacyDirectory, 'memory.json')
await rm(storeFile, { force: true })
process.env.DSH_MEMORY_FILE = legacyStore
await mkdir(legacyDirectory, { recursive: true })
await writeFile(path.join(legacyDirectory, 'default.json'), JSON.stringify({
  version: 1,
  entries: [{ id: 'legacy-1', text: 'Adopted legacy memory.', scope: 'global', tags: [], createdAt: 1, updatedAt: 1 }],
}), 'utf8')
const second = harness(sessions)
await apply(second.ctx, {})
const adopted = await second.tools.get('memory_search').execute({}, {})
assert.equal(adopted.total, 1)
assert.equal(adopted.entries[0].id, 'legacy-1')
assert.equal((JSON.parse(await readFile(legacyStore, 'utf8'))).entries.length, 1, 'legacy file is copied into the current store')

await rm(temporary, { recursive: true, force: true })
console.log('memory plugin harness: all assertions passed')
