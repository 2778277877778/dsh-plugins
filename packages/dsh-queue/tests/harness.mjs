/**
 * Offline harness for the queue ordering tools. Run with `node tests/harness.mjs`.
 */

import assert from 'node:assert/strict'

const { apply } = await import('../index.js')

/** In-memory stand-in for the Host session controller. */
function makeController(initial) {
  let queue = initial.map(item => ({ ...item }))
  let sequence = 0
  const ctl = {
    state: async () => ({ cursor: 1, active: true, running: true, pendingInput: [], queue: queue.map(item => ({ ...item })) }),
    updateQueue: async ({ itemId, action }) => {
      if (action.kind !== 'remove') return { accepted: true }
      queue = queue.filter(item => String(item.id) !== String(itemId))
      return { accepted: true }
    },
    prompt: async ({ content }) => {
      sequence += 1
      queue.push({ id: `new-${sequence}`, placement: 'queued', content })
      return { accepted: true }
    },
  }
  return {
    ctl,
    snapshot: () => queue,
    /** Simulate the agent claiming the tail item during a reorder. */
    dropOne: () => { queue = queue.slice(0, -1) },
  }
}

const text = value => [{ type: 'text', text: value }]

/** Install the plugin against one fake controller. */
function mount(box) {
  const tools = new Map()
  const ctx = {
    get: name => (name === 'sessionController' ? box.ctl : undefined),
    tools: { register: definition => { tools.set(definition.name, definition); return () => tools.delete(definition.name) } },
  }
  apply(ctx)
  return tools
}

// 1. Listing reports order, ids, placement and text.
const first = makeController([
  { id: 'a', placement: 'queued', content: text('第一条') },
  { id: 'b', placement: 'queued', content: text('第二条') },
  { id: 'c', placement: 'queued', content: text('第三条') },
])
const tools = mount(first)
assert.deepEqual([...tools.keys()].sort(), ['queue_list', 'queue_reorder'])
const listed = await tools.get('queue_list').execute({}, { agent: { id: 's1' } })
assert.equal(listed.sessionId, 's1')
assert.deepEqual(listed.items.map(item => item.text), ['第一条', '第二条', '第三条'])
assert.equal(listed.items[1].id, 'b')

// 2. Moving the first item to the end re-admits the whole corrupted suffix.
const moved = await tools.get('queue_reorder').execute({ from: 0, to: 2 }, { agent: { id: 's1' } })
assert.equal(moved.moved, 1)
assert.deepEqual(moved.items.map(item => item.text), ['第二条', '第三条', '第一条'])
assert.deepEqual(moved.items.map(item => item.id), ['new-1', 'new-2', 'new-3'], 'the moved suffix gets fresh ids')
assert.equal(first.snapshot().length, 3, 'no message is duplicated or lost')

// 3. Moving an item one slot later only re-admits the affected suffix.
const second = makeController([
  { id: 'a', placement: 'queued', content: text('A') },
  { id: 'b', placement: 'queued', content: text('B') },
  { id: 'c', placement: 'queued', content: text('C') },
])
const tools2 = mount(second)
const later = await tools2.get('queue_reorder').execute({ from: 1, to: 2 }, { agent: { id: 's2' } })
assert.deepEqual(later.items.map(item => item.text), ['A', 'C', 'B'])
assert.equal(later.items[0].id, 'a', 'the untouched prefix keeps its id')
assert.equal(later.items[1].id, 'new-1', 'only the suffix is re-admitted')
assert.equal(later.items[2].id, 'new-2')

// 3b. Moving the last item to the front has to re-admit everything.
const third = makeController([
  { id: 'a', placement: 'queued', content: text('A') },
  { id: 'b', placement: 'queued', content: text('B') },
  { id: 'c', placement: 'queued', content: text('C') },
])
const tools3 = mount(third)
const front = await tools3.get('queue_reorder').execute({ from: 2, to: 0 }, { agent: { id: 's2b' } })
assert.deepEqual(front.items.map(item => item.text), ['C', 'A', 'B'])
assert.equal(front.items[0].id, 'new-1')

// 4. A no-op move changes nothing.
const noop = await tools2.get('queue_reorder').execute({ from: 1, to: 1 }, { agent: { id: 's2' } })
assert.equal(noop.moved, 0)
assert.deepEqual(noop.items.map(item => item.id), later.items.map(item => item.id))

// 5. Empty, out-of-range, and foreign placements are refused with clear errors.
const empty = mount(makeController([]))
await assert.rejects(() => empty.get('queue_reorder').execute({ from: 0, to: 0 }, { agent: { id: 's3' } }), /队列是空的/)
const steering = mount(makeController([
  { id: 'a', placement: 'queued', content: text('x') },
  { id: 'b', placement: 'steering', content: text('y') },
]))
await assert.rejects(() => steering.get('queue_reorder').execute({ from: 0, to: 1 }, { agent: { id: 's4' } }), /steering/)
await assert.rejects(() => tools2.get('queue_reorder').execute({ from: 0, to: 9 }, { agent: { id: 's2' } }), /下标超出范围/)
await assert.rejects(() => tools2.get('queue_reorder').execute({ from: 0.5, to: 1 }, { agent: { id: 's2' } }), /整数/)
await assert.rejects(
  () => tools2.get('queue_reorder').execute({ from: 0, to: 1 }, {}),
  /没有会话上下文/,
  'a caller without a session must pass sessionId',
)

// 6. A concurrent claim aborts instead of duplicating a message.
const race = makeController([
  { id: 'a', placement: 'queued', content: text('A') },
  { id: 'b', placement: 'queued', content: text('B') },
  { id: 'c', placement: 'queued', content: text('C') },
])
const racingTools = mount(race)
// Removing from the tail drops 'c' first; simulate the agent taking 'b' meanwhile.
const originalState = race.ctl.state
let calls = 0
race.ctl.state = async () => {
  calls += 1
  if (calls === 2) race.dropOne()
  return originalState()
}
await assert.rejects(() => racingTools.get('queue_reorder').execute({ from: 0, to: 2 }, { agent: { id: 's5' } }), /被 agent 取走/)
assert.ok(race.snapshot().length <= 2, 'the aborted reorder adds nothing back')

console.log('queue harness: all assertions passed')

