/**
 * Offline harness for the artifacts bar host half. Run with `node tests/harness.mjs`.
 */

import { mkdtemp, mkdir, writeFile, utimes, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const workspace = await mkdtemp(path.join(os.tmpdir(), 'dsh-artifacts-test-'))
await mkdir(path.join(workspace, 'docs', 'deep'), { recursive: true })
await mkdir(path.join(workspace, 'node_modules'), { recursive: true })
await writeFile(path.join(workspace, 'report.docx'), 'x'.repeat(2048))
await writeFile(path.join(workspace, 'chart.png'), 'y'.repeat(100))
await writeFile(path.join(workspace, 'docs', 'deep', 'notes.md'), 'z')
await writeFile(path.join(workspace, 'node_modules', 'ignored.js'), 'ignored')
await writeFile(path.join(workspace, '.hidden'), 'hidden')
// Make report.docx the newest so ordering is deterministic.
const now = Date.now() / 1000
await utimes(path.join(workspace, 'chart.png'), now - 300, now - 300)
await utimes(path.join(workspace, 'docs', 'deep', 'notes.md'), now - 600, now - 600)

const { apply } = await import('../index.js')

const session = { id: 's1', header: { cwd: workspace, createdAt: 1 } }
const tools = new Map()
const routes = []
apply({
  get: name => {
    if (name === 'sessions') return { list: () => [session] }
    if (name === 'workingDirectory') return { defaultDirectory: workspace }
    return undefined
  },
  tools: { register: definition => { tools.set(definition.name, definition); return () => {} } },
  inject: (deps, callback) => {
    if (!deps.includes('webServer')) return () => {}
    callback({ webServer: { register: route => { routes.push(route); return () => {} } } })
    return () => {}
  },
})

// 1. The route lists workspace files newest first and skips noise.
const list = routes.find(route => route.path === '/dsh-artifacts/list')
const payload = await (await list.resource(new Request('http://local/dsh-artifacts/list'))).json()
assert.equal(payload.cwd, workspace)
assert.deepEqual(payload.items.map(item => item.rel), ['report.docx', 'chart.png', 'docs/deep/notes.md'])
assert.equal(payload.items[0].sizeLabel, '2.0 KB')
assert.equal(payload.items[1].ext, 'png')
assert.ok(!payload.items.some(item => item.rel.includes('node_modules')), 'skip list applies')
assert.ok(!payload.items.some(item => item.rel === '.hidden'), 'dot files are skipped')

// 2. Limit is honoured and clamped.
const limited = await (await list.resource(new Request('http://local/dsh-artifacts/list?limit=1'))).json()
assert.equal(limited.items.length, 1)
const clamped = await (await list.resource(new Request('http://local/dsh-artifacts/list?limit=9999'))).json()
assert.ok(clamped.items.length <= 40)

// 3. The tool mirrors the route for the model.
const viaTool = await tools.get('artifacts_list').execute({ limit: 2 }, {})
assert.equal(viaTool.cwd, workspace)
assert.deepEqual(viaTool.items.map(item => item.rel), ['report.docx', 'chart.png'])
assert.equal(viaTool.items[0].sizeLabel, '2.0 KB')

// 4. An unknown session falls back to the newest workspace instead of failing.
const fallback = await (await list.resource(new Request('http://local/dsh-artifacts/list?sessionId=nope'))).json()
assert.equal(fallback.cwd, workspace)

// 5. Method guard.
assert.equal((await list.resource(new Request('http://local/dsh-artifacts/list', { method: 'POST' }))).status, 405)

await rm(workspace, { recursive: true, force: true })
console.log('artifacts harness: all assertions passed')
