/**
 * Offline harness for the file vault. Run with `node tests/harness.mjs`.
 */

import { mkdtemp, mkdir, readFile, stat, writeFile, access, rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const temporary = await mkdtemp(path.join(os.tmpdir(), 'dsh-vault-test-'))
const vault = path.join(temporary, 'keep')
process.env.DSH_VAULT_DIR = vault

const source = path.join(temporary, 'artifact.txt')
const payload = 'keep me across sandbox recycling\n'
await writeFile(source, payload, 'utf8')
const digest = createHash('sha256').update(payload).digest('hex')

const { apply } = await import('../index.js')

/** Mount with fake tools and web server. */
async function mount() {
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
  await apply(ctx)
  return {
    tools,
    list: routes.find(route => route.path === '/dsh-vault/list'),
    mutate: routes.find(route => route.path === '/dsh-vault/mutate'),
  }
}

/** Drive the mutation handler. */
async function post(box, body) {
  const response = { statusCode: 0, setHeader() {}, end(value) { this.body = value } }
  const request = { method: 'POST', async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)) } }
  await box.mutate.handler(request, response)
  return { status: response.statusCode, body: JSON.parse(response.body) }
}

const box = await mount()
assert.deepEqual([...box.tools.keys()].sort(), ['vault_list', 'vault_remove', 'vault_restore', 'vault_save'])

// 1. Saving copies the bytes out of the workspace and records their digest.
const saved = await box.tools.get('vault_save').execute({ path: source }, {})
assert.match(saved.slug, /^[a-z0-9-]+$/)
assert.equal(saved.name, 'artifact.txt')
assert.equal(saved.size, Buffer.byteLength(payload))
assert.equal(saved.sha256, digest)
assert.equal(saved.source, source)
const blob = path.join(vault, saved.slug, 'blob')
assert.equal(await readFile(blob, 'utf8'), payload, 'the vault holds its own copy')
const index = JSON.parse(await readFile(path.join(vault, 'index.json'), 'utf8'))
assert.equal(index.entries.length, 1)
assert.equal(index.entries[0].slug, saved.slug)

// 2. Listing works through both the tool and the route.
const listed = await box.tools.get('vault_list').execute({}, {})
assert.equal(listed.root, vault)
assert.equal(listed.entries.length, 1)
assert.equal(listed.entries[0].sizeLabel.startsWith(''), true)
const routed = await (await box.list.resource(new Request('http://local/dsh-vault/list'))).json()
assert.equal(routed.entries[0].slug, saved.slug)

// 3. Restoring writes anywhere and verifies the digest.
const restoreTarget = path.join(temporary, 'nested', 'dir', 'restored.txt')
const restored = await box.tools.get('vault_restore').execute({ slug: saved.slug, to: restoreTarget }, {})
assert.equal(restored.verified, true)
assert.equal(await readFile(restoreTarget, 'utf8'), payload)
assert.equal((await stat(path.dirname(restoreTarget))).isDirectory(), true, 'parent directories are created')

// 4. Existing targets are protected unless forced.
await assert.rejects(() => box.tools.get('vault_restore').execute({ slug: saved.slug, to: restoreTarget }, {}), /目标已存在/)
const forced = await box.tools.get('vault_restore').execute({ slug: saved.slug, to: restoreTarget, force: true }, {})
assert.equal(forced.verified, true)

// 5. Guards reject paths and ids that could escape the vault.
await assert.rejects(() => box.tools.get('vault_save').execute({ path: 'relative.txt' }, {}), /绝对路径/)
await assert.rejects(() => box.tools.get('vault_save').execute({ path: temporary }, {}), /单个文件/)
await assert.rejects(() => box.tools.get('vault_restore').execute({ slug: '../etc/passwd', to: restoreTarget, force: true }, {}), /无效/)
await assert.rejects(() => box.tools.get('vault_restore').execute({ slug: saved.slug, to: 'relative.txt' }, {}), /绝对路径/)
await assert.rejects(() => box.tools.get('vault_remove').execute({ slug: 'nope' }, {}), /没有 id/)

// 6. Deleting removes the stored copy and keeps the index honest.
const removed = await box.tools.get('vault_remove').execute({ slug: saved.slug }, {})
assert.equal(removed.removed, true)
await assert.rejects(() => access(blob), 'the blob is gone')
const afterRemoval = JSON.parse(await readFile(path.join(vault, 'index.json'), 'utf8'))
assert.equal(afterRemoval.entries.length, 0)
assert.equal(await readFile(restoreTarget, 'utf8'), payload, 'restored copies are untouched by deletion')

// 7. Route surface: save, validation statuses, and method guards.
const second = path.join(temporary, 'second.bin')
await writeFile(second, Buffer.from([0, 1, 2, 3, 255]))
const routeSave = await post(box, { op: 'save', path: second })
assert.equal(routeSave.body.ok, true)
assert.equal(routeSave.body.entry.size, 5)
assert.equal((await post(box, { op: 'save', path: 'relative.txt' })).status, 400)
assert.equal((await post(box, { op: 'nope' })).status, 400)
assert.equal((await box.list.resource(new Request('http://local/dsh-vault/list', { method: 'POST' }))).status, 405)

await rm(temporary, { recursive: true, force: true })
console.log('file-vault harness: all assertions passed')
