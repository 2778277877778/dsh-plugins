/**
 * Guarded workspace creation.
 *
 * The request is the point: creating a workspace is a decision the user must make
 * explicitly, so this plugin never creates a directory on its own. A tool call
 * parks a pending request, the Client half shows it as a full-screen dialog, and
 * only an approve answer from that dialog lets the Host create the directory.
 * Full filesystem permissions do not bypass it — the gate is in the tool, not in
 * the sandbox.
 */

import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

export const name = 'workspace-guard'
export const inject = ['tools']

/** How long one request may wait for the user before it is denied. */
const APPROVAL_TIMEOUT_MS = Number(process.env.DSH_WORKSPACE_APPROVAL_TIMEOUT_MS) || 180_000

/** JSON response helper. */
function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

export function apply(ctx) {
  /** One request at a time: a second create while one is pending is an error. */
  let pending

  /** Public projection of the pending request. */
  const pendingView = () => (pending === undefined
    ? null
    : {
        id: pending.id,
        path: pending.path,
        reason: pending.reason,
        createdAt: pending.createdAt,
        expiresAt: pending.createdAt + APPROVAL_TIMEOUT_MS,
      })

  /**
   * Park a request and wait for the dialog's answer.
   * @param target absolute directory path.
   * @param reason why the workspace is needed.
   * @returns whether the user approved.
   */
  const ask = (target, reason) => {
    if (pending !== undefined) {
      throw new Error('已经有一个工作区请求在等待确认，先处理它')
    }
    const request = { id: randomUUID(), path: target, reason, createdAt: Date.now() }
    return new Promise(resolve => {
      let settled = false
      const finish = allow => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        pending = undefined
        resolve(allow)
      }
      const timer = setTimeout(() => finish(false), APPROVAL_TIMEOUT_MS)
      pending = { ...request, resolve: finish }
      // Keep the resolver reachable for the decision route.
      request.resolve = finish
    })
  }

  /** Answer the pending request from the Client half. */
  const decide = (id, allow) => {
    if (pending === undefined) throw new Error('没有等待确认的工作区请求')
    if (pending.id !== id) throw new Error('请求 id 不匹配（可能已经超时或换了新请求）')
    pending.resolve(allow === true)
    return true
  }

  ctx.tools.register({
    name: 'workspace_create',
    description: 'Create a new workspace directory, but only after the user approves a full-screen confirmation dialog. This holds for every permission mode, including danger-full-access: the gate is inside this tool, so the directory is never created silently. Returns the created path, or a denial with the reason.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute directory path to create.' },
        reason: { type: 'string', description: 'One line telling the user why this workspace is needed.' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          created: { type: 'boolean' },
          path: { type: 'string' },
          reason: { type: 'string' },
          detail: { type: 'string' },
        },
        required: ['created', 'path', 'reason', 'detail'],
        additionalProperties: false,
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.created
          ? `Workspace created at ${value.path}.`
          : `Workspace request for ${value.path} was not approved (${value.reason}). ${value.detail}`,
      }],
    },
    async execute(args) {
      const target = typeof args?.path === 'string' ? args.path.trim() : ''
      if (!path.isAbsolute(target)) throw new Error('需要绝对路径的工作区目录')
      const reason = typeof args?.reason === 'string' && args.reason.trim() !== ''
        ? args.reason.trim().slice(0, 200)
        : '模型请求新建工作区'

      // Nothing to decide when the directory is already there.
      try {
        const stat = await fsp.stat(target)
        if (stat.isDirectory()) {
          return { created: false, path: target, reason: 'exists', detail: '目录已存在，没有进行任何创建。' }
        }
        throw new Error('目标路径已存在且不是目录')
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error
      }

      const approved = await ask(target, reason)
      if (!approved) {
        return { created: false, path: target, reason: 'denied', detail: '用户没有批准（或请求超时），目录未创建。' }
      }
      await fsp.mkdir(target, { recursive: true })
      return { created: true, path: target, reason: 'approved', detail: '用户已批准，目录已创建。' }
    },
    presentCall: args => ({ card: 'generic', title: 'Create workspace (needs approval)', kind: 'other', rawInput: { path: args?.path } }),
  })

  ctx.tools.register({
    name: 'workspace_status',
    description: 'Report whether a workspace creation request is currently waiting for the user, and what it would create.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: {
        type: 'object',
        properties: {
          pending: {
            oneOf: [
              { type: 'null' },
              {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  path: { type: 'string' },
                  reason: { type: 'string' },
                  createdAt: { type: 'integer' },
                  expiresAt: { type: 'integer' },
                },
                required: ['id', 'path', 'reason', 'createdAt', 'expiresAt'],
                additionalProperties: false,
              },
            ],
          },
        },
        required: ['pending'],
        additionalProperties: false,
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.pending === null ? 'No workspace request is waiting.' : `Waiting for approval: ${value.pending.path} (${value.pending.reason}).`,
      }],
    },
    execute() {
      return Promise.resolve({ pending: pendingView() })
    },
    presentCall: () => ({ card: 'generic', title: 'Workspace request status', kind: 'read' }),
  })

  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], scope => {
      scope.webServer.register({
        kind: 'exact',
        path: '/dsh-workspace/pending',
        resource: async request => {
          if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'method not allowed' }, 405)
          return json({ pending: pendingView() })
        },
      })

      scope.webServer.register({
        kind: 'exact',
        path: '/dsh-workspace/decide',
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
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
            decide(body?.id, body?.allow === true)
            finish({ ok: true })
          } catch (error) {
            finish({ ok: false, error: String(error?.message ?? error) }, 400)
          }
        },
      })
    })
  }
}
