/**
 * Retry policy controls for the active provider, surfaced as one row in
 * Settings → General.
 *
 * The policy itself belongs to the provider adapter (dsh-llm-pi-ai or
 * dsh-llm-deepseek-*): `retryPolicy.maxRetries` and `retryPolicy.backoff`.
 * This plugin reads and writes that row through `configEditor.edit`, which
 * persists the change in the profile patch and reconciles the loader, so the
 * new values apply to the next agent step.
 */

export const name = 'retry-settings'

const DEFAULTS = { maxRetries: 5, initialDelayMs: 500, maxDelayMs: 10_000, jitterRatio: 0.1, mode: 'normal' }

/** Which adapter module owns a provider route. */
function adapterPattern(provider) {
  return /^deepseek/.test(provider) ? /dsh-llm-deepseek/ : /dsh-llm-pi-ai/
}

/** Read one nested value safely. */
function objectOf(value) {
  return value !== null && typeof value === 'object' ? value : undefined
}

/** JSON response helper. */
function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

export function apply(ctx) {
  /** Client halves that rendered, so a row can be verified from the host side. */
  const clientSeen = Object.create(null)
  const editor = () => (typeof ctx.get === 'function' ? ctx.get('configEditor') : undefined)
  const defaultModel = () => (typeof ctx.get === 'function' ? ctx.get('agentDefaultModel') : undefined)

  /** Active provider route from the deployment default model. */
  const activeProvider = () => {
    try {
      const selection = defaultModel()?.currentSelection?.()
      return typeof selection?.provider === 'string' ? selection.provider : undefined
    } catch {
      return undefined
    }
  }

  /**
   * Locate the adapter row that owns the active provider.
   * @returns {{provider: string, entry: object, effective: Record<string, unknown>, nested: boolean}|undefined}
   */
  const locate = () => {
    const cfg = editor()
    const provider = activeProvider()
    if (cfg === undefined || provider === undefined) return undefined
    const pattern = adapterPattern(provider)
    const rows = typeof cfg.configuration === 'function' ? cfg.configuration() : []
    for (const row of rows) {
      const name = String(row?.entry?.options?.name ?? '')
      if (!pattern.test(name)) continue
      if (row?.entry?.fiber === undefined) continue
      const effective = { ...(objectOf(row.inherited) ?? {}), ...(objectOf(row.override) ?? {}) }
      const providers = objectOf(effective.providers)
      const nested = providers !== undefined && objectOf(providers[provider]) !== undefined
      // A multi-provider adapter needs the provider's own profile; without it the
      // policy has nowhere valid to live.
      if (/dsh-llm-pi-ai/.test(name) && !nested) continue
      return { provider, entry: row.entry, effective, nested }
    }
    return undefined
  }

  /** Current policy for the located row, with deployment defaults filled in. */
  const readPolicy = () => {
    const found = locate()
    if (found === undefined) {
      return { ok: false, reason: 'no-adapter', provider: activeProvider() ?? '', defaults: DEFAULTS }
    }
    const providers = objectOf(found.effective.providers)
    const policy = objectOf(found.nested
      ? objectOf(providers[found.provider])?.retryPolicy
      : found.effective.retryPolicy) ?? {}
    const backoff = objectOf(policy.backoff) ?? {}
    const number = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback)
    return {
      ok: true,
      provider: found.provider,
      row: String(found.entry.options.id ?? ''),
      module: String(found.entry.options.name ?? ''),
      nested: found.nested,
      configured: objectOf(policy) !== undefined && Object.keys(policy).length > 0,
      mode: policy.mode === 'always' ? 'always' : 'normal',
      maxRetries: number(policy.maxRetries, DEFAULTS.maxRetries),
      initialDelayMs: number(backoff.initialDelayMs, DEFAULTS.initialDelayMs),
      maxDelayMs: number(backoff.maxDelayMs, DEFAULTS.maxDelayMs),
      jitterRatio: number(backoff.jitterRatio, DEFAULTS.jitterRatio),
    }
  }

  /**
   * Build the next complete raw config for one adapter row.
   * @param current row config (the override layer).
   * @param inherited composed inherited config.
   * @param found located row.
   * @param next requested values.
   * @returns complete next config.
   */
  const buildNext = (current, inherited, found, next) => {
    const base = { ...(objectOf(inherited) ?? {}), ...(objectOf(current) ?? {}) }
    const applyPolicy = policy => {
      const merged = { ...(objectOf(policy) ?? {}) }
      merged.mode = merged.mode === 'always' ? 'always' : 'normal'
      if (merged.mode === 'normal') merged.maxRetries = next.maxRetries
      else delete merged.maxRetries
      const backoff = { ...(objectOf(merged.backoff) ?? {}) }
      backoff.initialDelayMs = next.initialDelayMs
      backoff.maxDelayMs = Math.max(
        typeof backoff.maxDelayMs === 'number' ? backoff.maxDelayMs : 0,
        next.initialDelayMs * 10,
        DEFAULTS.maxDelayMs,
      )
      merged.backoff = backoff
      return merged
    }

    if (found.nested) {
      const providers = { ...(objectOf(base.providers) ?? {}) }
      const profile = { ...(objectOf(providers[found.provider]) ?? {}) }
      profile.retryPolicy = applyPolicy(profile.retryPolicy)
      providers[found.provider] = profile
      base.providers = providers
      return base
    }
    base.retryPolicy = applyPolicy(base.retryPolicy)
    return base
  }

  /** Validate a caller-supplied pair. */
  const validate = body => {
    const maxRetries = Number(body?.maxRetries)
    const initialDelayMs = Number(body?.initialDelayMs)
    if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 100) {
      throw new Error('重试次数必须是 0–100 的整数')
    }
    if (!Number.isInteger(initialDelayMs) || initialDelayMs < 50 || initialDelayMs > 600_000) {
      throw new Error('重试间隔必须是 50–600000 毫秒的整数')
    }
    return { maxRetries, initialDelayMs }
  }

  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], scope => {
      scope.webServer.register({
        kind: 'exact',
        path: '/dsh-retry/get',
        resource: async request => {
          if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'method not allowed' }, 405)
          return json({ ...readPolicy(), client: { ...clientSeen } })
        },
      })

      scope.webServer.register({
        kind: 'exact',
        path: '/dsh-retry/ping',
        handler: async (request, response) => {
          const finish = (value, status = 200) => {
            response.statusCode = status
            response.setHeader('content-type', 'application/json; charset=utf-8')
            response.setHeader('cache-control', 'no-store')
            response.end(JSON.stringify(value))
          }
          if (request.method !== 'POST') {
            response.setHeader('allow', 'POST')
            finish({ ok: false }, 405)
            return
          }
          try {
            const chunks = []
            for await (const chunk of request) chunks.push(chunk)
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
            const slot = body?.slot === 'section' ? 'section' : 'general'
            clientSeen[slot] = Date.now()
            finish({ ok: true })
          } catch {
            finish({ ok: false }, 400)
          }
        },
      })

      scope.webServer.register({
        kind: 'exact',
        path: '/dsh-retry/set',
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
            const found = locate()
            if (found === undefined) {
              finish({ ok: false, error: '找不到当前提供方的适配器配置行，无法写入重试策略' }, 400)
              return
            }
            let next
            try {
              next = validate(body)
            } catch (error) {
              finish({ ok: false, error: String(error?.message ?? error) }, 400)
              return
            }
            const cfg = editor()
            await cfg.edit(found.entry, (current, inherited) => buildNext(current, inherited, found, next))
            finish({ ok: true, ...readPolicy() })
          } catch (error) {
            console.warn(`[retry-settings] set failed: ${error?.message ?? error}`)
            finish({ ok: false, error: String(error?.message ?? error) }, 500)
          }
        },
      })
    })
  }
}
