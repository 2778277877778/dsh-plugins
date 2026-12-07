window.__ModuleLoader__.load({
  id: '@local/dsh-file-vault',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState } = React

    const API = '/dsh-vault'

    const CSS = `
.dsh-vault-page { display: flex; flex-direction: column; gap: 16px; padding: 4px 2px 28px; color: var(--dsw-alias-label-primary); font-size: 13px; }
.dsh-vault-head { display: flex; flex-direction: column; gap: 6px; }
.dsh-vault-title-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.dsh-vault-title { font-size: 19px; font-weight: 600; letter-spacing: -0.01em; }
.dsh-vault-pill { font-size: 11px; padding: 2px 9px; border-radius: 9999px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); border: 1px solid var(--dsw-alias-border-l1); }
.dsh-vault-sub { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.67; max-width: 74ch; }
.dsh-vault-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
.dsh-vault-stat { display: flex; flex-direction: column; gap: 4px; padding: 14px 16px; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); }
.dsh-vault-stat-v { font-size: 20px; font-weight: 600; line-height: 1.2; font-variant-numeric: tabular-nums; }
.dsh-vault-stat-l { font-size: 11px; letter-spacing: 0.04em; color: var(--dsw-alias-label-secondary); }
.dsh-vault-card { display: flex; flex-direction: column; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); overflow: hidden; }
.dsh-vault-card-head { display: flex; align-items: center; gap: 10px; padding: 12px 16px 10px; font-size: 11px; font-weight: 600; letter-spacing: 0.06em; color: var(--dsw-alias-label-secondary); }
.dsh-vault-item { display: grid; grid-template-columns: 1fr auto; gap: 12px; padding: 12px 16px; border-top: 1px solid var(--dsw-alias-border-l1); align-items: start; }
.dsh-vault-item:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-vault-name { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 13px; font-weight: 600; }
.dsh-vault-badge { font-size: 10.5px; font-weight: 400; padding: 1px 7px; border-radius: 9999px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); border: 1px solid var(--dsw-alias-border-l1); font-variant-numeric: tabular-nums; }
.dsh-vault-mono { margin-top: 4px; font-family: ui-monospace, Consolas, monospace; font-size: 11.5px; color: var(--dsw-alias-label-secondary); word-break: break-all; }
.dsh-vault-actions { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
.dsh-vault-btn { height: 28px; padding: 0 11px; border-radius: 9px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-size: 12px; cursor: pointer; }
.dsh-vault-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-vault-btn:disabled { opacity: 0.5; cursor: default; }
.dsh-vault-btn[data-tone="primary"] { border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 45%, transparent); color: var(--dsw-alias-brand-primary); }
.dsh-vault-btn[data-tone="danger"] { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, transparent); }
.dsh-vault-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; padding: 0 16px 16px; }
.dsh-vault-field { display: flex; flex-direction: column; gap: 5px; }
.dsh-vault-field[data-wide="true"] { grid-column: 1 / -1; }
.dsh-vault-label { font-size: 11px; color: var(--dsw-alias-label-secondary); }
.dsh-vault-input { height: 32px; padding: 0 10px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-size: 12.5px; font-family: ui-monospace, Consolas, monospace; }
.dsh-vault-input:focus-visible, .dsh-vault-btn:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 1px; }
.dsh-vault-empty { padding: 18px 16px; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dsh-vault-note { font-size: 12px; color: var(--dsw-alias-state-success-primary); }
.dsh-vault-error { font-size: 12px; color: var(--dsw-alias-state-error-primary); }
.dsh-vault-footer { display: flex; align-items: center; gap: 10px; font-size: 11px; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }
`

    async function call(path, body) {
      const response = await fetch(`${API}${path}`, body === undefined
        ? { credentials: 'same-origin' }
        : {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok || (body !== undefined && payload?.ok === false)) throw new Error(payload?.error ?? `HTTP ${response.status}`)
      return payload
    }

    const when = ms => (ms > 0 ? new Date(ms).toLocaleString() : '—')

    /** Settings → 文件保管. */
    function FileVault() {
      const [state, setState] = useState({ status: 'loading' })
      const [busy, setBusy] = useState(false)
      const [note, setNote] = useState('')
      const [form, setForm] = useState({ path: '', name: '' })

      const reload = () => {
        call('/list')
          .then(data => setState({ status: 'ready', data }))
          .catch(error => setState({ status: 'error', message: String(error?.message ?? error) }))
      }
      useEffect(() => { reload() }, [])

      const mutate = async (body, done) => {
        setBusy(true)
        setNote('')
        try {
          const payload = await call('/mutate', body)
          if (done !== undefined) setNote(typeof done === 'function' ? done(payload) : done)
          reload()
        } catch (error) {
          setNote(`操作失败：${String(error?.message ?? error)}`)
        } finally {
          setBusy(false)
        }
      }

      const style = h('style', { key: 'style' }, CSS)
      if (state.status === 'loading') return h('div', { className: 'dsh-vault-page' }, style, h('div', { className: 'dsh-vault-sub' }, '正在读取保管库…'))
      if (state.status === 'error') {
        return h('div', { className: 'dsh-vault-page' }, style,
          h('div', { className: 'dsh-vault-error' }, `保管库读取失败：${state.message}`),
          h('button', { className: 'dsh-vault-btn', onClick: reload }, '重试'))
      }

      const data = state.data
      const entries = Array.isArray(data.entries) ? data.entries : []
      const totalBytes = entries.reduce((sum, entry) => sum + (entry.size ?? 0), 0)
      const totalLabel = totalBytes >= 1024 * 1024
        ? `${(totalBytes / (1024 * 1024)).toFixed(1)} MB`
        : totalBytes >= 1024 ? `${(totalBytes / 1024).toFixed(1)} KB` : `${totalBytes} B`

      return h('div', { className: 'dsh-vault-page' }, style,
        h('div', { className: 'dsh-vault-head' },
          h('div', { className: 'dsh-vault-title-row' },
            h('div', { className: 'dsh-vault-title' }, '文件保管'),
            h('span', { className: 'dsh-vault-pill' }, '沙箱之外'),
          ),
          h('div', { className: 'dsh-vault-sub' },
            '保管库在 DSH 的数据目录里，不受工作区重置、沙箱回收或临时目录清理影响。存进来的是副本：原文件不动，恢复时可以写到任意绝对路径，并校验 SHA-256。'),
        ),
        h('div', { className: 'dsh-vault-stats' },
          h('div', { className: 'dsh-vault-stat' }, h('div', { className: 'dsh-vault-stat-v' }, String(entries.length)), h('div', { className: 'dsh-vault-stat-l' }, '保管文件')),
          h('div', { className: 'dsh-vault-stat' }, h('div', { className: 'dsh-vault-stat-v' }, totalLabel), h('div', { className: 'dsh-vault-stat-l' }, '占用')),
        ),
        h('div', { className: 'dsh-vault-card' },
          h('div', { className: 'dsh-vault-card-head' }, '已保管'),
          entries.length === 0
            ? h('div', { className: 'dsh-vault-empty' }, '还没有文件。把想留住的产物存进来，工作区被清掉也能恢复。')
            : entries.map(entry => h('div', { key: entry.slug, className: 'dsh-vault-item' },
                h('div', null,
                  h('div', { className: 'dsh-vault-name' },
                    entry.name,
                    h('span', { className: 'dsh-vault-badge' }, entry.sizeLabel),
                    h('span', { className: 'dsh-vault-badge' }, when(entry.savedAt)),
                  ),
                  h('div', { className: 'dsh-vault-mono' }, entry.source === '' ? entry.slug : entry.source),
                  h('div', { className: 'dsh-vault-mono' }, `sha256 ${String(entry.sha256).slice(0, 16)}… · id ${entry.slug}`),
                ),
                h('div', { className: 'dsh-vault-actions' },
                  h('button', {
                    className: 'dsh-vault-btn',
                    'data-tone': 'primary',
                    disabled: busy,
                    onClick: () => {
                      const target = window.prompt('恢复到哪个绝对路径？', entry.source)
                      if (target === null || target.trim() === '') return
                      mutate({ op: 'restore', slug: entry.slug, to: target.trim() }, payload => {
                        const result = payload?.result ?? {}
                        return result.verified ? `已恢复到 ${result.target}（校验一致）` : `已恢复到 ${result.target}，但校验不一致！`
                      })
                    },
                  }, '恢复'),
                  h('button', {
                    className: 'dsh-vault-btn',
                    'data-tone': 'danger',
                    disabled: busy,
                    onClick: () => {
                      if (!window.confirm(`从保管库删除「${entry.name}」？原文件不受影响。`)) return
                      mutate({ op: 'remove', slug: entry.slug }, '已删除。')
                    },
                  }, '删除'),
                ),
              )),
        ),
        h('div', { className: 'dsh-vault-card' },
          h('div', { className: 'dsh-vault-card-head' }, '存入文件'),
          h('div', { className: 'dsh-vault-form' },
            h('label', { className: 'dsh-vault-field', 'data-wide': 'true' },
              h('span', { className: 'dsh-vault-label' }, '源文件绝对路径'),
              h('input', {
                className: 'dsh-vault-input', value: form.path, placeholder: 'C:\\path\\to\\artifact.bin',
                onChange: event => setForm({ ...form, path: event.target.value }),
              })),
            h('label', { className: 'dsh-vault-field' },
              h('span', { className: 'dsh-vault-label' }, '显示名称（可选）'),
              h('input', {
                className: 'dsh-vault-input', value: form.name, placeholder: '默认用文件名',
                onChange: event => setForm({ ...form, name: event.target.value }),
              })),
            h('div', { className: 'dsh-vault-field', 'data-wide': 'true' },
              h('button', {
                className: 'dsh-vault-btn',
                disabled: busy,
                onClick: () => {
                  const source = form.path.trim()
                  if (source === '') return
                  mutate({ op: 'save', path: source, name: form.name.trim() || undefined }, payload => `已保管 ${payload?.entry?.name ?? ''}（${payload?.entry?.sizeLabel ?? ''}）`)
                  setForm({ path: '', name: '' })
                },
              }, '存入保管库')),
          ),
        ),
        note === '' ? null : h('div', { className: note.startsWith('操作失败') ? 'dsh-vault-error' : 'dsh-vault-note', 'aria-live': 'polite' }, note),
        h('div', { className: 'dsh-vault-footer' },
          h('span', null, `目录：${data.root ?? ''}`),
          h('button', { className: 'dsh-vault-btn', disabled: busy, onClick: reload }, '刷新'),
        ),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'file-vault',
          order: 30,
          label: () => '文件保管',
        }, FileVault))
      },
    }
  },
})
