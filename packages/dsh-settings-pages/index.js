/**
 * Five extra Settings sections for DeepSeek Harness: Device, Environment &
 * vault, Network proxy, System tools, and Data & trash.
 *
 * The Host computes one JSON descriptor per page and serves it from routes the
 * plugin owns; the Client half is a single generic renderer. Secrets never
 * leave the process: credential values are not read, and secret-looking
 * environment values are masked before they are formatted.
 */

import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const name = 'settings-pages'

/** Environment names whose value must never be printed. */
const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE)/i
/** Largest number of files one directory measurement walks. */
const MAX_WALK_FILES = 20_000

/** Resolve the Harness home directory the same way the other local plugins do. */
function resolveHome() {
  const configured = process.env.DSH_HOME
  if (configured !== undefined && configured !== '') return configured
  const profileDirectory = process.env.DSH_PROFILE_DIR
  if (profileDirectory !== undefined && profileDirectory !== '') {
    return path.dirname(path.dirname(profileDirectory))
  }
  return path.join(os.homedir(), '.dsh')
}

/** Format a byte count. */
function bytes(value) {
  if (!Number.isFinite(value) || value <= 0) return '0 B'
  if (value >= 1024 ** 3) return `${Math.round((value / 1024 ** 3) * 100) / 100} GB`
  if (value >= 1024 ** 2) return `${Math.round((value / 1024 ** 2) * 10) / 10} MB`
  if (value >= 1024) return `${Math.round(value / 1024)} KB`
  return `${value} B`
}

/** Format a duration. */
function duration(milliseconds) {
  const seconds = Math.floor(milliseconds / 1000)
  const days = Math.floor(seconds / 86_400)
  const hours = Math.floor((seconds % 86_400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (days > 0) return `${days} 天 ${hours} 小时`
  if (hours > 0) return `${hours} 小时 ${minutes} 分`
  return `${minutes} 分 ${seconds % 60} 秒`
}

/** Mask one secret value down to a recognizable prefix and suffix. */
function mask(value) {
  if (typeof value !== 'string' || value === '') return '（未设置）'
  if (value.length <= 8) return '••••'
  return `${value.slice(0, 3)}…${value.slice(-4)}`
}

/**
 * Measure one directory, bounded and without following symlinks.
 * @param {string} directory absolute path.
 * @returns {Promise<{bytes: number, files: number, truncated: boolean}>} size summary.
 */
async function measure(directory) {
  let total = 0
  let files = 0
  let truncated = false
  const walk = async target => {
    if (files >= MAX_WALK_FILES) {
      truncated = true
      return
    }
    let entries
    try {
      entries = await fsp.readdir(target, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (files >= MAX_WALK_FILES) {
        truncated = true
        return
      }
      const child = path.join(target, entry.name)
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        await walk(child)
        continue
      }
      if (!entry.isFile()) continue
      try {
        total += (await fsp.stat(child)).size
        files += 1
      } catch {
        // a file that vanished mid-walk is not an error
      }
    }
  }
  await walk(directory)
  return { bytes: total, files, truncated }
}

/** One row of a section. */
function row(label, value, tone) {
  return tone === undefined ? { label, value: String(value) } : { label, value: String(value), tone }
}

/** One section of a page. */
function section(title, rows) {
  return { title, rows }
}

/** Call one optional Host service method, reporting absence instead of throwing. */
async function callService(ctx, key, method, fallback, ...args) {
  try {
    const service = typeof ctx.get === 'function' ? ctx.get(key) : undefined
    if (service === undefined || typeof service[method] !== 'function') return fallback
    return await service[method](...args)
  } catch {
    return fallback
  }
}

/** Read the running DSH version from the installation anchor. */
async function dshVersion() {
  const candidates = [
    process.env.DSH_INSTALL_DIR,
    path.join(process.resourcesPath ?? '', 'app.asar', 'dsh'),
  ].filter(candidate => typeof candidate === 'string' && candidate !== '')
  for (const candidate of candidates) {
    try {
      const manifest = JSON.parse(await fsp.readFile(path.join(candidate, 'package.json'), 'utf8'))
      if (typeof manifest.version === 'string' && manifest.version !== '') return manifest.version
    } catch {
      // try the next candidate
    }
  }
  return '未知'
}

/** Resolve the active profile name when the process does not export it. */
async function profileName() {
  if (typeof process.env.DSH_PROFILE === 'string' && process.env.DSH_PROFILE !== '') return process.env.DSH_PROFILE
  if (typeof process.env.DSH_PROFILE_DIR === 'string' && process.env.DSH_PROFILE_DIR !== '') {
    return path.basename(process.env.DSH_PROFILE_DIR)
  }
  try {
    const entries = await fsp.readdir(path.join(resolveHome(), 'profiles'), { withFileTypes: true })
    const names = entries.filter(entry => entry.isDirectory()).map(entry => entry.name)
    if (names.length === 1) return names[0]
    if (names.length > 1) return `${names.join(', ')}（未指定）`
  } catch {
    // no profiles directory
  }
  return '（未设置）'
}

/** Device and process facts. */
async function devicePage(ctx) {
  const cpus = os.cpus()
  const total = os.totalmem()
  const free = os.freemem()
  const arch = process.env.PROCESSOR_ARCHITECTURE ?? os.arch()
  const version = await dshVersion()
  const profile = await profileName()
  const url = await callService(ctx, 'webApp', 'getAdvertisedUrl', '')
  return {
    title: '设备',
    subtitle: '本机与进程的只读信息。',
    stats: [
      { label: 'CPU 核心', value: String(cpus.length) },
      { label: '物理内存', value: bytes(total) },
      { label: '已运行', value: duration(os.uptime() * 1000) },
    ],
    sections: [
      section('系统', [
        row('主机名', os.hostname()),
        row('操作系统', `${os.type()} ${os.release()} (${os.platform()})`),
        row('架构', `${arch} · ${cpus.length} 核`),
        row('处理器', cpus[0]?.model ?? '未知'),
        row('内存', `${bytes(free)} 可用 / ${bytes(total)} 总计`),
        row('运行时长', duration(os.uptime() * 1000)),
        row('时区', Intl.DateTimeFormat().resolvedOptions().timeZone),
      ]),
      section('Harness', [
        row('DSH 版本', version),
        row('Profile', profile),
        row('Node', process.version),
        row('Electron', process.versions.electron ?? '—'),
        row('GUI 地址', url === '' ? '—' : url),
        row('工作目录', process.cwd()),
        row('数据目录', resolveHome()),
        row('进程内存', bytes(process.memoryUsage().rss)),
      ]),
    ],
    actions: [],
  }
}

/** Credential inventory, provider list, and masked environment variables. */
async function envPage(ctx) {
  const records = await callService(ctx, 'credentials', 'listRecords', null)
  const providers = await callService(ctx, 'llm', 'listProviders', [])
  const configurable = await callService(ctx, 'llm', 'listConfigurableProviders', [])

  const credentialRows = []
  if (Array.isArray(records)) {
    records.slice(0, 30).forEach((entry, index) => {
      const label = typeof entry?.key === 'string'
        ? entry.key
        : typeof entry?.credentialKey === 'string'
          ? entry.credentialKey
          : `记录 ${index + 1}`
      credentialRows.push(row(label, '已保存（值不读出）'))
    })
    if (records.length > 30) credentialRows.push(row('…', `另有 ${records.length - 30} 条`))
  }
  if (credentialRows.length === 0) credentialRows.push(row('凭据记录', '没有可读记录'))

  const envRows = Object.keys(process.env)
    .filter(name => /^(DSH_|DEEPSEEK_|OPENAI_|ANTHROPIC_|GOOGLE_|GEMINI_|GROQ_|MISTRAL_|OPENROUTER_|HTTP_PROXY|HTTPS_PROXY|NO_PROXY|ALL_PROXY|GITHUB_|GH_)/i.test(name)
      || /(_API_KEY|_TOKEN|_SECRET|_BASE_URL|_ENDPOINT)$/i.test(name))
    .sort()
    .map(name => row(name, SECRET_NAME.test(name) ? mask(process.env[name]) : (process.env[name] ?? '')))

  return {
    title: '环境与密码库',
    subtitle: '凭据、提供方与相关环境变量。密钥只显示掩码，值不会离开本进程。',
    stats: [
      { label: '凭据记录', value: String(Array.isArray(records) ? records.length : 0) },
      { label: '模型提供方', value: String(Array.isArray(providers) ? providers.length : 0) },
      { label: '环境变量', value: String(envRows.length) },
    ],
    sections: [
      section('密码库', credentialRows),
      section('模型提供方', [
        row('已注册', providers.length === 0 ? '—' : providers.map(provider => provider.id ?? provider.name ?? '?').join(', ')),
        row('可配置', configurable.length === 0 ? '—' : configurable.map(entry => entry.provider).join(', ')),
      ]),
      section('环境变量', envRows.length === 0 ? [row('—', '没有相关变量')] : envRows),
    ],
    actions: [],
  }
}

/** Render a provider list whether the service reports ids, names, or objects. */
function providerNames(list) {
  if (!Array.isArray(list) || list.length === 0) return '—'
  return list
    .map(entry => (typeof entry === 'string'
      ? entry
      : (typeof entry?.id === 'string' ? entry.id : (typeof entry?.name === 'string' ? entry.name : '?'))))
    .join(', ')
}

/** Proxy-related environment and outbound readiness. */
async function networkPage(ctx) {
  const keys = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy']
  const rows = keys.map(name => row(name, process.env[name] ?? '（未设置）'))
  const providers = await callService(ctx, 'web', 'listProviders', null)
  const fetchReady = await callService(ctx, 'web', 'fetchReady', null)
  const searchReady = await callService(ctx, 'web', 'searchReady', null)
  const providerRows = []
  if (providers !== null && typeof providers === 'object') {
    providerRows.push(row('搜索提供方', providerNames(providers.search)))
    providerRows.push(row('抓取提供方', providerNames(providers.fetch)))
  }
  const proxySet = keys.filter(name => typeof process.env[name] === 'string' && process.env[name] !== '').length
  return {
    title: '网络代理',
    subtitle: 'Harness 进程当前可见的代理设置与出网能力。修改代理需要设置系统或进程环境变量并重启。',
    stats: [
      { label: '已设代理变量', value: String(proxySet) },
      { label: '抓取', value: fetchReady === true ? '就绪' : (fetchReady === false ? '未就绪' : '—') },
      { label: '搜索', value: searchReady === true ? '就绪' : (searchReady === false ? '未就绪' : '—') },
    ],
    sections: [
      section('代理环境变量', rows),
      section('出网能力', [
        ...providerRows,
        row('抓取就绪', fetchReady === null ? '—' : String(fetchReady)),
        row('搜索就绪', searchReady === null ? '—' : String(searchReady)),
      ]),
    ],
    actions: [],
  }
}

/** Tool, MCP, and provider inventory. */
async function toolsPage(ctx) {
  const definitions = await callService(ctx, 'tools', 'definitions', null)
  const servers = await callService(ctx, 'mcpManager', 'list', [])
  const sessions = await callService(ctx, 'sessions', 'list', [])
  const toolNames = Array.isArray(definitions) ? definitions.map(definition => definition.name).sort() : []
  const shown = toolNames.slice(0, 40).join(', ')
  const toolList = toolNames.length > 40 ? `${shown} …另 ${toolNames.length - 40} 个` : (shown === '' ? '—' : shown)
  const serverRows = Array.isArray(servers) && servers.length > 0
    ? servers.map(server => row(String(server.name ?? '?'), String(server.status ?? '?')))
    : [row('MCP 服务器', '没有受管服务器')]
  return {
    title: '系统工具',
    subtitle: '当前装配暴露给模型与界面的能力。',
    stats: [
      { label: '工具', value: String(toolNames.length) },
      { label: 'MCP', value: String(Array.isArray(servers) ? servers.length : 0) },
      { label: '活动会话', value: String(Array.isArray(sessions) ? sessions.length : 0) },
    ],
    sections: [
      section('工具', [
        row('工具数量', toolNames.length),
        row('工具清单', toolList),
      ]),
      section('MCP', serverRows),
      section('会话', [row('活动会话', Array.isArray(sessions) ? sessions.length : '—')]),
    ],
    actions: [],
  }
}

/** Data directories and the one safe cleanup action. */
async function storagePage(ctx) {
  const home = resolveHome()
  const names = ['sessions', 'attachments', 'cache', 'logs', 'memory', 'storages', 'dsh-runtimes', 'office-kit']
  const sections = []
  const sizes = {}
  let total = 0
  for (const name of names) {
    const measured = await measure(path.join(home, name))
    sizes[name] = measured
    total += measured.bytes
    sections.push(row(
      name,
      `${bytes(measured.bytes)} · ${measured.files} 个文件${measured.truncated ? ' · 已截断' : ''}`,
    ))
  }
  return {
    title: '数据与回收站',
    subtitle: '本地数据目录占用。归档会话仍保存在 sessions 下，DSH 没有"永久删除"接口，因此本页不提供删除会话的操作。',
    stats: [
      { label: '合计占用', value: bytes(total) },
      { label: '缓存可清', value: bytes(sizes.cache?.bytes ?? 0) },
      { label: '会话文件', value: String(sizes.sessions?.files ?? 0) },
    ],
    sections: [
      section('数据目录', [row('根目录', home), row('合计（已统计目录）', bytes(total)), ...sections]),
    ],
    actions: [{ id: 'clean-cache', label: '清理 cache 目录', confirm: '将删除 cache 目录下的全部内容（可再生成），继续？' }],
  }
}

/** JSON response helper. */
function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

const PAGES = {
  device: devicePage,
  'env-vault': envPage,
  network: networkPage,
  'system-tools': toolsPage,
  storage: storagePage,
}

/**
 * Register the page routes. The Client half renders whatever descriptor a page
 * returns, so adding a page is one Host builder plus one Client registration.
 * @param {import('@deepseek-ai/cordis').Context} ctx registrant context.
 */
export function apply(ctx) {
  if (typeof ctx.inject !== 'function') return
  ctx.inject(['webServer'], scope => {
    // Reads stay resource routes; the mutation needs a handler route because a
    // resource route only answers GET/HEAD and the carrier rejects POST with 405.
    scope.webServer.register({
      kind: 'prefix',
      path: '/dsh-sys',
      resource: async request => {
        const pathname = new URL(request.url, 'http://localhost').pathname.replace(/\/+$/, '')
        if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'method not allowed' }, 405)
        const id = pathname.startsWith('/dsh-sys/') ? pathname.slice('/dsh-sys/'.length) : ''
        const build = PAGES[id]
        if (build === undefined) return json({ error: 'not found' }, 404)
        try {
          return json(await build(ctx))
        } catch (error) {
          console.warn(`[settings-pages] ${pathname} failed: ${error?.message ?? error}`)
          return json({ error: String(error?.message ?? error) }, 500)
        }
      },
    })

    scope.webServer.register({
      kind: 'exact',
      path: '/dsh-sys/action',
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
          if (body?.action !== 'clean-cache') {
            finish({ error: 'unknown action' }, 400)
            return
          }
          const target = path.join(resolveHome(), 'cache')
          const measured = await measure(target)
          await fsp.rm(target, { recursive: true, force: true })
          await fsp.mkdir(target, { recursive: true })
          finish({ ok: true, freed: measured.bytes, files: measured.files })
        } catch (error) {
          console.warn(`[settings-pages] action failed: ${error?.message ?? error}`)
          finish({ error: String(error?.message ?? error) }, 500)
        }
      },
    })
  })
}
