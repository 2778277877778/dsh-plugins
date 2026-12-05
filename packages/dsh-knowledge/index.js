/**
 * Knowledge base that learns from memory.
 *
 * DeepSeek Harness keeps durable facts in the memory plugin's store. This bundle
 * consolidates those facts into knowledge articles grouped by tag, keeps the
 * articles searchable, and gives the model a compact index in the prompt plus
 * `kb_search` / `kb_write` / `kb_forget` / `kb_learn` tools.
 *
 * Consolidation is deterministic (no extra model call): one article per
 * (scope, project, tag) group, rewritten idempotently from the current memories.
 */

import { promises as fsp, watch } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

export const name = 'knowledge'
export const inject = ['tools', 'systemPrompt']

const STORE_VERSION = 1
/** Prompt index size guard. */
const MAX_INDEX_ARTICLES = 12
const MAX_INDEX_CHARS = 1200
/** Debounce between a memory write and the consolidation that follows it. */
const AUTO_DEBOUNCE_MS = Number(process.env.DSH_KNOWLEDGE_DEBOUNCE_MS) || 3000

/** Resolve the Harness home directory. */
function resolveHome() {
  const configured = process.env.DSH_HOME
  if (configured !== undefined && configured !== '') return configured
  const profileDirectory = process.env.DSH_PROFILE_DIR
  if (profileDirectory !== undefined && profileDirectory !== '') {
    return path.dirname(path.dirname(profileDirectory))
  }
  return path.join(os.homedir(), '.dsh')
}

/** Knowledge store path; DSH_KNOWLEDGE_FILE overrides it. */
function knowledgeFile() {
  const explicit = process.env.DSH_KNOWLEDGE_FILE
  if (explicit !== undefined && explicit !== '') return path.resolve(explicit)
  return path.join(resolveHome(), 'knowledge', 'knowledge.json')
}

/** Memory store path, matching the memory plugin, with its legacy fallback. */
async function memoryFile() {
  const explicit = process.env.DSH_MEMORY_FILE
  if (explicit !== undefined && explicit !== '') return path.resolve(explicit)
  const current = path.join(resolveHome(), 'memory', 'memory.json')
  const legacy = path.join(resolveHome(), 'memory', 'default.json')
  for (const candidate of [current, legacy]) {
    try {
      await fsp.access(candidate)
      return candidate
    } catch {
      // try the next candidate
    }
  }
  return current
}

/** Read memories as plain rows. */
async function readMemories() {
  const file = await memoryFile()
  try {
    const parsed = JSON.parse(await fsp.readFile(file, 'utf8'))
    return Array.isArray(parsed?.entries) ? parsed.entries : []
  } catch {
    return []
  }
}

/** Normalize one tag for grouping. */
function tagsOf(memory) {
  return Array.isArray(memory.tags) ? memory.tags.map(tag => String(tag).toLowerCase()).filter(Boolean) : []
}

/** Build the group key that makes consolidation idempotent. */
function groupKey(memory, tag) {
  const scope = memory.scope === 'global' ? 'global' : 'project'
  const project = scope === 'project' && typeof memory.project === 'string' ? memory.project : ''
  return `${scope}|${project}|${tag}`
}

export async function apply(ctx) {
  const file = knowledgeFile()

  /** @type {Array<Record<string, any>>} */
  let articles = []
  try {
    const parsed = JSON.parse(await fsp.readFile(file, 'utf8'))
    if (Array.isArray(parsed?.articles)) {
      articles = parsed.articles.filter(item => item !== null && typeof item === 'object' && typeof item.id === 'string')
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') console.warn(`[knowledge] ignoring unreadable store: ${error?.message ?? error}`)
  }

  const persist = async () => {
    await fsp.mkdir(path.dirname(file), { recursive: true })
    const temporary = `${file}.${process.pid}.tmp`
    await fsp.writeFile(temporary, JSON.stringify({ version: STORE_VERSION, articles }, null, 2), 'utf8')
    await fsp.rename(temporary, file)
  }

  /** Public projection of one article. */
  const view = article => ({
    id: String(article.id),
    title: String(article.title),
    body: String(article.body),
    tags: Array.isArray(article.tags) ? article.tags.map(String) : [],
    scope: article.scope === 'global' ? 'global' : 'project',
    ...(typeof article.project === 'string' ? { project: article.project } : {}),
    sources: Array.isArray(article.sources) ? article.sources.map(String) : [],
    updatedAt: Number(article.updatedAt ?? 0),
  })

  /** Lexical search over title, body, and tags. */
  const search = (query, limit = 5) => {
    const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean)
    const scored = []
    for (const article of articles) {
      const haystack = `${article.title} ${article.body} ${(article.tags ?? []).join(' ')}`.toLowerCase()
      let score = 0
      for (const word of words) if (haystack.includes(word)) score += 3
      if (words.length === 0) score = 1
      if (score === 0) continue
      // Title hits and tag hits are stronger signals.
      if (String(article.title).toLowerCase().includes(String(query ?? '').toLowerCase()) && query !== undefined) score += 2
      scored.push({ article, score })
    }
    return scored
      .sort((left, right) => right.score - left.score || Number(right.article.updatedAt ?? 0) - Number(left.article.updatedAt ?? 0))
      .slice(0, Math.min(Math.max(limit, 1), 20))
      .map(item => item.article)
  }

  /** Learn: fold every memory into its tag group and upsert one article per group. */
  const learn = async (scopeFilter) => {
    const memories = (await readMemories()).filter(memory => memory !== null && typeof memory === 'object')
      .filter(memory => scopeFilter === undefined || (memory.scope === 'global' ? 'global' : 'project') === scopeFilter)
    const groups = new Map()
    for (const memory of memories) {
      const tags = tagsOf(memory)
      const primary = tags[0] ?? '未分类'
      const key = groupKey(memory, primary)
      const group = groups.get(key) ?? { key, tag: primary, scope: memory.scope === 'global' ? 'global' : 'project', project: memory.project, memories: [] }
      group.memories.push(memory)
      groups.set(key, group)
    }
    let created = 0
    let updated = 0
    const now = Date.now()
    for (const group of groups.values()) {
      const lines = group.memories
        .map(memory => `- ${String(memory.text).trim()}`)
        .sort()
      const body = lines.join('\n')
      const title = `${group.tag} · ${group.scope === 'global' ? '全局' : '项目'}`
      const sources = group.memories.map(memory => String(memory.id ?? '')).filter(Boolean)
      const existing = articles.find(article => article.key === group.key)
      if (existing === undefined) {
        articles.push({
          id: `${now.toString(36)}-${randomUUID().slice(0, 6)}`,
          key: group.key,
          title,
          body,
          tags: [...new Set([group.tag])],
          scope: group.scope,
          ...(group.scope === 'project' && typeof group.project === 'string' ? { project: group.project } : {}),
          sources,
          origin: 'memory',
          createdAt: now,
          updatedAt: now,
        })
        created += 1
        continue
      }
      if (existing.body !== body || existing.title !== title) {
        existing.body = body
        existing.title = title
        existing.sources = sources
        existing.updatedAt = now
        updated += 1
      }
    }
    if (created > 0 || updated > 0) await persist()
    return { created, updated, groups: groups.size, articles: articles.length }
  }

  // Compact index in the prompt so the model knows what exists before searching.
  ctx.systemPrompt.section({
    name: 'knowledge:index',
    order: 46,
    text: () => {
      if (articles.length === 0) return ''
      const lines = articles
        .slice()
        .sort((left, right) => Number(right.updatedAt ?? 0) - Number(left.updatedAt ?? 0))
        .slice(0, MAX_INDEX_ARTICLES)
        .map(article => `- ${article.title}`)
      let text = ['## 知识库', '以下条目由长期记忆汇总而来。需要细节时调用 kb_search，写入新知识用 kb_write。', ...lines].join('\n')
      if (text.length > MAX_INDEX_CHARS) text = `${text.slice(0, MAX_INDEX_CHARS)}…`
      return text
    },
  })

  ctx.tools.register({
    name: 'kb_search',
    description: 'Search the knowledge base by keyword. Articles are consolidated from long-term memories; use this for project conventions, past decisions, and environment facts before asking the user again.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Space-separated keywords; omit to list recent articles.' },
        limit: { type: 'integer', description: 'Maximum articles (1-20, default 5).' },
      },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          articles: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                title: { type: 'string' },
                body: { type: 'string' },
                tags: { type: 'array', items: { type: 'string' } },
                scope: { type: 'string', enum: ['project', 'global'] },
                sources: { type: 'array', items: { type: 'string' } },
                updatedAt: { type: 'integer' },
              },
              required: ['id', 'title', 'body', 'tags', 'scope', 'sources', 'updatedAt'],
              additionalProperties: false,
            },
          },
          total: { type: 'integer' },
        },
        required: ['articles', 'total'],
        additionalProperties: false,
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.total === 0
          ? 'No matching knowledge article.'
          : value.articles.map(article => `## ${article.title} (${article.id})\n${article.body}`).join('\n\n'),
      }],
    },
    execute(args) {
      const found = search(args?.query, typeof args?.limit === 'number' ? args.limit : 5)
      return Promise.resolve({ articles: found.map(view), total: found.length })
    },
    presentCall: args => ({ card: 'generic', title: 'Search knowledge base', kind: 'search', rawInput: { query: args?.query } }),
  })

  ctx.tools.register({
    name: 'kb_write',
    description: 'Write or update one knowledge article by hand. Use kb_learn instead when the content should come from existing memories.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short article title.' },
        body: { type: 'string', description: 'Article body (Markdown-ish plain text).' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Optional lowercase tags.' },
        scope: { type: 'string', enum: ['project', 'global'], description: 'Defaults to project.' },
      },
      required: ['title', 'body'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: { id: { type: 'string' }, action: { type: 'string', enum: ['created', 'updated'] } },
        required: ['id', 'action'],
        additionalProperties: false,
      },
      render: (_args, value) => [{ type: 'text', text: `${value.action === 'created' ? 'Created' : 'Updated'} article ${value.id}.` }],
    },
    async execute(args) {
      const title = typeof args?.title === 'string' ? args.title.trim() : ''
      const body = typeof args?.body === 'string' ? args.body.trim() : ''
      if (title === '' || body === '') throw new Error('kb_write needs a non-empty title and body')
      const tags = Array.isArray(args?.tags) ? args.tags.map(tag => String(tag).toLowerCase()).filter(Boolean) : []
      const existing = articles.find(article => article.title === title)
      const now = Date.now()
      if (existing !== undefined) {
        existing.body = body
        existing.tags = tags
        existing.updatedAt = now
        await persist()
        return { id: String(existing.id), action: 'updated' }
      }
      const id = `${now.toString(36)}-${randomUUID().slice(0, 6)}`
      articles.push({
        id,
        title,
        body,
        tags,
        scope: args?.scope === 'global' ? 'global' : 'project',
        sources: [],
        origin: 'manual',
        createdAt: now,
        updatedAt: now,
      })
      await persist()
      return { id, action: 'created' }
    },
    presentCall: args => ({ card: 'generic', title: 'Write knowledge article', kind: 'edit', rawInput: { title: args?.title } }),
  })

  ctx.tools.register({
    name: 'kb_forget',
    description: 'Delete one knowledge article by id. Use it when the user says an article is wrong or should not be kept.',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Article id from kb_search.' } },
      required: ['id'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: { id: { type: 'string' }, deleted: { type: 'boolean' } },
        required: ['id', 'deleted'],
        additionalProperties: false,
      },
      render: (_args, value) => [{ type: 'text', text: value.deleted ? `Forgot article ${value.id}.` : `No article ${value.id}.` }],
    },
    async execute(args) {
      const id = typeof args?.id === 'string' ? args.id : ''
      const before = articles.length
      articles = articles.filter(article => article.id !== id)
      if (articles.length === before) return { id, deleted: false }
      await persist()
      return { id, deleted: true }
    },
    presentCall: args => ({ card: 'generic', title: 'Forget knowledge article', kind: 'delete', rawInput: { id: args?.id } }),
  })

  ctx.tools.register({
    name: 'kb_learn',
    description: 'Consolidate long-term memories into knowledge articles, one per tag group, rewriting them idempotently from the current memories. Run it after several memories accumulated, or when the user asks the knowledge base to learn. No model call is made.',
    parameters: {
      type: 'object',
      properties: {
        scope: { type: 'string', enum: ['project', 'global'], description: 'Restrict consolidation to one scope; omit for all.' },
      },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          created: { type: 'integer' },
          updated: { type: 'integer' },
          groups: { type: 'integer' },
          articles: { type: 'integer' },
        },
        required: ['created', 'updated', 'groups', 'articles'],
        additionalProperties: false,
      },
      render: (_args, value) => [{
        type: 'text',
        text: `Learned from memory: ${value.created} article(s) created, ${value.updated} updated, ${value.groups} tag group(s), ${value.articles} total.`,
      }],
    },
    async execute(args) {
      return learn(args?.scope === 'global' || args?.scope === 'project' ? args.scope : undefined)
    },
    presentCall: args => ({ card: 'generic', title: 'Learn from memory', kind: 'other', rawInput: { scope: args?.scope } }),
  })

  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], scope => {
      scope.webServer.register({
        kind: 'exact',
        path: '/dsh-knowledge/list',
        resource: async request => {
          const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
          if (request.method !== 'GET' && request.method !== 'HEAD') {
            return new Response(JSON.stringify({ error: 'method not allowed' }), { status: 405, headers })
          }
          return new Response(JSON.stringify({
            file,
            memoryFile: await memoryFile(),
            autoLearn: process.env.DSH_KNOWLEDGE_NO_WATCH !== '1',
            articles: articles
              .slice()
              .sort((left, right) => Number(right.updatedAt ?? 0) - Number(left.updatedAt ?? 0))
              .map(view),
          }), { headers })
        },
      })

      scope.webServer.register({
        kind: 'exact',
        path: '/dsh-knowledge/mutate',
        handler: async (request, response) => {
          const finish = (value, status = 200) => {
            response.statusCode = status
            response.setHeader('content-type', 'application/json; charset=utf-8')
            response.setHeader('cache-control', 'no-store')
            response.end(JSON.stringify(value))
          }
          if (request.method !== 'POST') {
            response.setHeader('allow', 'POST')
            finish({ error: 'method not allowed' }, 405)
            return
          }
          try {
            const chunks = []
            for await (const chunk of request) chunks.push(chunk)
            let body
            try {
              body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
            } catch {
              finish({ ok: false, error: 'invalid JSON body' }, 400)
              return
            }
            const op = body?.op
            if (op === 'learn') {
              const result = await learn(body?.scope === 'global' || body?.scope === 'project' ? body.scope : undefined)
              finish({ ok: true, result })
              return
            }
            if (op === 'forget') {
              const id = typeof body?.id === 'string' ? body.id : ''
              const before = articles.length
              articles = articles.filter(article => article.id !== id)
              if (articles.length === before) {
                finish({ ok: false, error: '没有这个条目' }, 400)
                return
              }
              await persist()
              finish({ ok: true })
              return
            }
            if (op === 'write') {
              const title = typeof body?.title === 'string' ? body.title.trim() : ''
              const text = typeof body?.body === 'string' ? body.body.trim() : ''
              if (title === '' || text === '') {
                finish({ ok: false, error: '标题和正文不能为空' }, 400)
                return
              }
              const tags = Array.isArray(body?.tags) ? body.tags.map(tag => String(tag).toLowerCase()).filter(Boolean) : []
              const existing = articles.find(article => article.title === title)
              const now = Date.now()
              if (existing !== undefined) {
                existing.body = text
                existing.tags = tags
                existing.updatedAt = now
              } else {
                articles.push({
                  id: `${now.toString(36)}-${randomUUID().slice(0, 6)}`,
                  title,
                  body: text,
                  tags,
                  scope: body?.scope === 'global' ? 'global' : 'project',
                  sources: [],
                  origin: 'manual',
                  createdAt: now,
                  updatedAt: now,
                })
              }
              await persist()
              finish({ ok: true })
              return
            }
            finish({ ok: false, error: `unknown op ${String(op)}` }, 400)
          } catch (error) {
            console.warn(`[knowledge] mutation failed: ${error?.message ?? error}`)
            finish({ ok: false, error: String(error?.message ?? error) }, 500)
          }
        },
      })
    })
  }

  // Follow the memory store so a finished memory extraction (Plan B) or an
  // explicit save consolidates itself, without the two plugins sharing a call.
  const memoryPath = await memoryFile()
  let lastMemoryMtime = 0
  let debounce
  const learnOnce = async reason => {
    try {
      const stat = await fsp.stat(memoryPath)
      if (stat.mtimeMs === lastMemoryMtime) return
      lastMemoryMtime = stat.mtimeMs
      const result = await learn(undefined)
      if (result.created > 0 || result.updated > 0) {
        console.info(`[knowledge] auto-learn (${reason}): +${result.created} ~${result.updated}`)
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') console.warn(`[knowledge] auto-learn skipped: ${error?.message ?? error}`)
    }
  }
  const scheduleLearn = reason => {
    clearTimeout(debounce)
    debounce = setTimeout(() => { void learnOnce(reason) }, AUTO_DEBOUNCE_MS)
    if (typeof debounce.unref === 'function') debounce.unref()
  }
  if (process.env.DSH_KNOWLEDGE_NO_WATCH !== '1' && typeof ctx.effect === 'function') {
    ctx.effect(() => {
      let watcher
      try {
        watcher = watch(path.dirname(memoryPath), { persistent: false }, (_event, name) => {
          if (name === null || String(name).startsWith(path.basename(memoryPath))) scheduleLearn('watch')
        })
      } catch (error) {
        console.warn(`[knowledge] watching the memory store failed: ${error?.message ?? error}`)
      }
      const interval = setInterval(() => { void learnOnce('interval') }, 60_000)
      if (typeof interval.unref === 'function') interval.unref()
      // Seed the baseline so startup does not rewrite every article.
      void fsp.stat(memoryPath).then(stat => { lastMemoryMtime = stat.mtimeMs }).catch(() => {})
      return () => {
        clearInterval(interval)
        clearTimeout(debounce)
        try { watcher?.close() } catch { /* already closed */ }
      }
    })
  }
}
