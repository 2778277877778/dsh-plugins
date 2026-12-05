/**
 * Cross-session memory for DeepSeek Harness.
 *
 * Plan A: the model (or a person) writes memories explicitly through tools.
 * No background model call is made; nothing is inferred automatically.
 *
 * Data lives in one JSON file outside the session log, because a session log may
 * not gain new event types. The file is a derived cache of user intent, never a
 * source of truth for the conversation, and deleting it is always safe.
 */

import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

export const name = 'memory'
export const inject = ['tools', 'systemPrompt', 'sessions', 'llm']

/** Injected-budget guards: keep the recall block small on every step. */
const MAX_INJECT_ENTRIES = 40
const MAX_INJECT_CHARS = 4000
/** Per-entry storage cap; longer text is rejected instead of silently cut. */
const MAX_ENTRY_CHARS = 2000
/** Placement among prompt sections; lower sorts earlier. */
const SECTION_ORDER = 45
const STORE_VERSION = 1

/**
 * Plan B (automatic extraction) limits. Extraction is a best-effort background
 * call: it never blocks a turn and every failure only logs.
 */
const AUTO = {
  /** Most facts accepted from one turn. */
  maxFactsPerCall: 3,
  /** Character budget for the framed turn transcript. */
  maxInputChars: 6000,
  /** Output cap for the extraction call. */
  maxOutputTokens: 400,
  /** End-to-end deadline for the extraction call. */
  timeoutMs: 30_000,
  /** Minimum gap between two extractions in one session. */
  throttleMs: 60_000,
}

/**
 * Resolve the Harness home directory that holds profile and plugin data.
 * @returns {string} absolute directory.
 */
function resolveHome() {
  const configured = process.env.DSH_HOME
  if (configured !== undefined && configured !== '') return configured
  const profileDirectory = process.env.DSH_PROFILE_DIR
  if (profileDirectory !== undefined && profileDirectory !== '') {
    return path.dirname(path.dirname(profileDirectory))
  }
  return path.join(os.homedir(), '.dsh')
}

/**
 * Resolve the memory file. One store per machine (memories describe the user,
 * not a profile), so profiles do not fragment what the model remembers.
 * DSH_MEMORY_FILE overrides the path for tests or a portable store.
 * @returns {string} absolute path of the JSON store.
 */
function resolveStoreFile() {
  const explicit = process.env.DSH_MEMORY_FILE
  if (explicit !== undefined && explicit !== '') return path.resolve(explicit)
  return path.join(resolveHome(), 'memory', 'memory.json')
}

/**
 * The first release named the file after the profile and fell back to
 * `default.json`, because a packaged Harness process does not export
 * DSH_PROFILE. Adopt that file once so no memory is lost on upgrade.
 * @param {string} file current store path.
 * @returns {string|undefined} legacy path to import when the store is absent.
 */
function legacyStoreFile(file) {
  if (path.basename(file) !== 'memory.json') return undefined
  return path.join(path.dirname(file), 'default.json')
}

/** Normalize a project path for comparison: absolute, lower-case on Windows. */
function normalizeProject(directory) {
  if (typeof directory !== 'string' || directory === '') return undefined
  const resolved = path.resolve(directory)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/**
 * One JSON-file store. The whole table is cached in memory so prompt assembly
 * never awaits I/O; mutations write atomically (temp file + rename).
 */
class MemoryStore {
  /**
   * @param {string} file absolute store path.
   * @param {string|undefined} legacyFile one older store to adopt when `file` is absent.
   */
  constructor(file, legacyFile) {
    this.file = file
    this.legacyFile = legacyFile
    /** @type {Array<Record<string, unknown>>} */
    this.entries = []
    /** @type {Record<string, unknown>} */
    this.settings = {}
    this.loaded = false
  }

  /**
   * Read one store file.
   * @param {string} file store path.
   * @returns {Promise<{entries: Array<Record<string, unknown>>, settings: Record<string, unknown>}|undefined>}
   *   parsed content, or undefined when unreadable.
   */
  async readEntries(file) {
    try {
      const text = await fsp.readFile(file, 'utf8')
      const parsed = JSON.parse(text)
      if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.entries)) return undefined
      return {
        entries: parsed.entries.filter(entry => entry !== null
          && typeof entry === 'object'
          && typeof entry.id === 'string'
          && typeof entry.text === 'string'),
        settings: parsed.settings !== null && typeof parsed.settings === 'object' ? parsed.settings : {},
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        console.warn(`[memory] ignoring unreadable store at ${file}: ${error?.message ?? error}`)
      }
      return undefined
    }
  }

  /** Read the store once, adopting the legacy file when the current one is absent. */
  async load() {
    if (this.loaded) return
    this.loaded = true
    const current = await this.readEntries(this.file)
    if (current !== undefined) {
      this.entries = current.entries
      this.settings = current.settings
      return
    }
    if (this.legacyFile === undefined) return
    const adopted = await this.readEntries(this.legacyFile)
    if (adopted === undefined || adopted.entries.length === 0) return
    this.entries = adopted.entries
    this.settings = adopted.settings
    try {
      await this.flush()
      console.warn(`[memory] adopted ${adopted.entries.length} entries from ${this.legacyFile}`)
    } catch (error) {
      console.warn(`[memory] could not migrate ${this.legacyFile}: ${error?.message ?? error}`)
    }
  }

  /** Persist the current table and settings atomically. */
  async flush() {
    await fsp.mkdir(path.dirname(this.file), { recursive: true })
    const payload = JSON.stringify({ version: STORE_VERSION, settings: this.settings, entries: this.entries }, null, 2)
    const temporary = `${this.file}.${process.pid}.tmp`
    await fsp.writeFile(temporary, payload, 'utf8')
    await fsp.rename(temporary, this.file)
  }

  /**
   * Persisted runtime toggle for automatic extraction. The install-time default
   * comes from the row config; this value wins once a user sets it.
   * @param {boolean} enabled next value.
   * @returns {Promise<void>} after the store is durable.
   */
  async setAutoExtract(enabled) {
    this.settings = { ...this.settings, autoExtract: enabled }
    await this.flush()
  }

  /**
   * Create or refresh one memory. Identical text in the same scope is updated,
   * not duplicated, so repeated saves stay idempotent.
   * @param {{text: string, scope: 'project'|'global', project?: string, tags: string[],
   *   source?: 'explicit'|'auto'}} input
   * @returns {Promise<{id: string, action: 'created'|'updated'}>}
   */
  async save(input) {
    const now = Date.now()
    const source = input.source === 'auto' ? 'auto' : 'explicit'
    const duplicate = this.entries.find(entry => entry.scope === input.scope
      && entry.text === input.text
      && (entry.project ?? null) === (input.project ?? null))
    if (duplicate !== undefined) {
      duplicate.tags = input.tags
      duplicate.updatedAt = now
      await this.flush()
      return { id: String(duplicate.id), action: 'updated' }
    }
    const id = `${now.toString(36)}-${randomUUID().slice(0, 8)}`
    this.entries.push({
      id,
      text: input.text,
      scope: input.scope,
      ...(input.project === undefined ? {} : { project: input.project }),
      tags: input.tags,
      source,
      createdAt: now,
      updatedAt: now,
    })
    await this.flush()
    return { id, action: 'created' }
  }

  /**
   * Lexical search over text and tags. An empty query lists everything.
   * @param {{query?: string, scope?: string, limit?: number, project?: string}} input
   * @returns {Array<Record<string, unknown>>} ranked entries.
   */
  search(input) {
    const limit = Math.min(Math.max(input.limit ?? 10, 1), 50)
    const words = (input.query ?? '').toLowerCase().split(/\s+/).filter(word => word !== '')
    const scored = []
    for (const entry of this.entries) {
      if (input.scope !== undefined && entry.scope !== input.scope) continue
      if (input.project !== undefined && entry.scope === 'project' && entry.project !== input.project) continue
      const haystack = `${entry.text} ${Array.isArray(entry.tags) ? entry.tags.join(' ') : ''}`.toLowerCase()
      let score = 0
      for (const word of words) {
        if (haystack.includes(word)) score += 3
      }
      if (words.length === 0) score = 1
      if (score === 0) continue
      scored.push({ entry, score })
    }
    scored.sort((left, right) => right.score - left.score
      || Number(right.entry.updatedAt ?? 0) - Number(left.entry.updatedAt ?? 0))
    return scored.slice(0, limit).map(item => item.entry)
  }

  /**
   * Delete one memory by id.
   * @param {string} id entry id.
   * @returns {Promise<boolean>} whether an entry was removed.
   */
  async forget(id) {
    const before = this.entries.length
    this.entries = this.entries.filter(entry => entry.id !== id)
    if (this.entries.length === before) return false
    await this.flush()
    return true
  }
}

/** Model-facing projection of one stored entry. */
function view(entry) {
  return {
    id: String(entry.id),
    text: String(entry.text),
    scope: entry.scope === 'project' ? 'project' : 'global',
    ...(typeof entry.project === 'string' ? { project: entry.project } : {}),
    tags: Array.isArray(entry.tags) ? entry.tags.map(String) : [],
    source: entry.source === 'auto' ? 'auto' : 'explicit',
    updatedAt: Number(entry.updatedAt ?? 0),
  }
}

/**
 * Compose the recall block for one assembly scope. Runs synchronously on every
 * model step, so it only reads the cache and never performs I/O.
 * @param {MemoryStore} store loaded store.
 * @param {{id?: string}|undefined} scope the agent scope of this assembly.
 * @param {(id: string) => (object|null)} sessionOf session lookup.
 * @returns {string} prompt text, or '' when nothing applies.
 */
function buildRecall(store, scope, sessionOf) {
  const sessionId = scope !== undefined && typeof scope.id === 'string' ? scope.id : undefined
  let project
  if (sessionId !== undefined) {
    const session = sessionOf(sessionId)
    project = normalizeProject(session?.header?.cwd)
  }
  const applicable = store.entries.filter(entry => entry.scope !== 'project'
    || (project !== undefined && entry.project === project))
  if (applicable.length === 0) return ''
  applicable.sort((left, right) => {
    const byScope = (left.scope === 'project' ? 0 : 1) - (right.scope === 'project' ? 0 : 1)
    return byScope !== 0 ? byScope : Number(right.updatedAt ?? 0) - Number(left.updatedAt ?? 0)
  })
  const lines = []
  let used = 0
  for (const entry of applicable.slice(0, MAX_INJECT_ENTRIES)) {
    const tag = entry.scope === 'project' ? '项目' : '全局'
    const line = `- [${tag}] ${String(entry.text).replace(/\s+/g, ' ').trim()}`
    if (used + line.length > MAX_INJECT_CHARS) break
    lines.push(line)
    used += line.length
  }
  if (lines.length === 0) return ''
  return [
    '## 长期记忆（memory）',
    '以下是此前保存的记忆，按“项目/全局”分级；由自动提炼写入的条目可能不准确。仅在相关时采用；与用户当前指令冲突时以当前指令为准。',
    '需要更多细节时调用 memory_search；用户要求忘记时调用 memory_forget。',
    ...lines,
  ].join('\n')
}

/**
 * Build the three memory tools bound to one store.
 * @param {MemoryStore} store loaded store.
 * @param {(agent: object) => string|undefined} projectOf current project of the calling agent.
 * @returns {Array<object>} registry-ready definitions.
 */
function buildTools(store, projectOf) {
  const save = {
    name: 'memory_save',
    description: 'Save one durable fact about the user, their environment, or this project so it survives into future sessions. Use it when the user states a lasting preference, a decision, or a constraint; do not save transient task state, secrets, or anything the user asked you not to keep. Identical text in the same scope refreshes the existing entry.',
    parameters: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description: `One self-contained fact in a single sentence. At most ${MAX_ENTRY_CHARS} characters.`,
        },
        scope: {
          type: 'string',
          enum: ['project', 'global'],
          description: 'project = only this working directory; global = every session. Defaults to project when the session has a directory, otherwise global.',
        },
        tags: {
          type: 'array',
          description: 'Optional lowercase keywords that help later search.',
          items: { type: 'string' },
        },
      },
      required: ['text'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          action: { type: 'string', enum: ['created', 'updated'] },
          scope: { type: 'string', enum: ['project', 'global'] },
          file: { type: 'string' },
        },
        required: ['id', 'action', 'scope', 'file'],
        additionalProperties: false,
      },
      render: (_args, value) => [{
        type: 'text',
        text: `${value.action === 'created' ? 'Saved' : 'Refreshed'} ${value.scope} memory ${value.id}.`,
      }],
    },
    async execute(args, exec) {
      const text = typeof args?.text === 'string' ? args.text.trim() : ''
      if (text === '') throw new Error('memory_save requires a non-empty `text`')
      if (text.length > MAX_ENTRY_CHARS) {
        throw new Error(`memory_save text is ${text.length} characters; the limit is ${MAX_ENTRY_CHARS}`)
      }
      const project = projectOf(exec.agent)
      const requested = args?.scope === 'global' || args?.scope === 'project' ? args.scope : undefined
      const scope = requested ?? (project === undefined ? 'global' : 'project')
      const tags = Array.isArray(args?.tags)
        ? args.tags.filter(tag => typeof tag === 'string' && tag.trim() !== '').map(tag => tag.trim().toLowerCase())
        : []
      const result = await store.save({ text, scope, ...(scope === 'project' ? { project } : {}), tags })
      return { ...result, scope, file: store.file }
    },
    presentCall: args => ({
      card: 'generic',
      title: 'Save memory',
      kind: 'edit',
      rawInput: { text: args?.text, scope: args?.scope },
    }),
  }

  const search = {
    name: 'memory_search',
    description: 'Search saved long-term memories by keyword. Returns the most relevant entries with their ids; an empty query lists the newest ones. Call it before assuming something is unknown, and before telling the user you do not remember.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Space-separated keywords. Omit to list recent entries.' },
        scope: { type: 'string', enum: ['project', 'global'], description: 'Restrict to one scope; omit for both.' },
        limit: { type: 'integer', description: 'Maximum entries to return (1-50, default 10).' },
      },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          entries: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                text: { type: 'string' },
                scope: { type: 'string', enum: ['project', 'global'] },
                project: { type: 'string' },
                tags: { type: 'array', items: { type: 'string' } },
                source: { type: 'string', enum: ['explicit', 'auto'] },
                updatedAt: { type: 'integer' },
              },
              required: ['id', 'text', 'scope', 'tags', 'source', 'updatedAt'],
              additionalProperties: false,
            },
          },
          total: { type: 'integer' },
        },
        required: ['entries', 'total'],
        additionalProperties: false,
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.total === 0
          ? 'No matching memory.'
          : value.entries.map(entry => `[${entry.scope}${entry.source === 'auto' ? '/auto' : ''}] ${entry.text} (${entry.id})`).join('\n'),
      }],
    },
    execute(args, exec) {
      const project = projectOf(exec.agent)
      const entries = store.search({
        query: typeof args?.query === 'string' ? args.query : undefined,
        scope: args?.scope === 'global' || args?.scope === 'project' ? args.scope : undefined,
        limit: typeof args?.limit === 'number' ? args.limit : undefined,
        project,
      })
      return Promise.resolve({ entries: entries.map(view), total: entries.length })
    },
    presentCall: args => ({
      card: 'generic',
      title: 'Search memory',
      kind: 'search',
      rawInput: { query: args?.query },
    }),
  }

  const forget = {
    name: 'memory_forget',
    description: 'Delete one saved memory by id. Use it when the user says a saved fact is wrong, outdated, or should not be remembered. Search first to obtain the id.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The entry id returned by memory_save or memory_search.' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: { deleted: { type: 'boolean' }, id: { type: 'string' } },
        required: ['deleted', 'id'],
        additionalProperties: false,
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.deleted ? `Forgot memory ${value.id}.` : `No memory with id ${value.id}.`,
      }],
    },
    async execute(args) {
      const id = typeof args?.id === 'string' ? args.id : ''
      if (id === '') throw new Error('memory_forget requires an `id`')
      return { deleted: await store.forget(id), id }
    },
    presentCall: args => ({
      card: 'generic',
      title: 'Forget memory',
      kind: 'delete',
      rawInput: { id: args?.id },
    }),
  }

  return [save, search, forget]
}

/** Collect the text of one message's content blocks. */
function textOf(message) {
  const content = Array.isArray(message?.content) ? message.content : []
  return content
    .filter(block => block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
    .trim()
}

/** System instruction for one extraction call. */
function extractionSystemPrompt(maxFacts) {
  return [
    'You maintain the long-term memory store of a coding assistant.',
    'Read the just-finished turn and propose durable facts worth remembering in future sessions.',
    'Rules:',
    '- Keep only stable preferences, constraints, decisions, environment facts, or recurring project conventions.',
    '- Never store secrets, credentials, one-off task state, code, or anything the user asked not to keep.',
    '- Never restate a fact already present in `existing`. Skip near-duplicates.',
    `- At most ${maxFacts} facts. Zero is a valid answer when the turn taught nothing durable.`,
    '- Output STRICT JSON, no prose and no Markdown fences:',
    '{"facts":[{"text":"...","scope":"project","tags":["..."]}]}',
    '- `text` is one self-contained sentence in the language the user writes, at most 300 characters.',
    '- `scope` is "project" when the fact only holds for this working directory, otherwise "global".',
  ].join('\n')
}

/**
 * Parse the model's fact list tolerantly: fences and prose around the JSON are
 * ignored, and malformed items are dropped instead of failing the whole call.
 * @param {string} raw model output.
 * @param {number} limit maximum accepted facts.
 * @returns {Array<{text: string, scope: 'project'|'global', tags: string[]}>} accepted facts.
 */
function parseFacts(raw, limit) {
  const text = String(raw ?? '')
  const start = text.indexOf('[')
  const end = text.lastIndexOf(']')
  const fromObject = start === -1 ? undefined : text.slice(start, end === -1 ? undefined : end + 1)
  let candidate
  if (fromObject !== undefined) {
    try {
      candidate = JSON.parse(fromObject)
    } catch {
      candidate = undefined
    }
  }
  if (candidate === undefined) {
    // Accept the documented object envelope as well as a bare array.
    const objectStart = text.indexOf('{')
    const objectEnd = text.lastIndexOf('}')
    if (objectStart === -1 || objectEnd <= objectStart) return []
    try {
      const parsed = JSON.parse(text.slice(objectStart, objectEnd + 1))
      candidate = Array.isArray(parsed?.facts) ? parsed.facts : []
    } catch {
      return []
    }
  }
  if (!Array.isArray(candidate)) return []
  const facts = []
  for (const item of candidate) {
    if (facts.length >= limit) break
    if (item === null || typeof item !== 'object') continue
    const factText = typeof item.text === 'string' ? item.text.trim() : ''
    if (factText === '' || factText.length > MAX_ENTRY_CHARS) continue
    const tags = Array.isArray(item.tags)
      ? item.tags.filter(tag => typeof tag === 'string' && tag.trim() !== '').slice(0, 5).map(tag => tag.trim().toLowerCase())
      : []
    facts.push({ text: factText, scope: item.scope === 'global' ? 'global' : 'project', tags })
  }
  return facts
}

/**
 * Mount the memory store, its tools, the recall section, and — when enabled —
 * the automatic extractor that reads each completed turn.
 * @param {import('@deepseek-ai/cordis').Context} ctx registrant context.
 * @param {{autoExtract?: boolean}|undefined} config bundle row config.
 * @returns {Promise<void>} after the store is loaded and registrations exist.
 */
export async function apply(ctx, config) {
  const storeFile = resolveStoreFile()
  const store = new MemoryStore(storeFile, legacyStoreFile(storeFile))
  await store.load()

  const configAuto = config !== null && typeof config === 'object' && config.autoExtract === true
  /** Effective switch: a runtime choice in the store wins over the row config. */
  const autoEnabled = () => (store.settings.autoExtract === undefined
    ? configAuto
    : store.settings.autoExtract === true)

  /** Resolve a calling agent's project directory through its live Session. */
  const projectOf = agent => {
    const id = agent !== null && typeof agent === 'object' ? agent.id : undefined
    if (typeof id !== 'string') return undefined
    try {
      return normalizeProject(ctx.sessions.get(id)?.header?.cwd)
    } catch {
      return undefined
    }
  }

  for (const tool of buildTools(store, projectOf)) ctx.tools.register(tool)

  ctx.tools.register({
    name: 'memory_auto',
    description: 'Turn automatic memory extraction on or off. When on, after each completed turn the harness makes one extra model call that proposes at most three durable facts and stores them with source `auto`. When off, only explicit memory_save calls create memories. Report the resulting state to the user.',
    parameters: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean', description: 'true enables automatic extraction; false disables it.' },
      },
      required: ['enabled'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          enabled: { type: 'boolean' },
          entries: { type: 'integer' },
          file: { type: 'string' },
        },
        required: ['enabled', 'entries', 'file'],
        additionalProperties: false,
      },
      render: (_args, value) => [{
        type: 'text',
        text: `Automatic memory extraction is now ${value.enabled ? 'ON' : 'OFF'} (${value.entries} entries stored).`,
      }],
    },
    async execute(args) {
      const enabled = args?.enabled === true
      await store.setAutoExtract(enabled)
      return { enabled, entries: store.entries.length, file: store.file }
    },
    presentCall: args => ({
      card: 'generic',
      title: 'Toggle automatic memory',
      kind: 'other',
      rawInput: { enabled: args?.enabled },
    }),
  })

  ctx.systemPrompt.section({
    name: 'memory:recall',
    order: SECTION_ORDER,
    text: context => {
      try {
        return buildRecall(store, context?.scope, id => {
          try {
            return ctx.sessions.get(id) ?? null
          } catch {
            return null
          }
        })
      } catch (error) {
        console.warn(`[memory] recall block skipped: ${error?.message ?? error}`)
        return ''
      }
    },
  })

  /** One turn's buffered transcript, keyed by session id. */
  const turnBuffers = new Map()
  /** Last extraction attempt per session, for throttling. */
  const lastAttempt = new Map()
  /** Extraction runs strictly one at a time so a burst of turns cannot fan out. */
  let chain = Promise.resolve()

  /** Resolve the route of the turn that just ended, else the process default. */
  const routeOf = session => {
    try {
      const config0 = session.requestHeader()?.config
      if (config0 !== undefined && typeof config0.provider === 'string' && typeof config0.model === 'string') {
        return { provider: config0.provider, model: config0.model }
      }
    } catch {
      // fall through to the process default
    }
    try {
      const selection = ctx.get('agentDefaultModel')?.currentSelection?.()
      if (selection !== undefined && typeof selection.provider === 'string' && typeof selection.model === 'string') {
        return { provider: selection.provider, model: selection.model }
      }
    } catch {
      // ignore
    }
    return undefined
  }

  /** One auxiliary model call: system + single user turn, text deltas only. */
  const askModel = async (route, system, input, sessionId) => {
    const signal = AbortSignal.timeout(AUTO.timeoutMs)
    const call = await ctx.llm.prepareCall({
      provider: route.provider,
      model: route.model,
      maxTokens: AUTO.maxOutputTokens,
    }, signal)
    const message = {
      role: 'user',
      id: randomUUID(),
      content: [{ type: 'text', text: input }],
      source: { kind: 'user' },
    }
    let text = ''
    for await (const chunk of call.stream({ ...call.config, messages: [message], system, sessionId, signal })) {
      if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
      if (chunk?.type === 'finish' && chunk.reason?.kind !== 'stop') {
        throw new Error(`extraction call finished with ${chunk.reason?.kind ?? 'unknown'}`)
      }
    }
    return text
  }

  /** Extract and persist facts from one finished turn. */
  const extract = async (session, buffer) => {
    if (!autoEnabled()) return
    const route = routeOf(session)
    if (route === undefined) throw new Error('no model route is available for extraction')
    const project = normalizeProject(session.header?.cwd)
    const existing = store.search({ limit: 20, project })
    const payload = {
      existing: existing.map(entry => ({ text: String(entry.text), scope: entry.scope })),
      turn: { user: buffer.user, assistant: buffer.assistant },
    }
    const input = JSON.stringify(payload).slice(0, AUTO.maxInputChars)
    const raw = await askModel(route, extractionSystemPrompt(AUTO.maxFactsPerCall), input, session.id)
    const facts = parseFacts(raw, AUTO.maxFactsPerCall)
    let saved = 0
    for (const fact of facts) {
      const scope = fact.scope === 'global' ? 'global' : (project === undefined ? 'global' : 'project')
      const result = await store.save({
        text: fact.text,
        scope,
        ...(scope === 'project' ? { project } : {}),
        tags: fact.tags,
        source: 'auto',
      })
      if (result.action === 'created') saved += 1
    }
    if (saved > 0) console.info(`[memory] auto-extraction stored ${saved} fact(s) for ${session.id}`)
  }

  /** Queue one extraction, unless this session is throttled or ineligible. */
  const schedule = (session, buffer) => {
    const now = Date.now()
    if (now - (lastAttempt.get(session.id) ?? 0) < AUTO.throttleMs) return
    if (session.header?.origin === 'subagent' || (session.header?.delegationDepth ?? 0) > 0) return
    if (buffer.user.length === 0 || buffer.assistant.length === 0) return
    lastAttempt.set(session.id, now)
    chain = chain
      .then(() => extract(session, buffer))
      .catch(error => console.warn(`[memory] auto-extraction skipped: ${error?.message ?? error}`))
  }

  ctx.on('session/event', (session, event) => {
    try {
      if (event.type === 'turn/start') {
        turnBuffers.set(session.id, { turn: event.data?.turn ?? 0, user: [], assistant: [] })
        return
      }
      if (event.type === 'user/message') {
        const buffer = turnBuffers.get(session.id)
        if (buffer !== undefined) buffer.user.push(textOf(event.data))
        return
      }
      if (event.type === 'assistant/message') {
        const buffer = turnBuffers.get(session.id)
        if (buffer !== undefined) buffer.assistant.push(textOf(event.data?.message))
        return
      }
      if (event.type !== 'turn/end') return
      const buffer = turnBuffers.get(session.id)
      turnBuffers.delete(session.id)
      if (buffer === undefined) return
      if (event.data?.reason?.kind !== 'completed') return
      schedule(session, buffer)
    } catch (error) {
      console.warn(`[memory] turn observer failed: ${error?.message ?? error}`)
    }
  })

  /**
   * The settings page has no session of its own, so a "project" write from the
   * UI lands in the most recently created session's working directory.
   */
  const activeProject = () => {
    try {
      const candidates = ctx.sessions.list().filter(session => typeof session.header?.cwd === 'string')
      candidates.sort((left, right) => (right.header?.createdAt ?? 0) - (left.header?.createdAt ?? 0))
      return normalizeProject(candidates[0]?.header?.cwd)
    } catch {
      return undefined
    }
  }

  /** JSON response helper for the settings page route. */
  const json = (value, status = 200) => new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })

  /** Everything the settings panel renders, in one payload. */
  const snapshot = () => ({
    file: store.file,
    autoExtract: autoEnabled(),
    entries: store.entries.map(view),
  })

  if (typeof ctx.inject === 'function') {
    // Optional: headless profiles have no HTTP carrier, and the tools still work there.
    ctx.inject(['webServer'], scope => {
      // Resource routes answer GET/HEAD only; the carrier rejects other methods
      // with 405 before the handler runs. Mutations therefore use a handler
      // route, which owns the raw request and response.
      scope.webServer.register({
        kind: 'exact',
        path: '/dsh-memory/list',
        resource: async request => {
          if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'method not allowed' }, 405)
          return json(snapshot())
        },
      })

      scope.webServer.register({
        kind: 'exact',
        path: '/dsh-memory/mutate',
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
              finish({ error: 'invalid JSON body' }, 400)
              return
            }
            const op = body?.op
            if (op === 'save') {
              const text = typeof body.text === 'string' ? body.text.trim() : ''
              if (text === '') {
                finish({ error: 'text is required' }, 400)
                return
              }
              const requested = body.scope === 'global' ? 'global' : 'project'
              const project = activeProject()
              const targetScope = requested === 'project' && project !== undefined ? 'project' : 'global'
              await store.save({
                text,
                scope: targetScope,
                ...(targetScope === 'project' ? { project } : {}),
                tags: Array.isArray(body.tags) ? body.tags.filter(tag => typeof tag === 'string') : [],
                source: 'explicit',
              })
              finish(snapshot())
              return
            }
            if (op === 'forget') {
              if (typeof body.id !== 'string') {
                finish({ error: 'id is required' }, 400)
                return
              }
              await store.forget(body.id)
              finish(snapshot())
              return
            }
            if (op === 'auto') {
              await store.setAutoExtract(body.enabled === true)
              finish(snapshot())
              return
            }
            finish({ error: `unknown op ${String(op)}` }, 400)
          } catch (error) {
            console.warn(`[memory] settings mutation failed: ${error?.message ?? error}`)
            finish({ error: String(error?.message ?? error) }, 500)
          }
        },
      })
    })
  }
}
