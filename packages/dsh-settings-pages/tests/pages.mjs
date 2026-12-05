/**
 * Offline harness for the five Settings pages. Run with `node tests/pages.mjs`.
 */

import { mkdtemp, mkdir, writeFile, readdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const temporary = await mkdtemp(path.join(os.tmpdir(), 'dsh-pages-test-'))
process.env.DSH_HOME = temporary
process.env.TEST_API_KEY = 'sk-live-abcdef1234567890'
process.env.HTTPS_PROXY = 'http://127.0.0.1:7890'

await mkdir(path.join(temporary, 'cache', 'nested'), { recursive: true })
await writeFile(path.join(temporary, 'cache', 'nested', 'blob.bin'), Buffer.alloc(2048))
await mkdir(path.join(temporary, 'sessions', 'ws', 'session-x'), { recursive: true })
await writeFile(path.join(temporary, 'sessions', 'ws', 'session-x', 'session.v4.jsonl.zstd'), Buffer.alloc(512))

const { apply } = await import('../index.js')

const services = {
  credentials: { listRecords: async () => [{ key: 'provider:deepseek' }, { key: 'provider:opencode-go' }] },
  llm: {
    listProviders: async () => [{ id: 'deepseek', name: 'DeepSeek' }],
    listConfigurableProviders: async () => [{ provider: 'opencode-go' }],
  },
  web: {
    listProviders: async () => ({
      search: [{ id: 'deepseek-search', name: 'DeepSeek' }],
      fetch: [{ id: 'http-fetch' }, 'plain-string'],
    }),
    fetchReady: async () => true,
    searchReady: async () => true,
  },
  mcpManager: { list: async () => [{ name: 'github', status: 'connected' }] },
  tools: { definitions: () => [{ name: 'read' }, { name: 'write' }, { name: 'pwsh' }] },
  sessions: { list: () => [{ id: 'a' }, { id: 'b' }] },
  webApp: { getAdvertisedUrl: () => 'http://127.0.0.1:60065' },
}

const routes = []
const ctx = {
  get: name => services[name],
  inject: (deps, callback) => {
    if (!deps.includes('webServer')) return () => {}
    callback({ webServer: { register: route => { routes.push(route); return () => {} } } })
    return () => {}
  },
}

apply(ctx)
assert.equal(routes.length, 2, 'the read resource and the mutation handler register')
const read = routes.find(entry => entry.path === '/dsh-sys')
const action = routes.find(entry => entry.path === '/dsh-sys/action')
assert.ok(read?.resource && action?.handler)

/** GET one page descriptor. */
const page = async id => {
  const response = await read.resource(new Request(`http://local/dsh-sys/${id}`))
  return { status: response.status, body: await response.json() }
}

/** Drive the mutation handler with a fake Node request/response pair. */
async function postAction(body) {
  const response = {
    statusCode: 0,
    headers: {},
    setHeader(name, value) { this.headers[name] = value },
    end(payload) { this.body = payload },
  }
  const request = { method: 'POST', async *[Symbol.asyncIterator]() { yield Buffer.from(body) } }
  await action.handler(request, response)
  return { status: response.statusCode, body: JSON.parse(response.body) }
}

// 1. Device page reports the process and the profile without secrets.
const device = await page('device')
assert.equal(device.status, 200)
assert.equal(device.body.title, '设备')
assert.ok(device.body.sections.some(group => group.rows.some(item => item.label === '数据目录' && item.value === temporary)))
assert.ok(device.body.sections.some(group => group.rows.some(item => item.label === 'GUI 地址' && item.value.includes('60065'))))

// 2. Environment page lists credentials by key and masks secret values.
const env = await page('env-vault')
const envText = JSON.stringify(env.body)
assert.ok(envText.includes('provider:deepseek'), 'credential keys appear')
assert.ok(envText.includes('TEST_API_KEY'), 'the test variable is listed')
assert.ok(!envText.includes('sk-live-abcdef1234567890'), 'the secret value never leaves the process')
assert.ok(envText.includes('sk-…7890'), 'the value is masked to prefix and suffix')

// 3. Network page echoes the proxy variables and readiness.
const network = await page('network')
const networkText = JSON.stringify(network.body)
assert.ok(networkText.includes('http://127.0.0.1:7890'))
assert.ok(networkText.includes('deepseek-search'), 'provider objects render by id')
assert.ok(networkText.includes('plain-string'), 'plain provider strings still render')
assert.ok(!networkText.includes('[object Object]'), 'no provider entry stringifies to Object')

// 4. Tools page counts definitions and shows MCP status.
const tools = await page('system-tools')
const toolsText = JSON.stringify(tools.body)
assert.ok(toolsText.includes('pwsh, read, write'))
assert.ok(toolsText.includes('github') && toolsText.includes('connected'))

// 5. Storage page measures the data directories and offers the cleanup action.
const storage = await page('storage')
const storageText = JSON.stringify(storage.body)
assert.ok(storageText.includes('2 KB'), 'the cache file is measured')
assert.ok(storage.page === undefined)
assert.deepEqual(storage.body.actions.map(entry => entry.id), ['clean-cache'])

// 6. Every page rejects an unknown id and a non-GET read.
assert.equal((await page('nope')).status, 404)
const postRead = await read.resource(new Request('http://local/dsh-sys/device', { method: 'POST' }))
assert.equal(postRead.status, 405)

// 7. The cleanup action empties cache through the handler route only.
const cleaned = (await postAction(JSON.stringify({ action: 'clean-cache' }))).body
assert.equal(cleaned.ok, true)
assert.equal(cleaned.freed, 2048)
assert.deepEqual(await readdir(path.join(temporary, 'cache')), [], 'cache is emptied')
assert.deepEqual(await readdir(path.join(temporary, 'sessions', 'ws', 'session-x')), ['session.v4.jsonl.zstd'], 'session data is untouched')
assert.equal((await postAction(JSON.stringify({ action: 'drop-everything' }))).status, 400, 'only the declared action runs')
assert.equal((await postAction('not json')).status, 400)

await rm(temporary, { recursive: true, force: true })
console.log('settings pages harness: all assertions passed')
