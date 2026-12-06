/**
 * Pending-message ordering for one Session.
 *
 * The Agent inbox is the real queue: `agent.inbox.nextTurn` holds prompts that
 * each await their own turn, `agent.inbox.nextStep` holds input for the next
 * step boundary, and `inbox.splice(target, start, deleteCount, inserted)` is a
 * durable, normalized reorder. That is the API this plugin uses — the earlier
 * version tried to re-admit messages through the Remote prompt call, which does
 * not reorder an existing queue.
 */

export const name = 'queue-tools'
export const inject = ['tools']

/** Text of one content-block list, for listing only. */
function textOf(content) {
  if (!Array.isArray(content)) return ''
  return content
    .filter(block => block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
    .trim()
}

/** Placement of one next-step message, mirroring the Host's queue projection. */
function placementOf(message) {
  return message?.source?.kind === 'user' ? 'steering' : 'context'
}

export function apply(ctx) {
  /** Live agents registry; present in every composed profile that runs turns. */
  const agents = () => (typeof ctx.get === 'function' ? ctx.get('agents') : undefined)
  /** Remote session controller, only used to read state when no agent is live. */
  const controller = () => (typeof ctx.get === 'function' ? ctx.get('sessionController') : undefined)

  /** Resolve the target Session: explicit argument wins, else the caller's own. */
  const sessionOf = (args, exec) => {
    if (typeof args?.sessionId === 'string' && args.sessionId !== '') return args.sessionId
    const id = exec?.agent?.id
    if (typeof id !== 'string') throw new Error('没有会话上下文：请显式传 sessionId')
    return id
  }

  /** Live agent for one Session, or a teaching error. */
  const liveAgent = sessionId => {
    const registry = agents()
    const agent = typeof registry?.get === 'function' ? registry.get(sessionId) : undefined
    if (agent === undefined || agent?.inbox === undefined) {
      throw new Error(`会话 ${sessionId} 没有活跃的 agent：待发送队列只存在于运行中的会话里`)
    }
    return agent
  }

  /** Current rows for one Session, preferring the live inbox. */
  const readRows = async sessionId => {
    const registry = agents()
    const agent = typeof registry?.get === 'function' ? registry.get(sessionId) : undefined
    if (agent?.inbox !== undefined) {
      const rows = []
      let index = 0
      for (const message of agent.inbox.nextTurn ?? []) {
        rows.push({ index: index++, id: String(message.id), placement: 'queued', text: textOf(message.content) })
      }
      for (const message of agent.inbox.nextStep ?? []) {
        rows.push({ index: index++, id: String(message.id), placement: placementOf(message), text: textOf(message.content) })
      }
      return { active: true, running: agent.status === 'running', rows }
    }
    const ctl = controller()
    if (ctl === undefined) return { active: false, running: false, rows: [] }
    const state = await ctl.state({ sessionId }, AbortSignal.timeout(30_000))
    const queue = Array.isArray(state?.queue) ? state.queue : []
    return {
      active: state?.active === true,
      running: state?.running === true,
      rows: queue.map((item, index) => ({
        index,
        id: String(item.id),
        placement: String(item.placement),
        text: textOf(item.content),
      })),
    }
  }

  ctx.tools.register({
    name: 'queue_list',
    description: 'List the messages still queued for one session before the agent claims them, in send order. Call it before reordering so the user can name an item by position.',
    parameters: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: 'Target session; defaults to the calling session.' },
      },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          active: { type: 'boolean' },
          running: { type: 'boolean' },
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                index: { type: 'integer' },
                id: { type: 'string' },
                placement: { type: 'string' },
                text: { type: 'string' },
              },
              required: ['index', 'id', 'placement', 'text'],
              additionalProperties: false,
            },
          },
        },
        required: ['sessionId', 'active', 'running', 'items'],
        additionalProperties: false,
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.items.length === 0
          ? 'Queue is empty.'
          : value.items.map(item => `${item.index + 1}. [${item.placement}] ${item.text.slice(0, 120)}`).join('\n'),
      }],
    },
    async execute(args, exec) {
      const sessionId = sessionOf(args, exec)
      const state = await readRows(sessionId)
      return { sessionId, active: state.active, running: state.running, items: state.rows }
    },
    presentCall: args => ({ card: 'generic', title: 'List pending queue', kind: 'read', rawInput: { sessionId: args?.sessionId } }),
  })

  ctx.tools.register({
    name: 'queue_reorder',
    description: 'Move one queued message (placement "queued") to another position in the send order, using the Agent inbox splice so message ids and content are preserved. Steering and context messages in the next-step list keep their own order.',
    parameters: {
      type: 'object',
      properties: {
        from: { type: 'integer', description: 'Current 0-based index among queued messages.' },
        to: { type: 'integer', description: 'Target 0-based index among queued messages.' },
        sessionId: { type: 'string', description: 'Target session; defaults to the calling session.' },
      },
      required: ['from', 'to'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          moved: { type: 'integer' },
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                index: { type: 'integer' },
                id: { type: 'string' },
                placement: { type: 'string' },
                text: { type: 'string' },
              },
              required: ['index', 'id', 'placement', 'text'],
              additionalProperties: false,
            },
          },
        },
        required: ['sessionId', 'moved', 'items'],
        additionalProperties: false,
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.moved === 0
          ? 'Order unchanged.'
          : `Moved one queued message; the queue is now:\n${value.items
              .filter(item => item.placement === 'queued')
              .map(item => `${item.index + 1}. ${item.text.slice(0, 120)}`)
              .join('\n')}`,
      }],
    },
    async execute(args, exec) {
      const from = args?.from
      const to = args?.to
      if (!Number.isInteger(from) || !Number.isInteger(to)) throw new Error('from 和 to 必须是整数下标')
      const sessionId = sessionOf(args, exec)
      const agent = liveAgent(sessionId)
      const inbox = agent.inbox
      const queued = [...(inbox.nextTurn ?? [])]
      if (queued.length === 0) throw new Error('队列是空的：没有待发送消息可重排')
      if (from < 0 || from >= queued.length || to < 0 || to >= queued.length) {
        throw new Error(`下标超出范围：0..${queued.length - 1}`)
      }
      if (from === to) {
        const state = await readRows(sessionId)
        return { sessionId, moved: 0, items: state.rows }
      }

      // Minimal reorder: the first position that changes, and everything after it.
      const desired = [...queued]
      const [moved] = desired.splice(from, 1)
      desired.splice(to, 0, moved)
      let firstDiff = 0
      while (firstDiff < queued.length && queued[firstDiff].id === desired[firstDiff].id) firstDiff += 1
      const start = firstDiff
      const inserted = desired.slice(firstDiff)
      const removedCount = queued.length - firstDiff
      const applied = inbox.splice('next-turn', start, removedCount, inserted)
      if (removedCount > 0 && (!Array.isArray(applied) || applied.length !== removedCount)) {
        throw new Error('队列在重排过程中被取走，顺序可能未完全生效；请重新执行 queue_list')
      }

      const state = await readRows(sessionId)
      return { sessionId, moved: 1, items: state.rows }
    },
    presentCall: args => ({ card: 'generic', title: 'Reorder pending queue', kind: 'edit', rawInput: { from: args?.from, to: args?.to } }),
  })
}
