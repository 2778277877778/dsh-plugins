/**
 * Connector management for MCP servers.
 *
 * DeepSeek Harness already ships an MCP client and a manager: configured rows
 * come from the profile, and a plugin may contribute extra servers for its own
 * lifetime with `mcpManager.register(name, entry)`. This bundle keeps a small
 * JSON store of connectors the user added from Settings, registers them at
 * startup, and exposes list/add/remove/restart/probe over one local route.
 *
 * Secrets stay here: request-header values are stored on disk but never
 * returned to the browser, which only sees header names.
 */

import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const name = 'mcp-hub'
export const inject = ['tools']

/** Connector name rule, identical to the MCP client's `serverName`. */
const NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/
const STORE_VERSION = 1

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

/** Store path; DSH_CONNECTORS_FILE overrides it. */
function storeFile() {
  const explicit = process.env.DSH_CONNECTORS_FILE
  if (explicit !== undefined && explicit !== '') return path.resolve(explicit)
  return path.join(resolveHome(), 'connectors.json')
}

/** Human status text for one managed-server view. */
function statusOf(status) {
  if (status === null || typeof status !== 'object') return { state: 'unknown', text: '未知' }
  switch (status.state) {
    case 'connected':
      return { state: 'connected', text: `已连接 · ${status.toolCount ?? 0} 个工具`, toolCount: status.toolCount ?? 0 }
    case 'connecting':
      return { state: 'connecting', text: '连接中…' }
    case 'reconnecting':
      return { state: 'reconnecting', text: `重连中 ${status.attempt ?? 0}/${status.maxAttempts ?? '?'}` }
    case 'waiting-credentials':
      return { state: 'failed', text: `等待凭据：${status.lastError ?? ''}` }
    case 'disabled':
      return { state: 'disabled', text: '已停用' }
    case 'closed':
      return { state: 'closed', text: '已关闭' }
    case 'failed':
      return { state: 'failed', text: `${status.reason ?? '失败'}${status.lastError ? `：${status.lastError}` : ''}` }
    default:
      return { state: String(status.state ?? 'unknown'), text: String(status.state ?? '未知') }
  }
}

/** Masked target description for one stored connector. */
function targetOf(definition) {
  if (definition.transport === 'stdio') {
    const args = Array.isArray(definition.args) ? definition.args.join(' ') : ''
    return `${definition.command ?? ''}${args === '' ? '' : ` ${args}`}`
  }
  return definition.url ?? ''
}

/** Build the manager entry from one stored definition. */
function entryOf(definition) {
  const entry = { serverName: definition.name, transport: definition.transport }
  if (definition.transport === 'stdio') {
    entry.command = definition.command
    if (Array.isArray(definition.args) && definition.args.length > 0) entry.args = definition.args
    if (definition.env !== undefined && Object.keys(definition.env).length > 0) entry.env = definition.env
    if (typeof definition.cwd === 'string' && definition.cwd !== '') entry.cwd = definition.cwd
  } else {
    entry.url = definition.url
    if (definition.headers !== undefined && Object.keys(definition.headers).length > 0) entry.headers = definition.headers
  }
  if (typeof definition.toolCallTimeoutMs === 'number') entry.toolCallTimeoutMs = definition.toolCallTimeoutMs
  return entry
}

/** Validate one connector submitted from Settings. */
function validate(body) {
  const definition = {}
  const nameValue = typeof body?.name === 'string' ? body.name.trim() : ''
  if (!NAME_PATTERN.test(nameValue)) throw new Error('名称需匹配 [A-Za-z0-9_-]{1,32}')
  definition.name = nameValue
  const transport = body?.transport === 'stdio' ? 'stdio' : (body?.transport === 'streamable-http' ? 'streamable-http' : undefined)
  if (transport === undefined) throw new Error('传输方式只能是 streamable-http 或 stdio')
  definition.transport = transport
  if (transport === 'streamable-http') {
    const url = typeof body?.url === 'string' ? body.url.trim() : ''
    if (!/^https?:\/\//i.test(url)) throw new Error('URL 必须以 http:// 或 https:// 开头')
    definition.url = url
    const headers = parseHeaders(body?.headers)
    if (Object.keys(headers).length > 0) definition.headers = headers
  } else {
    const command = typeof body?.command === 'string' ? body.command.trim() : ''
    if (command === '') throw new Error('stdio 连接器需要可执行命令')
    definition.command = command
    const args = typeof body?.args === 'string' ? body.args.trim() : ''
    if (args !== '') definition.args = args.split(/\s+/)
  }
  const timeout = Number(body?.toolCallTimeoutMs)
  if (Number.isFinite(timeout) && timeout > 0) definition.toolCallTimeoutMs = Math.min(Math.round(timeout), 600_000)
  return definition
}

/** Parse "Header: value" lines into a header map. */
function parseHeaders(raw) {
  const headers = {}
  if (typeof raw !== 'string') return headers
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed === '') continue
    const separator = trimmed.indexOf(':')
    if (separator <= 0) throw new Error(`请求头行格式应为 "名称: 值"，收到 ${JSON.stringify(trimmed)}`)
    headers[trimmed.slice(0, separator).trim()] = trimmed.slice(separator + 1).trim()
  }
  return headers
}

/** JSON response helper. */
function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

/**
 * Load the connector store, register everything in it, and serve management
 * routes for the Settings page.
 * @param {import('@deepseek-ai/cordis').Context} ctx registrant context.
 */
export async function apply(ctx) {
  const file = storeFile()
  /** @type {Array<Record<string, any>>} */
  let definitions = []
  try {
    const parsed = JSON.parse(await fsp.readFile(file, 'utf8'))
    if (Array.isArray(parsed?.connectors)) {
      definitions = parsed.connectors.filter(item => item !== null && typeof item === 'object' && NAME_PATTERN.test(item.name))
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') console.warn(`[connectors] ignoring unreadable store: ${error?.message ?? error}`)
  }

  /** Name → disposer of the live registration this plugin owns. */
  const registered = new Map()
  /** Last registration/probe failure per connector name. */
  const failures = new Map()

  const manager = () => (typeof ctx.get === 'function' ? ctx.get('mcpManager') : undefined)

  const persist = async () => {
    await fsp.mkdir(path.dirname(file), { recursive: true })
    const temporary = `${file}.${process.pid}.tmp`
    await fsp.writeFile(temporary, JSON.stringify({ version: STORE_VERSION, connectors: definitions }, null, 2), 'utf8')
    await fsp.rename(temporary, file)
  }

  /** Register one stored definition with the manager, replacing a live one. */
  const attach = name => {
    const definition = definitions.find(item => item.name === name)
    if (definition === undefined) return
    if (definition.enabled === false) {
      detach(name)
      return
    }
    const mcp = manager()
    if (mcp === undefined) {
      failures.set(name, '当前装配没有 mcpManager')
      return
    }
    registered.get(name)?.()
    try {
      registered.set(name, mcp.register(name, entryOf(definition)))
      failures.delete(name)
    } catch (error) {
      registered.delete(name)
      failures.set(name, String(error?.message ?? error))
    }
  }

  /** Drop one live registration. */
  const detach = name => {
    const dispose = registered.get(name)
    registered.delete(name)
    try {
      dispose?.()
    } catch (error) {
      console.warn(`[connectors] detaching ${name} failed: ${error?.message ?? error}`)
    }
  }

  for (const definition of definitions) attach(definition.name)

  /**
   * Validate, persist, and connect one connector. Shared by the Settings route
   * and the agent tools so both surfaces act on the same store.
   */
  const addDefinition = async raw => {
    const definition = validate(raw)
    const mcp = manager()
    if (mcp === undefined) throw new Error('当前装配没有 mcpManager')
    const taken = (() => {
      try {
        return mcp.list().some(view => view.name === definition.name)
      } catch {
        return false
      }
    })()
    if (taken || definitions.some(item => item.name === definition.name)) {
      throw new Error(`名称 ${definition.name} 已被占用`)
    }
    definitions = [...definitions, { ...definition, enabled: true }]
    await persist()
    attach(definition.name)
    return definition
  }

  /** Turn one stored connector on or off, keeping its definition durable. */
  const setEnabled = async (name, enabled) => {
    const definition = definitions.find(item => item.name === name)
    if (definition === undefined) throw new Error(`没有名为 ${name} 的连接器`)
    definition.enabled = enabled === true
    await persist()
    attach(name)
    return definition
  }

  /** Probe one connector without disturbing its live instance. */
  const probeOf = async name => {
    const mcp = manager()
    if (mcp === undefined) throw new Error('当前装配没有 mcpManager')
    return mcp.probe(name, { timeoutMs: 8000 })
  }

  /** Everything the Settings page renders. */
  const snapshot = () => {
    const views = (() => {
      try {
        return manager()?.list() ?? []
      } catch {
        return []
      }
    })()
    const rows = views.map(view => {
      const definition = definitions.find(item => item.name === view.name)
      return {
        name: String(view.name),
        kind: definition === undefined ? (view.configured ? 'configured' : 'managed') : 'custom',
        transport: definition?.transport ?? (view.configured ? 'configured' : '—'),
        target: definition === undefined ? '' : targetOf(definition),
        headers: definition?.headers === undefined ? [] : Object.keys(definition.headers),
        status: statusOf(view.status),
        removable: definition !== undefined,
        enabled: definition === undefined ? true : definition.enabled !== false,
      }
    })
    // Profile rows that use the standalone MCP client do not appear in the
    // manager list; read them from the Loader configuration instead.
    let profileScan = { available: false, entries: 0, matched: 0 }
    try {
      const editor = typeof ctx.get === 'function' ? ctx.get('configEditor') : undefined
      const entries = typeof editor?.entries === 'function' ? editor.entries() : []
      profileScan = { available: editor !== undefined, entries: entries.length, matched: 0 }
      for (const entry of entries) {
        const moduleName = entry?.options?.name ?? entry?.name
        if (moduleName !== '@deepseek-ai/dsh-mcp-client') continue
        const config = entry?.options?.config ?? entry?.config ?? {}
        const serverName = typeof config.serverName === 'string' ? config.serverName : undefined
        if (serverName === undefined || rows.some(row => row.name === serverName)) continue
        profileScan.matched += 1
        const transport = config.transport === 'stdio' ? 'stdio' : 'streamable-http'
        const target = transport === 'stdio'
          ? `${config.command ?? ''}${Array.isArray(config.args) && config.args.length > 0 ? ` ${config.args.join(' ')}` : ''}`
          : String(config.url ?? '')
        rows.push({
          name: serverName,
          kind: 'configured',
          transport,
          target,
          headers: config.headers !== null && typeof config.headers === 'object' ? Object.keys(config.headers) : [],
          status: { state: 'external', text: '配置档案 · 独立 MCP 客户端接入' },
          removable: false,
          enabled: true,
        })
      }
    } catch (error) {
      console.warn(`[connectors] reading profile rows failed: ${error?.message ?? error}`)
    }
    for (const definition of definitions) {      if (rows.some(row => row.name === definition.name)) continue
      const failure = failures.get(definition.name)
      rows.push({
        name: definition.name,
        kind: 'custom',
        transport: definition.transport,
        target: targetOf(definition),
        headers: definition.headers === undefined ? [] : Object.keys(definition.headers),
        status: { state: 'failed', text: failure === undefined ? '未注册' : failure },
        removable: true,
        enabled: definition.enabled !== false,
      })
    }
    return { file, connectors: rows, canManage: manager() !== undefined, profileScan }
  }

  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], scope => {
      scope.webServer.register({
        kind: 'exact',
        path: '/dsh-mcp-hub/list',
        resource: async request => {
          if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'method not allowed' }, 405)
          return json(snapshot())
        },
      })

      scope.webServer.register({
        kind: 'exact',
        path: '/dsh-mcp-hub/mutate',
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
            const mcp = manager()

            if (op === 'add') {
              if (mcp === undefined) {
                finish({ ok: false, error: '当前装配没有 mcpManager' }, 400)
                return
              }
              let definition
              try {
                definition = validate(body)
              } catch (error) {
                finish({ ok: false, error: String(error?.message ?? error) }, 400)
                return
              }
              const taken = (() => {
                try {
                  return mcp.list().some(view => view.name === definition.name)
                } catch {
                  return false
                }
              })()
              if (taken || definitions.some(item => item.name === definition.name)) {
                finish({ ok: false, error: `名称 ${definition.name} 已被占用` }, 400)
                return
              }
              definitions = [...definitions, definition]
              try {
                await persist()
              } catch (error) {
                definitions = definitions.filter(item => item !== definition)
                finish({ ok: false, error: `保存失败：${String(error?.message ?? error)}` }, 500)
                return
              }
              attach(definition.name)
              finish({ ok: true, ...snapshot() })
              return
            }

            if (op === 'remove') {
              const nameValue = typeof body?.name === 'string' ? body.name : ''
              const definition = definitions.find(item => item.name === nameValue)
              if (definition === undefined) {
                finish({ ok: false, error: '只能移除在本页添加的连接器；配置档案里的连接器请修改 cordis.patch.yml' }, 400)
                return
              }
              detach(nameValue)
              definitions = definitions.filter(item => item.name !== nameValue)
              failures.delete(nameValue)
              await persist()
              finish({ ok: true, ...snapshot() })
              return
            }

            if (op === 'restart') {
              const nameValue = typeof body?.name === 'string' ? body.name : ''
              if (mcp === undefined) {
                finish({ ok: false, error: '当前装配没有 mcpManager' }, 400)
                return
              }
              await mcp.restart(nameValue)
              finish({ ok: true, ...snapshot() })
              return
            }

            if (op === 'set-enabled') {
              if (mcp === undefined) {
                finish({ ok: false, error: '当前装配没有 mcpManager' }, 400)
                return
              }
              try {
                await setEnabled(typeof body?.name === 'string' ? body.name : '', body.enabled === true)
              } catch (error) {
                finish({ ok: false, error: String(error?.message ?? error) }, 400)
                return
              }
              finish({ ok: true, ...snapshot() })
              return
            }

            if (op === 'probe') {
              const nameValue = typeof body?.name === 'string' ? body.name : ''
              if (mcp === undefined) {
                finish({ ok: false, error: '当前装配没有 mcpManager' }, 400)
                return
              }
              const result = await mcp.probe(nameValue, { timeoutMs: 8000 })
              finish({ ok: true, probe: result, ...snapshot() })
              return
            }

            finish({ ok: false, error: `unknown op ${String(op)}` }, 400)
          } catch (error) {
            console.warn(`[mcp-hub] mutation failed: ${error?.message ?? error}`)
            finish({ ok: false, error: String(error?.message ?? error) }, 500)
          }
        },
      })
    })
  }

  // Agent-facing surface: the model can connect, inspect, and disconnect MCP
  // servers through the same store and the same manager registrations.
  const serverView = row => {
    const view = {
      name: row.name,
      kind: row.kind,
      transport: row.transport,
      status: row.status?.text ?? '',
      state: row.status?.state ?? 'unknown',
      enabled: row.enabled !== false,
      removable: row.removable === true,
    }
    // Tool output must be lossless JSON: an absent count is omitted, not undefined.
    if (typeof row.status?.toolCount === 'number') view.toolCount = row.status.toolCount
    return view
  }

  ctx.tools.register({
    name: 'mcp_list',
    description: 'List MCP connectors known to this machine: profile-configured servers, servers added from Settings, and ones this agent connected. Shows live state, enabled flag, and tool count. Call it before connecting or disconnecting so you act on real names.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: {
        type: 'object',
        properties: {
          servers: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                kind: { type: 'string' },
                transport: { type: 'string' },
                status: { type: 'string' },
                state: { type: 'string' },
                enabled: { type: 'boolean' },
                toolCount: { type: 'integer' },
                removable: { type: 'boolean' },
              },
              required: ['name', 'kind', 'transport', 'status', 'state', 'enabled', 'removable'],
              additionalProperties: false,
            },
          },
        },
        required: ['servers'],
        additionalProperties: false,
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.servers.length === 0
          ? 'No MCP connectors are configured.'
          : value.servers.map(row => `- ${row.name} (${row.kind}, ${row.transport}): ${row.status}${row.enabled ? '' : ' [disabled]'}`).join('\n'),
      }],
    },
    async execute() {
      return { servers: snapshot().connectors.map(serverView) }
    },
    presentCall: () => ({ card: 'generic', title: 'List MCP connectors', kind: 'read' }),
  })

  ctx.tools.register({
    name: 'mcp_connect',
    description: 'Connect one MCP server by adding it to this machine\'s connector store and registering it with the MCP manager. Remote servers use transport "streamable-http" with a url; local servers use "stdio" with command and args. Request headers are stored locally and never echoed. Returns the live state and the advertised tool names (tools appear as mcp__<name>__<tool>).',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Tool namespace; [A-Za-z0-9_-]{1,32}, unique per machine.' },
        transport: { type: 'string', enum: ['streamable-http', 'stdio'], description: 'Remote HTTP endpoint or a local stdio process.' },
        url: { type: 'string', description: 'Remote endpoint, required for streamable-http.' },
        command: { type: 'string', description: 'Executable, required for stdio.' },
        args: { type: 'string', description: 'Space-separated arguments for stdio.' },
        headers: { type: 'string', description: 'One "Name: value" per line; values stay local.' },
        toolCallTimeoutMs: { type: 'integer', description: 'Per-call timeout in milliseconds (default 60000).' },
      },
      required: ['name', 'transport'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          connected: { type: 'boolean' },
          state: { type: 'string' },
          toolNames: { type: 'array', items: { type: 'string' } },
          detail: { type: 'string' },
        },
        required: ['name', 'connected', 'state', 'toolNames', 'detail'],
        additionalProperties: false,
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.connected
          ? `Connected ${value.name}: ${value.toolNames.length} tool(s).${value.toolNames.length === 0 ? '' : ` ${value.toolNames.join(', ')}`}`
          : `Added ${value.name} but it is not connected yet (${value.state}). ${value.detail}`,
      }],
    },
    async execute(args) {
      const definition = await addDefinition(args)
      let probe
      try {
        probe = await probeOf(definition.name)
      } catch (error) {
        return {
          name: definition.name,
          connected: false,
          state: 'unknown',
          toolNames: [],
          detail: `连接器已保存，探测失败：${String(error?.message ?? error)}`,
        }
      }
      const row = snapshot().connectors.find(item => item.name === definition.name)
      return {
        name: definition.name,
        connected: probe?.ok === true,
        state: row?.status?.state ?? 'unknown',
        toolNames: probe?.ok === true ? probe.toolNames : [],
        detail: probe?.ok === true
          ? `注册完成，工具前缀 mcp__${definition.name}__。`
          : `探测在 ${probe?.stage ?? '?'} 阶段失败：${probe?.message ?? '未知错误'}`,
      }
    },
    presentCall: args => ({ card: 'generic', title: `Connect MCP ${args?.name ?? ''}`, kind: 'other' }),
  })

  ctx.tools.register({
    name: 'mcp_disconnect',
    description: 'Disconnect one MCP connector registered by this plugin, keeping its stored definition so it can be reconnected later. Removing a profile-configured server is not supported here.',
    parameters: {
      type: 'object',
      properties: { name: { type: 'string', description: 'Connector name from mcp_list.' } },
      required: ['name'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: { name: { type: 'string' }, enabled: { type: 'boolean' }, detail: { type: 'string' } },
        required: ['name', 'enabled', 'detail'],
        additionalProperties: false,
      },
      render: (_args, value) => [{ type: 'text', text: `Disconnected ${value.name}. ${value.detail}` }],
    },
    async execute(args) {
      const nameValue = typeof args?.name === 'string' ? args.name : ''
      const definition = await setEnabled(nameValue, false)
      return { name: definition.name, enabled: false, detail: '定义已保留，可在 mcp_list 里看到 disabled 状态，或重新连接。' }
    },
    presentCall: args => ({ card: 'generic', title: `Disconnect ${args?.name ?? ''}`, kind: 'other' }),
  })

  ctx.tools.register({
    name: 'mcp_probe',
    description: 'Probe one MCP connector: connect, list its tools, and close, without touching the live instance. Reports the failure stage when it cannot connect.',
    parameters: {
      type: 'object',
      properties: { name: { type: 'string', description: 'Connector name from mcp_list.' } },
      required: ['name'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          ok: { type: 'boolean' },
          toolNames: { type: 'array', items: { type: 'string' } },
          detail: { type: 'string' },
        },
        required: ['name', 'ok', 'toolNames', 'detail'],
        additionalProperties: false,
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.ok
          ? `Probe ok for ${value.name}: ${value.toolNames.length} tool(s).`
          : `Probe failed for ${value.name}: ${value.detail}`,
      }],
    },
    async execute(args) {
      const nameValue = typeof args?.name === 'string' ? args.name : ''
      const result = await probeOf(nameValue)
      return {
        name: nameValue,
        ok: result?.ok === true,
        toolNames: result?.ok === true ? result.toolNames : [],
        detail: result?.ok === true ? `${result.durationMs} ms` : `${result?.stage ?? '?'}: ${result?.message ?? 'unknown'}`,
      }
    },
    presentCall: args => ({ card: 'generic', title: `Probe ${args?.name ?? ''}`, kind: 'search' }),
  })
}



