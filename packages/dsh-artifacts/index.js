/**
 * Artifacts bar: list finished products in the session workspace.
 *
 * The bar itself is a client slot in the conversation header; this half answers
 * `GET /dsh-artifacts/list` with the files that actually exist in the current
 * workspace, newest first. It reads the session's committed working directory
 * from `workingDirectory` (falling back to the newest Session header) and walks
 * a bounded depth so a huge tree cannot stall the page.
 */

import { promises as fsp } from 'node:fs'
import path from 'node:path'

export const name = 'artifacts'
export const inject = ['tools']

/** Directories that never hold products. */
const SKIP_DIRS = new Set(['node_modules', '.git', '.dsh', '.plugin-manager', '.next', 'dist', 'build', 'out'])
/** Walk budget: depth 3 covers typical `docs/x/y.pdf` layouts. */
const MAX_DEPTH = 3
const MAX_FILES = 400
const MAX_ITEMS = 40

/** Compact byte label. */
function sizeLabel(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${bytes} B`
}

/** JSON response helper. */
function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

export function apply(ctx) {
  const sessions = () => (typeof ctx.get === 'function' ? ctx.get('sessions') : undefined)
  const workingDirectory = () => (typeof ctx.get === 'function' ? ctx.get('workingDirectory') : undefined)
  const agents = () => (typeof ctx.get === 'function' ? ctx.get('agents') : undefined)

  /**
   * Resolve the workspace the bar should describe.
   * Prefers the newest Session's committed directory, then the deployment default.
   */
  const workspaceOf = sessionId => {
    const registry = sessions()
    const all = (() => {
      try {
        return registry?.list?.() ?? []
      } catch {
        return []
      }
    })()
    const pick = typeof sessionId === 'string' && sessionId !== ''
      ? all.find(session => String(session?.id) === sessionId)
      : all.slice().sort((left, right) => Number(right?.header?.createdAt ?? 0) - Number(left?.header?.createdAt ?? 0))[0]
    const cwd = pick?.header?.cwd
    if (typeof cwd === 'string' && cwd !== '') {
      // A live agent's directory is authoritative when it has moved.
      const agent = agents()?.get?.(String(pick?.id ?? ''))
      const live = agent === undefined ? undefined : (() => {
        try {
          return workingDirectory()?.get?.(pick)
        } catch {
          return undefined
        }
      })()
      return typeof live === 'string' && live !== '' ? live : cwd
    }
    try {
      const fallback = workingDirectory()?.defaultDirectory
      if (typeof fallback === 'string' && fallback !== '') return fallback
    } catch {
      // fall through
    }
    return process.cwd()
  }

  /** Walk the workspace, newest files first. */
  const collect = async (root, limit) => {
    const found = []
    const walk = async (directory, depth) => {
      if (found.length >= MAX_FILES) return
      let entries = []
      try {
        entries = await fsp.readdir(directory, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        if (found.length >= MAX_FILES) return
        const absolute = path.join(directory, entry.name)
        if (entry.isDirectory()) {
          if (depth < MAX_DEPTH && !SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) await walk(absolute, depth + 1)
          continue
        }
        if (!entry.isFile()) continue
        if (entry.name.startsWith('.')) continue
        let stat
        try {
          stat = await fsp.stat(absolute)
        } catch {
          continue
        }
        found.push({
          name: entry.name,
          rel: path.relative(root, absolute).replace(/\\/g, '/'),
          size: stat.size,
          sizeLabel: sizeLabel(stat.size),
          mtime: stat.mtimeMs,
          ext: path.extname(entry.name).replace('.', '').toLowerCase(),
        })
      }
    }
    await walk(root, 0)
    found.sort((left, right) => right.mtime - left.mtime)
    return found.slice(0, Math.min(Math.max(limit, 1), MAX_ITEMS))
  }

  /** Snapshot used by the bar and the tool. */
  const snapshot = async (sessionId, limit) => {
    const cwd = workspaceOf(sessionId)
    const items = await collect(cwd, limit ?? MAX_ITEMS)
    return { cwd, total: items.length, items }
  }

  ctx.tools.register({
    name: 'artifacts_list',
    description: 'List files in the current conversation workspace, newest first, with sizes. Use it to answer what was produced, then point the user at the artifacts bar above the conversation.',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'integer', description: 'Maximum files (1-40, default 20).' },
        sessionId: { type: 'string', description: 'Optional session whose workspace to inspect.' },
      },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          cwd: { type: 'string' },
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                rel: { type: 'string' },
                sizeLabel: { type: 'string' },
                mtime: { type: 'integer' },
              },
              required: ['name', 'rel', 'sizeLabel', 'mtime'],
              additionalProperties: false,
            },
          },
        },
        required: ['cwd', 'items'],
        additionalProperties: false,
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.items.length === 0
          ? `No files in ${value.cwd}.`
          : `${value.cwd}\n${value.items.map(item => `- ${item.rel} (${item.sizeLabel})`).join('\n')}`,
      }],
    },
    async execute(args) {
      const limit = typeof args?.limit === 'number' ? args.limit : 20
      const snapshotValue = await snapshot(args?.sessionId, limit)
      return { cwd: snapshotValue.cwd, items: snapshotValue.items.map(item => ({ name: item.name, rel: item.rel, sizeLabel: item.sizeLabel, mtime: Math.round(item.mtime) })) }
    },
    presentCall: () => ({ card: 'generic', title: 'List artifacts', kind: 'read' }),
  })

  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], scope => {
      scope.webServer.register({
        kind: 'exact',
        path: '/dsh-artifacts/list',
        resource: async request => {
          if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'method not allowed' }, 405)
          try {
            const url = new URL(request.url, 'http://localhost')
            const requested = Number(url.searchParams.get('limit'))
            const limit = Number.isFinite(requested) && requested > 0 ? requested : MAX_ITEMS
            return json({ ...(await snapshot(url.searchParams.get('sessionId') ?? undefined, limit)), generatedAt: Date.now() })
          } catch (error) {
            console.warn(`[artifacts] listing failed: ${error?.message ?? error}`)
            return json({ error: String(error?.message ?? error) }, 500)
          }
        },
      })
    })
  }
}
