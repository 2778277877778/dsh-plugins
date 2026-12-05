/**
 * Offline harness for the knowledge base. Run with `node tests/harness.mjs`.
 */

import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const temporary = await mkdtemp(path.join(os.tmpdir(), 'dsh-knowledge-test-'))
const memoryPath = path.join(temporary, 'memory', 'memory.json')
const knowledgePath = path.join(temporary, 'knowledge', 'knowledge.json')
process.env.DSH_MEMORY_FILE = memoryPath
process.env.DSH_KNOWLEDGE_FILE = knowledgePath
process.env.DSH_KNOWLEDGE_DEBOUNCE_MS = '40'

await mkdir(path.dirname(memoryPath), { recursive: true })
await writeFile(memoryPath, JSON.stringify({
  version: 1,
  settings: {},
  entries: [
    { id: 'm1', text: 'Use PowerShell instead of cmd.', scope: 'global', tags: ['shell'], createdAt: 1, updatedAt: 2 },
    { id: 'm2', text: 'Prefer pwsh 7 for scripts.', scope: 'global', tags: ['shell'], createdAt: 1, updatedAt: 3 },
    { id: 'm3', text: 'Project uses pnpm 11.', scope: 'project', project: 'c:\\proj', tags: ['tooling'], createdAt: 1, updatedAt: 4 },
    { id: 'm4', text: 'Answers in Simplified Chinese.', scope: 'global', tags: [], createdAt: 1, updatedAt: 5 },
  ],
}), 'utf8')

const { apply } = await import('../index.js')

/** Minimal Cordis stand-in. */
function harness() {
  const tools = new Map()
  const routes = []
  const effects = []
  let section
  const ctx = {
    tools: { register: definition => { tools.set(definition.name, definition); return () => tools.delete(definition.name) } },
    systemPrompt: { section: value => { section = value; return () => { section = undefined } } },
    effect: callback => { const cleanup = callback(); effects.push(cleanup); return () => cleanup?.() },
    inject: (deps, callback) => {
      if (!deps.includes('webServer')) return () => {}
      callback({ webServer: { register: route => { routes.push(route); return () => {} } } })
      return () => {}
    },
  }
  return { ctx, tools, routes, effects, section: () => section }
}

const box = harness()
await apply(box.ctx)
assert.deepEqual([...box.tools.keys()].sort(), ['kb_forget', 'kb_learn', 'kb_search', 'kb_write'])
assert.ok(box.section(), 'the prompt index section registers')
assert.equal(box.section().text(), '', 'an empty base injects nothing')
assert.equal(box.effects.length, 1, 'the memory follower installs one cleanup')

// 1. Learning folds memories into one article per tag group.
const learned = await box.tools.get('kb_learn').execute({}, {})
assert.deepEqual(learned, { created: 3, updated: 0, groups: 3, articles: 3 })
const store = JSON.parse(await readFile(knowledgePath, 'utf8'))
assert.equal(store.articles.length, 3)
const shell = store.articles.find(article => article.title.startsWith('shell'))
assert.match(shell.body, /Use PowerShell instead of cmd\./)
assert.match(shell.body, /Prefer pwsh 7 for scripts\./)
assert.equal(shell.scope, 'global')
assert.equal(shell.sources.length, 2)
assert.match(store.articles.find(article => article.title.startsWith('未分类')).body, /Simplified Chinese/)
assert.equal(store.articles.find(article => article.title.startsWith('tooling')).project, 'c:\\proj')

// 2. Re-learning is idempotent; a new memory updates just its group.
assert.deepEqual(await box.tools.get('kb_learn').execute({}, {}), { created: 0, updated: 0, groups: 3, articles: 3 })
await writeFile(memoryPath, JSON.stringify({
  version: 1,
  entries: [
    { id: 'm1', text: 'Use PowerShell instead of cmd.', scope: 'global', tags: ['shell'], updatedAt: 2 },
    { id: 'm2', text: 'Prefer pwsh 7 for scripts.', scope: 'global', tags: ['shell'], updatedAt: 3 },
    { id: 'm5', text: 'Never use && in PowerShell 5.', scope: 'global', tags: ['shell'], updatedAt: 9 },
  ],
}), 'utf8')
assert.deepEqual(await box.tools.get('kb_learn').execute({}, {}), { created: 0, updated: 1, groups: 1, articles: 3 })

// 3. Search, write, and forget.
const found = await box.tools.get('kb_search').execute({ query: 'powershell' }, {})
assert.ok(found.total >= 1)
assert.match(found.articles[0].body, /PowerShell/)
const written = await box.tools.get('kb_write').execute({ title: 'Deploy notes', body: 'Use scoop for tools.', tags: ['deploy'] }, {})
assert.equal(written.action, 'created')
assert.equal((await box.tools.get('kb_write').execute({ title: 'Deploy notes', body: 'Use scoop + pnpm.', tags: ['deploy'] }, {})).action, 'updated')
assert.equal((await box.tools.get('kb_forget').execute({ id: written.id }, {})).deleted, true)
assert.equal((await box.tools.get('kb_forget').execute({ id: written.id }, {})).deleted, false)

// 4. The injected index lists titles and stays bounded.
const indexText = box.section().text()
assert.match(indexText, /## 知识库/)
assert.match(indexText, /shell/)
assert.ok(indexText.length <= 1300, 'the index respects its character cap')

// 5. Settings routes: read, learn, write, forget, and method/body guards.
const list = box.routes.find(route => route.path === '/dsh-knowledge/list')
const mutate = box.routes.find(route => route.path === '/dsh-knowledge/mutate')
assert.ok(list?.resource && mutate?.handler)
const listed = await (await list.resource(new Request('http://local/dsh-knowledge/list'))).json()
assert.equal(listed.file, knowledgePath)
assert.equal(listed.articles.length, 3)
assert.equal(listed.autoLearn, true, 'the page reports that learning follows memory')

const post = async body => {
  const response = { statusCode: 0, setHeader() {}, end(payload) { this.body = payload } }
  const request = { method: 'POST', async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)) } }
  await mutate.handler(request, response)
  return { status: response.statusCode, body: JSON.parse(response.body) }
}
assert.equal((await post({ op: 'learn' })).body.result.created, 0)
assert.equal((await post({ op: 'write', title: 'UI note', body: 'Settings uses Astryx-like cards.' })).body.ok, true)
assert.equal((await post({ op: 'write', title: '', body: 'x' })).status, 400)
assert.equal((await post({ op: 'nope' })).status, 400)
const uiArticle = (await (await list.resource(new Request('http://local/dsh-knowledge/list'))).json()).articles.find(article => article.title === 'UI note')
assert.equal((await post({ op: 'forget', id: uiArticle.id })).body.ok, true)
assert.equal((await list.resource(new Request('http://local/dsh-knowledge/list', { method: 'POST' }))).status, 405)

// 6. A memory write is followed by an automatic consolidation.
await new Promise(resolve => setTimeout(resolve, 60))
await writeFile(memoryPath, JSON.stringify({
  version: 1,
  entries: [
    { id: 'm1', text: 'Use PowerShell instead of cmd.', scope: 'global', tags: ['shell'], updatedAt: 2 },
    { id: 'm5', text: 'Never use && in PowerShell 5.', scope: 'global', tags: ['shell'], updatedAt: 9 },
    { id: 'm6', text: 'Watch mode picked this up automatically.', scope: 'global', tags: ['shell'], updatedAt: 20 },
  ],
}), 'utf8')
const deadline = Date.now() + 4000
let followed = false
while (Date.now() < deadline) {
  const current = JSON.parse(await readFile(knowledgePath, 'utf8'))
  const shellArticle = current.articles.find(article => article.title.startsWith('shell'))
  if (shellArticle !== undefined && shellArticle.body.includes('Watch mode picked this up automatically.')) {
    followed = true
    break
  }
  await new Promise(resolve => setTimeout(resolve, 50))
}
assert.equal(followed, true, 'a memory write triggers an automatic learn')

box.effects.forEach(cleanup => { try { cleanup?.() } catch { /* ignore */ } })
await rm(temporary, { recursive: true, force: true })
console.log('knowledge harness: all assertions passed')
