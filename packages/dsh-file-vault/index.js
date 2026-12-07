/**
 * File vault: keep files outside the sandbox.
 *
 * The DSH file sandbox fences model-facing writes to the workspace, an explicit
 * root, or a platform temp area, and a sandbox environment may be recycled. This
 * plugin copies chosen files into a persistent vault under the DSH home with its
 * own index, so they survive workspace resets, sandbox cleanup, and temp reaping,
 * and can be restored anywhere later.
 *
 * Vault root: `~/.dsh/keep` (DSH_VAULT_DIR overrides it).
 */

import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

export const name = 'file-vault'
export const inject = ['tools']

const STORE_VERSION = 1
/** Slugs are generated here and never accepted from the model as a path. */
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/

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

/** Vault directory. */
function vaultDir() {
  const explicit = process.env.DSH_VAULT_DIR
  if (explicit !== undefined && explicit !== '') return path.resolve(explicit)
  return path.join(resolveHome(), 'keep')
}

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

export async function apply(ctx) {
  const root = vaultDir()
  const indexPath = path.join(root, 'index.json')

  /** @type {Array<Record<string, any>>} */
  let entries = []
  try {
    const parsed = JSON.parse(await fsp.readFile(indexPath, 'utf8'))
    if (Array.isArray(parsed?.entries)) {
      entries = parsed.entries.filter(item => item !== null && typeof item === 'object' && SLUG_PATTERN.test(String(item.slug)))
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') console.warn(`[file-vault] ignoring unreadable index: ${error?.message ?? error}`)
  }

  const persist = async () => {
    await fsp.mkdir(root, { recursive: true })
    const temporary = `${indexPath}.${process.pid}.tmp`
    await fsp.writeFile(temporary, JSON.stringify({ version: STORE_VERSION, entries }, null, 2), 'utf8')
    await fsp.rename(temporary, indexPath)
  }

  /** Public projection of one entry. */
  const view = entry => ({
    slug: String(entry.slug),
    name: String(entry.name),
    size: Number(entry.size ?? 0),
    sizeLabel: sizeLabel(Number(entry.size ?? 0)),
    sha256: String(entry.sha256 ?? ''),
    savedAt: Number(entry.savedAt ?? 0),
    source: String(entry.source ?? ''),
  })

  /** Metadata path for one slug. */
  const fileOf = slug => path.join(root, slug, 'blob')

  /**
   * Copy one file into the vault.
   * @param sourcePath absolute source path.
   * @param name optional display name; defaults to the source basename.
   */
  const saveFile = async (sourcePath, name) => {
    if (typeof sourcePath !== 'string' || !path.isAbsolute(sourcePath)) {
      throw new Error('需要绝对路径的源文件')
    }
    const stat = await fsp.stat(sourcePath)
    if (!stat.isFile()) throw new Error('保管只接受单个文件，目录请先打包')
    const bytes = await fsp.readFile(sourcePath)
    const display = typeof name === 'string' && name.trim() !== '' ? name.trim() : path.basename(sourcePath)
    if (display.length > 120) throw new Error('名称过长（最多 120 字符）')

    const slug = `${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`
    await fsp.mkdir(path.join(root, slug), { recursive: true })
    await fsp.writeFile(fileOf(slug), bytes)
    const entry = {
      slug,
      name: display,
      size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      savedAt: Date.now(),
      source: sourcePath,
    }
    entries = [...entries, entry]
    await persist()
    return view(entry)
  }

  /** Restore one vaulted file to a target path. */
  const restoreEntry = async (slug, targetPath, force) => {
    if (!SLUG_PATTERN.test(String(slug ?? ''))) throw new Error('保管条目 id 无效')
    const entry = entries.find(item => item.slug === slug)
    if (entry === undefined) throw new Error(`没有 id 为 ${slug} 的保管条目`)
    if (typeof targetPath !== 'string' || !path.isAbsolute(targetPath)) throw new Error('需要绝对路径的目标位置')
    const bytes = await fsp.readFile(fileOf(slug))
    if (force !== true) {
      try {
        await fsp.access(targetPath)
        throw new Error(`目标已存在：${targetPath}（需要覆盖请传 force: true）`)
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error
      }
    }
    await fsp.mkdir(path.dirname(targetPath), { recursive: true })
    await fsp.writeFile(targetPath, bytes)
    const digest = createHash('sha256').update(bytes).digest('hex')
    return { slug, target: targetPath, size: bytes.length, sha256: digest, verified: digest === entry.sha256 }
  }

  /** Delete one vaulted file. */
  const removeEntry = async slug => {
    if (!SLUG_PATTERN.test(String(slug ?? ''))) throw new Error('保管条目 id 无效')
    const entry = entries.find(item => item.slug === slug)
    if (entry === undefined) throw new Error(`没有 id 为 ${slug} 的保管条目`)
    await fsp.rm(path.join(root, slug), { recursive: true, force: true })
    entries = entries.filter(item => item.slug !== slug)
    await persist()
    return { slug, removed: true }
  }

  /** Render rows for the Settings page. */
  const snapshot = () => ({
    root,
    entries: entries
      .slice()
      .sort((left, right) => Number(right.savedAt ?? 0) - Number(left.savedAt ?? 0))
      .map(view),
  })

  ctx.tools.register({
    name: 'vault_save',
    description: 'Copy one file into the file vault, a persistent store outside the workspace and sandbox under the DSH home (~/.dsh/keep). Use it for artifacts that must survive workspace resets, sandbox recycling, or temp cleanup. Returns the vault id.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute path of the file to keep.' },
        name: { type: 'string', description: 'Optional display name; defaults to the file name.' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          slug: { type: 'string' },
          name: { type: 'string' },
          size: { type: 'integer' },
          sizeLabel: { type: 'string' },
          sha256: { type: 'string' },
          savedAt: { type: 'integer' },
          source: { type: 'string' },
        },
        required: ['slug', 'name', 'size', 'sizeLabel', 'sha256', 'savedAt', 'source'],
        additionalProperties: false,
      },
      render: (_args, value) => [{ type: 'text', text: `Kept ${value.name} (${value.sizeLabel}) as ${value.slug}.` }],
    },
    async execute(args) {
      return saveFile(args?.path, args?.name)
    },
    presentCall: args => ({ card: 'generic', title: 'Keep file in vault', kind: 'other', rawInput: { path: args?.path } }),
  })

  ctx.tools.register({
    name: 'vault_list',
    description: 'List files kept in the file vault with their id, size, digest, source path, and save time. Call it before restoring or deleting so you act on real ids.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: {
        type: 'object',
        properties: {
          root: { type: 'string' },
          entries: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                slug: { type: 'string' },
                name: { type: 'string' },
                size: { type: 'integer' },
                sizeLabel: { type: 'string' },
                sha256: { type: 'string' },
                savedAt: { type: 'integer' },
                source: { type: 'string' },
              },
              required: ['slug', 'name', 'size', 'sizeLabel', 'sha256', 'savedAt', 'source'],
              additionalProperties: false,
            },
          },
        },
        required: ['root', 'entries'],
        additionalProperties: false,
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.entries.length === 0
          ? `Vault is empty (${value.root}).`
          : value.entries.map(item => `- ${item.slug} ${item.name} (${item.sizeLabel})${item.source === '' ? '' : ` ← ${item.source}`}`).join('\n'),
      }],
    },
    execute() {
      return Promise.resolve(snapshot())
    },
    presentCall: () => ({ card: 'generic', title: 'List vault', kind: 'read' }),
  })

  ctx.tools.register({
    name: 'vault_restore',
    description: 'Write one vaulted file back to an absolute target path, creating parent directories. Refuses to overwrite an existing file unless force is true, and reports whether the digest still matches what was saved.',
    parameters: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Vault id from vault_list.' },
        to: { type: 'string', description: 'Absolute destination path.' },
        force: { type: 'boolean', description: 'Overwrite an existing destination.' },
      },
      required: ['slug', 'to'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          slug: { type: 'string' },
          target: { type: 'string' },
          size: { type: 'integer' },
          sha256: { type: 'string' },
          verified: { type: 'boolean' },
        },
        required: ['slug', 'target', 'size', 'sha256', 'verified'],
        additionalProperties: false,
      },
      render: (_args, value) => [{
        type: 'text',
        text: `Restored ${value.slug} → ${value.target} (${value.size} bytes, digest ${value.verified ? 'matches' : 'DIFFERS'}).`,
      }],
    },
    async execute(args) {
      return restoreEntry(args?.slug, args?.to, args?.force === true)
    },
    presentCall: args => ({ card: 'generic', title: 'Restore from vault', kind: 'other', rawInput: { slug: args?.slug } }),
  })

  ctx.tools.register({
    name: 'vault_remove',
    description: 'Delete one file from the vault by id. The original file and any restored copies are untouched.',
    parameters: {
      type: 'object',
      properties: { slug: { type: 'string', description: 'Vault id from vault_list.' } },
      required: ['slug'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: { slug: { type: 'string' }, removed: { type: 'boolean' } },
        required: ['slug', 'removed'],
        additionalProperties: false,
      },
      render: (_args, value) => [{ type: 'text', text: `Removed ${value.slug} from the vault.` }],
    },
    async execute(args) {
      return removeEntry(args?.slug)
    },
    presentCall: args => ({ card: 'generic', title: 'Remove from vault', kind: 'delete', rawInput: { slug: args?.slug } }),
  })

  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], scope => {
      scope.webServer.register({
        kind: 'exact',
        path: '/dsh-vault/list',
        resource: async request => {
          if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'method not allowed' }, 405)
          return json(snapshot())
        },
      })

      scope.webServer.register({
        kind: 'exact',
        path: '/dsh-vault/mutate',
        handler: async (request, response) => {
          const finish = (value, status = 200) => {
            response.statusCode = status
            response.setHeader('content-type', 'application/json; charset=utf-8')
            response.setHeader('cache-control', 'no-store')
            response.end(JSON.stringify(value))
          }
          if (request.method !== 'POST') {
            response.setHeader('allow', 'POST')
            finish({ ok: false, error: 'method not allowed' }, 405)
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
            if (op === 'save') {
              finish({ ok: true, entry: await saveFile(body?.path, body?.name) })
              return
            }
            if (op === 'restore') {
              finish({ ok: true, result: await restoreEntry(body?.slug, body?.to, body?.force === true) })
              return
            }
            if (op === 'remove') {
              finish({ ok: true, result: await removeEntry(body?.slug) })
              return
            }
            finish({ ok: false, error: `unknown op ${String(op)}` }, 400)
          } catch (error) {
            const message = String(error?.message ?? error)
            const status = /需要绝对路径|保管只接受|名称过长|目标已存在|无效|没有 id/.test(message) ? 400 : 500
            console.warn(`[file-vault] ${message}`)
            finish({ ok: false, error: message }, status)
          }
        },
      })
    })
  }
}
