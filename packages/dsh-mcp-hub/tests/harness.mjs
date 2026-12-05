/**
 * Offline harness for the connector manager. Run with `node tests/harness.mjs`.
 */

import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const temporary = await mkdtemp(path.join(os.tmpdir(), 'dsh-connectors-test-'))
const storePath = path.join(temporary, 'connectors.json')
process.env.DSH_CONNECTORS_FILE = storePath

// One connector already in the store, with a secret header.
await writeFile(storePath, JSON.stringify({
  version: 1,
  connectors: [{
    name: 'web',
    transport: 'streamable-http',
    url: 'https://example.com/mcp',
    headers: { Authorization: 'Bearer super-secret-token' },
  }],
}), 'utf8')

/** Fake MCP manager: records registrations, restarts and probes. */
function makeManager() {
  const live = new Map([['github', { configured: true, status: { state: 'connected', toolCount: 12, connectedAt: 1 } }]])
  const registrations = new Map()
  const restarted = []
  return {
    registrations,
    restarted,
    manager: {
      list: () => [...live.entries()].map(([name, value]) => ({ name, configured: value.configured, status: value.status })),
      register: (name, entry) => {
        registrations.set(name, entry)
        live.set(name, { configured: false, status: { state: 'connected', toolCount: 3, connectedAt: Date.now() } })
        return () => { registrations.delete(name); live.delete(name) }
      },
      restart: async name => { restarted.push(name) },
      probe: async (name, options) => ({
        ok: true, toolNames: ['alpha', 'beta'], truncated: false, durationMs: 11, closeConfirmed: true, options,
      }),
    },
  }
}

const { apply } = await import('../index.js')

/** Mount the plugin and capture its routes. */
async function mount(manager, editor) {
  const routes = []
  const tools = new Map()
  const ctx = {
    tools: { register: definition => { tools.set(definition.name, definition); return () => tools.delete(definition.name) } },
    get: key => (key === 'mcpManager' ? manager : (key === 'configEditor' ? editor : undefined)),
    inject: (deps, callback) => {
      if (!deps.includes('webServer')) return () => {}
      callback({ webServer: { register: route => { routes.push(route); return () => {} } } })
      return () => {}
    },
  }
  await apply(ctx)
  return {
    tools,
    list: routes.find(route => route.path === '/dsh-mcp-hub/list'),
    mutate: routes.find(route => route.path === '/dsh-mcp-hub/mutate'),
  }
}

/** Drive the mutation handler with a fake Node request/response pair. */
async function post(mutate, body) {
  const response = {
    statusCode: 0,
    headers: {},
    setHeader(name, value) { this.headers[name] = value },
    end(payload) { this.body = payload },
  }
  const request = { method: 'POST', async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)) } }
  await mutate.handler(request, response)
  return { status: response.statusCode, body: JSON.parse(response.body) }
}

// 1. Startup registers the stored connector and the list merges both kinds.
const box = makeManager()
const routes = await mount(box.manager)
assert.ok(box.registrations.has('web'), 'the stored connector is registered at startup')
assert.deepEqual(box.registrations.get('web'), {
  serverName: 'web',
  transport: 'streamable-http',
  url: 'https://example.com/mcp',
  headers: { Authorization: 'Bearer super-secret-token' },
})
const listed = await (await routes.list.resource(new Request('http://local/dsh-mcp-hub/list'))).json()
assert.equal(listed.connectors.length, 2)
const github = listed.connectors.find(row => row.name === 'github')
const web = listed.connectors.find(row => row.name === 'web')
assert.equal(github.kind, 'configured')
assert.equal(github.removable, false)
assert.equal(web.kind, 'custom')
assert.equal(web.removable, true)
assert.deepEqual(web.headers, ['Authorization'], 'only header names reach the browser')
assert.ok(!JSON.stringify(listed).includes('super-secret-token'), 'the header value never leaves the process')
assert.equal(web.status.state, 'connected')

// 2. Adding a connector registers it and persists it.
const added = await post(routes.mutate, {
  op: 'add', name: 'docs', transport: 'streamable-http', url: 'https://docs.example.com/mcp',
  headers: 'X-Team: platform', toolCallTimeoutMs: 45000,
})
assert.equal(added.status, 200)
assert.equal(added.body.ok, true)
assert.deepEqual(box.registrations.get('docs'), {
  serverName: 'docs',
  transport: 'streamable-http',
  url: 'https://docs.example.com/mcp',
  headers: { 'X-Team': 'platform' },
  toolCallTimeoutMs: 45000,
})
const persisted = JSON.parse(await readFile(storePath, 'utf8'))
assert.ok(persisted.connectors.some(item => item.name === 'docs'), 'the new connector is durable')

// 3. Validation and collisions fail without touching the registry.
assert.equal((await post(routes.mutate, { op: 'add', name: 'bad name', transport: 'streamable-http', url: 'https://x/mcp' })).status, 400)
assert.equal((await post(routes.mutate, { op: 'add', name: 'x1', transport: 'streamable-http', url: 'ftp://x' })).status, 400)
assert.equal((await post(routes.mutate, { op: 'add', name: 'x2', transport: 'stdio', command: '' })).status, 400)
assert.equal((await post(routes.mutate, { op: 'add', name: 'x3', transport: 'streamable-http', url: 'https://x/mcp', headers: 'broken' })).status, 400)
const collision = await post(routes.mutate, { op: 'add', name: 'github', transport: 'streamable-http', url: 'https://x/mcp' })
assert.equal(collision.status, 400)
assert.match(collision.body.error, /已被占用/)

// 4. Restart and probe delegate to the manager.
assert.equal((await post(routes.mutate, { op: 'restart', name: 'github' })).status, 200)
assert.deepEqual(box.restarted, ['github'])
const probe = await post(routes.mutate, { op: 'probe', name: 'web' })
assert.equal(probe.body.probe.ok, true)
assert.deepEqual(probe.body.probe.toolNames, ['alpha', 'beta'])

// 5. Only this page's connectors are removable.
const rejected = await post(routes.mutate, { op: 'remove', name: 'github' })
assert.equal(rejected.status, 400)
assert.match(rejected.body.error, /cordis\.patch\.yml/)
const removed = await post(routes.mutate, { op: 'remove', name: 'docs' })
assert.equal(removed.body.ok, true)
assert.equal(box.registrations.has('docs'), false, 'removal disposes the live registration')
const afterRemove = JSON.parse(await readFile(storePath, 'utf8'))
assert.equal(afterRemove.connectors.some(item => item.name === 'docs'), false)

// 6. A manager that rejects a registration surfaces the failure in the list.
const strict = makeManager()
strict.manager.register = () => { throw new Error('name is taken') }
await writeFile(storePath, JSON.stringify({ version: 1, connectors: [{ name: 'broken', transport: 'streamable-http', url: 'https://x/mcp' }] }), 'utf8')
const strictRoutes = await mount(strict.manager)
const strictList = await (await strictRoutes.list.resource(new Request('http://local/dsh-mcp-hub/list'))).json()
const brokenRow = strictList.connectors.find(row => row.name === 'broken')
assert.equal(brokenRow.status.state, 'failed')
assert.match(brokenRow.status.text, /name is taken/)

// 7. Non-GET reads are rejected.
assert.equal((await routes.list.resource(new Request('http://local/dsh-mcp-hub/list', { method: 'POST' }))).status, 405)

// 8. Profile rows that use the standalone MCP client are listed read-only.
const editor = {
  entries: () => [
    { options: { name: '@deepseek-ai/dsh-mcp-client', config: {
      serverName: 'profile-web',
      transport: 'streamable-http',
      url: 'https://mcp.example.com/v1',
      headers: { Authorization: 'Bearer dummy-profile-token', 'X-MCP-Toolsets': 'repos' },
    } } },
    { options: { name: '@deepseek-ai/dsh-other-plugin', config: { serverName: 'ignored' } } },
  ],
}
const editorBox = makeManager()
const editorRoutes = await mount(editorBox.manager, editor)
const editorList = await (await editorRoutes.list.resource(new Request('http://local/dsh-mcp-hub/list'))).json()
const profileRow = editorList.connectors.find(row => row.name === 'profile-web' && row.kind === 'configured')
assert.ok(profileRow, 'a standalone MCP profile row is listed')
assert.equal(profileRow.transport, 'streamable-http')
assert.equal(profileRow.target, 'https://mcp.example.com/v1')
assert.deepEqual(profileRow.headers, ['Authorization', 'X-MCP-Toolsets'], 'header names only')
assert.equal(profileRow.removable, false, 'profile rows cannot be removed here')
assert.ok(!JSON.stringify(editorList).includes('dummy-profile-token'), 'the profile header value stays in the process')
assert.ok(!editorList.connectors.some(row => row.name === 'ignored'), 'other plugin rows are ignored')

// 9. The agent tools drive the same store and manager registrations.
const toolBox = makeManager()
const toolRoutes = await mount(toolBox.manager)
assert.deepEqual([...toolRoutes.tools.keys()].sort(), ['mcp_connect', 'mcp_disconnect', 'mcp_list', 'mcp_probe'])
const initial = await toolRoutes.tools.get('mcp_list').execute({}, {})
assert.ok(Array.isArray(initial.servers) && initial.servers.length >= 1)

const connected = await toolRoutes.tools.get('mcp_connect').execute({
  name: 'hub-test',
  transport: 'streamable-http',
  url: 'https://hub.example.com/mcp',
  headers: 'Authorization: Bearer hub-secret',
}, {})
assert.equal(connected.connected, true)
assert.deepEqual(connected.toolNames, ['alpha', 'beta'])
assert.ok(toolBox.registrations.has('hub-test'), 'the tool registers the server')
const afterConnect = await toolRoutes.tools.get('mcp_list').execute({}, {})
const connectedRow = afterConnect.servers.find(row => row.name === 'hub-test')
assert.equal(connectedRow.enabled, true)
assert.ok(!JSON.stringify(afterConnect).includes('hub-secret'), 'tool output never carries header values')

const disconnected = await toolRoutes.tools.get('mcp_disconnect').execute({ name: 'hub-test' }, {})
assert.equal(disconnected.enabled, false)
assert.equal(toolBox.registrations.has('hub-test'), false, 'disconnect disposes the live registration')
const afterDisconnect = await toolRoutes.tools.get('mcp_list').execute({}, {})
assert.equal(afterDisconnect.servers.find(row => row.name === 'hub-test').enabled, false)
const persistedState = JSON.parse(await readFile(storePath, 'utf8'))
assert.equal(persistedState.connectors.find(item => item.name === 'hub-test').enabled, false, 'the switch is durable')

const probed = await toolRoutes.tools.get('mcp_probe').execute({ name: 'hub-test' }, {})
assert.equal(probed.ok, true)
assert.deepEqual(probed.toolNames, ['alpha', 'beta'])

// The Settings route can turn it back on.
const reenabled = await post(toolRoutes.mutate, { op: 'set-enabled', name: 'hub-test', enabled: true })
assert.equal(reenabled.body.ok, true)
assert.ok(toolBox.registrations.has('hub-test'), 'set-enabled reconnects through the route')
assert.equal((await post(toolRoutes.mutate, { op: 'set-enabled', name: 'nope', enabled: true })).status, 400)

await rm(temporary, { recursive: true, force: true })
console.log('connectors harness: all assertions passed')



