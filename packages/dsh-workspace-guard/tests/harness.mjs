/**
 * Offline harness for guarded workspace creation. Run with `node tests/harness.mjs`.
 */

import { mkdtemp, stat, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

process.env.DSH_WORKSPACE_APPROVAL_TIMEOUT_MS = '900'
const { apply } = await import('../index.js')

/** Mount with fake tools and web server. */
function mount() {
  const tools = new Map()
  const routes = []
  const ctx = {
    tools: { register: definition => { tools.set(definition.name, definition); return () => tools.delete(definition.name) } },
    inject: (deps, callback) => {
      if (!deps.includes('webServer')) return () => {}
      callback({ webServer: { register: route => { routes.push(route); return () => {} } } })
      return () => {}
    },
  }
  apply(ctx)
  return {
    tools,
    pending: routes.find(route => route.path === '/dsh-workspace/pending'),
    decide: routes.find(route => route.path === '/dsh-workspace/decide'),
  }
}

/** POST one decision. */
async function decide(box, body) {
  const response = { statusCode: 0, setHeader() {}, end(value) { this.body = value } }
  const request = { method: 'POST', async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)) } }
  await box.decide.handler(request, response)
  return { status: response.statusCode, body: JSON.parse(response.body) }
}

const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-ws-guard-'))
const box = mount()

// 1. Nothing is pending before a request.
assert.deepEqual(await box.tools.get('workspace_status').execute({}, {}), { pending: null })
assert.equal((await (await box.pending.resource(new Request('http://local/dsh-workspace/pending'))).json()).pending, null)

// 2. A create call parks a request and waits; approval creates the directory.
const target = path.join(root, 'approved-space')
const creating = box.tools.get('workspace_create').execute({ path: target, reason: '需要一个放构建产物的目录' }, {})
let pending = null
for (let attempt = 0; attempt < 40 && pending === null; attempt += 1) {
  await new Promise(resolve => setTimeout(resolve, 10))
  pending = (await (await box.pending.resource(new Request('http://local/dsh-workspace/pending'))).json()).pending
}
assert.ok(pending, 'the host exposes the pending request')
assert.equal(pending.path, target)
assert.equal(pending.reason, '需要一个放构建产物的目录')
await assert.rejects(() => stat(target), 'nothing is created before the answer')

// 3. A second request while one is pending is rejected.
await assert.rejects(() => box.tools.get('workspace_create').execute({ path: path.join(root, 'second') }, {}), /已经有一个工作区请求/)

// 4. Approving creates exactly the requested directory.
assert.equal((await decide(box, { id: pending.id, allow: true })).body.ok, true)
const created = await creating
assert.deepEqual(created, { created: true, path: target, reason: 'approved', detail: '用户已批准，目录已创建。' })
assert.equal((await stat(target)).isDirectory(), true)

// 5. Denying leaves the filesystem untouched and reports it.
const deniedTarget = path.join(root, 'denied-space')
const denying = box.tools.get('workspace_create').execute({ path: deniedTarget }, {})
let deniedPending = null
for (let attempt = 0; attempt < 40 && deniedPending === null; attempt += 1) {
  await new Promise(resolve => setTimeout(resolve, 10))
  deniedPending = (await (await box.pending.resource(new Request('http://local/dsh-workspace/pending'))).json()).pending
}
assert.ok(deniedPending)
assert.equal((await decide(box, { id: deniedPending.id, allow: false })).body.ok, true)
const refused = await denying
assert.equal(refused.created, false)
assert.equal(refused.reason, 'denied')
await assert.rejects(() => stat(deniedTarget), 'denial creates nothing')

// 6. A stale id is refused.
assert.equal((await decide(box, { id: 'not-a-request', allow: true })).status, 400)
assert.equal((await decide(box, {})).status, 400)

// 7. An existing directory is reported without asking anyone.
const existing = path.join(root, 'already-there')
await (await import('node:fs/promises')).mkdir(existing, { recursive: true })
const noAsk = await box.tools.get('workspace_create').execute({ path: existing }, {})
assert.equal(noAsk.created, false)
assert.equal(noAsk.reason, 'exists')
assert.equal((await (await box.pending.resource(new Request('http://local/dsh-workspace/pending'))).json()).pending, null)

// 8. An unanswered request times out as a denial.
const timeoutTarget = path.join(root, 'timeout-space')
const timingOut = await box.tools.get('workspace_create').execute({ path: timeoutTarget }, {})
assert.equal(timingOut.created, false)
assert.equal(timingOut.reason, 'denied')

// 9. Method guards.
assert.equal((await box.pending.resource(new Request('http://local/dsh-workspace/pending', { method: 'POST' }))).status, 405)
const notPost = { method: 'GET' }
const guardResponse = { statusCode: 0, setHeader() {}, end(value) { this.body = value } }
await box.decide.handler(notPost, guardResponse)
assert.equal(guardResponse.statusCode, 405)

await rm(root, { recursive: true, force: true })
console.log('workspace-guard harness: all assertions passed')
