/**
 * Pending-message ordering for one Session.
 *
 * DeepSeek Harness already exposes a Session's inbox through the Host Session
 * API: `state.queue` lists pending items and `updateQueue` removes or edits one
 * item. It has no "move" action, so a reorder is expressed as: remove the
 * affected suffix, then re-submit those items in the wanted order. That keeps
 * every request going through the same admission path, at the cost of new
 * message ids for the moved items.
 */

import { randomUUID } from 'node:crypto'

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

/**
 * Read one Session's pending queue.
 * @param {object} state SessionState value.
 * @returns {Array<{index: number, id: string, placement: string, text: string}>} rows.
 */
function rows(state) {
  const queue = Array.isArray(state?.queue) ? state.queue : []
  return queue.map((item, index) => ({
    index,
    id: String(item.id),
    placement: String(item.placement),
    text: textOf(item.content),
  }))
}

/**
 * Validate that reordering is meaningful for this queue.
 * @param {object} state SessionState value.
 * @returns {Array<object>} the raw queue.
 */
function reorderableQueue(state) {
  const queue = Array.isArray(state?.queue) ? state.queue : []
  if (queue.length === 0) throw new Error('队列是空的：没有待发送消息可重排')
  const foreign = queue.find(item => item.placement !== 'queued')
  if (foreign !== undefined) {
    throw new Error('队列里含有 steering 或 context 项，重排只在全部为 queued 时可用')
  }
  return queue
}

export function apply(ctx) {
  /** Resolve the Host session controller, if this deployment has one. */
  const controller = () => (typeof ctx.get === 'function' ? ctx.get('sessionController') : undefined)

  /** Resolve the target Session: explicit argument wins, else the caller's own. */
  const sessionOf = (args, exec) => {
    if (typeof args?.sessionId === 'string' && args.sessionId !== '') return args.sessionId
    const id = exec?.agent?.id
    if (typeof id !== 'string') throw new Error('没有会话上下文：请显式传 sessionId')
    return id
  }

  ctx.tools.register({
    name: 'queue_list',
    description: "List the messages still queued for one session before the agent claims them, in send order. Use it before reordering so the user can name an item by position.",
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
      const ctl = controller()
      if (ctl === undefined) throw new Error('当前装配没有 sessionController，无法读取队列')
      const state = await ctl.state({ sessionId }, AbortSignal.timeout(30_000))
      return {
        sessionId,
        active: state?.active === true,
        running: state?.running === true,
        items: rows(state),
      }
    },
    presentCall: args => ({ card: 'generic', title: 'List pending queue', kind: 'read', rawInput: { sessionId: args?.sessionId } }),
  })

  ctx.tools.register({
    name: 'queue_reorder',
    description: 'Move one pending message to another position in the send queue (0-based indices from queue_list). The moved suffix is removed and re-submitted through normal prompt admission, so the moved messages get new ids; refuse when the queue holds steering or context items.',
    parameters: {
      type: 'object',
      properties: {
        from: { type: 'integer', description: 'Current 0-based index of the message to move.' },
        to: { type: 'integer', description: 'Target 0-based index after the move.' },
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
        text: `Moved one queued message; the queue is now:\n${value.items.map(item => `${item.index + 1}. ${item.text.slice(0, 120)}`).join('\n')}`,
      }],
    },
    async execute(args, exec) {
      const from = args?.from
      const to = args?.to
      if (!Number.isInteger(from) || !Number.isInteger(to)) throw new Error('from 和 to 必须是整数下标')
      const sessionId = sessionOf(args, exec)
      const ctl = controller()
      if (ctl === undefined) throw new Error('当前装配没有 sessionController，无法重排队列')

      const before = await ctl.state({ sessionId }, AbortSignal.timeout(30_000))
      const queue = reorderableQueue(before)
      if (from < 0 || from >= queue.length || to < 0 || to >= queue.length) {
        throw new Error(`下标超出范围：0..${queue.length - 1}`)
      }
      if (from === to) {
        return { sessionId, moved: 0, items: rows(before) }
      }

      const desired = queue.map(item => item)
      const [moved] = desired.splice(from, 1)
      desired.splice(to, 0, moved)

      // Only the suffix from the first divergence has to be re-admitted.
      let firstDiff = 0
      while (firstDiff < queue.length && queue[firstDiff].id === desired[firstDiff].id) firstDiff += 1
      const suffix = desired.slice(firstDiff)

      // Remove the divergent suffix newest-first, re-checking each id is still pending.
      for (let index = queue.length - 1; index >= firstDiff; index -= 1) {
        const current = await ctl.state({ sessionId }, AbortSignal.timeout(30_000))
        const item = queue[index]
        const stillThere = (Array.isArray(current?.queue) ? current.queue : []).some(entry => String(entry.id) === String(item.id))
        if (!stillThere) {
          throw new Error(`队列在重排过程中被 agent 取走了（item ${String(item.id).slice(0, 8)}…），已中止；请重新执行 queue_list 查看当前顺序`)
        }
        await ctl.updateQueue({ sessionId, itemId: item.id, action: { kind: 'remove' } })
      }

      // Re-admit the suffix in the wanted order.
      for (const item of suffix) {
        await ctl.prompt({
          requestId: randomUUID(),
          sessionId,
          mode: 'queue',
          content: item.content,
        }, AbortSignal.timeout(30_000))
      }

      const after = await ctl.state({ sessionId }, AbortSignal.timeout(30_000))
      return { sessionId, moved: 1, items: rows(after) }
    },
    presentCall: args => ({ card: 'generic', title: 'Reorder pending queue', kind: 'edit', rawInput: { from: args?.from, to: args?.to } }),
  })
}

