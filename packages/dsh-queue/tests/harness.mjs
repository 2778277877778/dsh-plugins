/**
 * Offline harness for the queue ordering tools. Run with `node tests/harness.mjs`.
 */

import assert from 'node:assert/strict'

const { apply } = await import('../index.js')

const text = value => [{ type: 'text', text: value }]

/** Fake live agent whose inbox implements the splice contract. */
function makeAgent(queued, steering = []) {
  const nextTurn = queued.map((value, index) => ({ id: `q${index}`, content: text(value), source: { kind: 'user' } }))
  const nextStep = steering.map((value, index) => ({ id: `s${index}`, content: text(value), source: { kind: 'user' } }))
  const calls = []
  const inbox = {
    get nextTurn() { return nextTurn },
    get nextStep() { return nextStep },
    splice(target, start, deleteCount, inserted) {
      calls.push({ target, start, deleteCount, ids: inserted.map(message => message.id) })
      const list = target === 'next-turn' ? nextTurn : nextStep
      return list.splice(start, deleteCount, ...inserted)
    },
  }
  return {
    id: 's1',
    status: 'running',
    inbox,
    calls,
    snapshot: () => ({ queued: nextTurn.map(message => message.id), steering: nextStep.map(message => message.id) }),
  }
}

/** Mount the plugin with one fake agent (or none). */
function mount(agent) {
  const tools = new Map()
  const registry = new Map(agent === undefined ? [] : [[agent.id, agent]])
  const ctx = {
    get: name => (name === 'agents' ? { get: id => registry.get(id) } : undefined),
    tools: { register: definition => { tools.set(definition.name, definition); return () => tools.delete(definition.name) } },
  }
  apply(ctx)
  return tools
}

// 1. Listing shows queued items first, then steering, with placements.
const agent = makeAgent(['第一', '第二', '第三'], ['立即引导'])
const tools = mount(agent)
const listed = await tools.get('queue_list').execute({}, { agent: { id: 's1' } })
assert.deepEqual(listed.items.map(item => item.text), ['第一', '第二', '第三', '立即引导'])
assert.deepEqual(listed.items.map(item => item.placement), ['queued', 'queued', 'queued', 'steering'])
assert.equal(listed.active, true)
assert.equal(listed.running, true)

// 2. Moving the first queued item to the end preserves ids and leaves steering alone.
const moved = await tools.get('queue_reorder').execute({ from: 0, to: 2 }, { agent: { id: 's1' } })
assert.equal(moved.moved, 1)
assert.deepEqual(moved.items.filter(item => item.placement === 'queued').map(item => item.text), ['第二', '第三', '第一'])
assert.deepEqual(agent.snapshot(), { queued: ['q1', 'q2', 'q0'], steering: ['s0'] }, 'ids are preserved, not re-issued')
assert.equal(agent.calls.length, 1, 'one splice applies the whole reorder')
assert.equal(agent.calls[0].target, 'next-turn')
assert.equal(agent.calls[0].start, 0)
assert.equal(agent.calls[0].deleteCount, 3)
assert.deepEqual(agent.calls[0].ids, ['q1', 'q2', 'q0'])

// 3. A later move only rewrites the affected suffix.
const suffixBound = makeAgent(['A', 'B', 'C'])
const suffixTools = mount(suffixBound)
await suffixTools.get('queue_reorder').execute({ from: 1, to: 2 }, { agent: { id: 's1' } })
assert.deepEqual(suffixBound.calls[0], { target: 'next-turn', start: 1, deleteCount: 2, ids: ['q2', 'q1'] })
assert.deepEqual(suffixBound.snapshot().queued, ['q0', 'q2', 'q1'])

// 4. Steering does not block a queued reorder.
const withSteering = makeAgent(['A', 'B'], ['steer-1'])
const steeringTools = mount(withSteering)
const steeringMove = await steeringTools.get('queue_reorder').execute({ from: 0, to: 1 }, { agent: { id: 's1' } })
assert.deepEqual(steeringMove.items.filter(item => item.placement === 'queued').map(item => item.text), ['B', 'A'])
assert.deepEqual(withSteering.snapshot().steering, ['s0'], 'the next-step list is untouched')

// 5. A no-op move changes nothing.
const noop = await steeringTools.get('queue_reorder').execute({ from: 1, to: 1 }, { agent: { id: 's1' } })
assert.equal(noop.moved, 0)
assert.equal(withSteering.calls.length, 1, 'no extra splice for a no-op')

// 6. Guards: empty queue, bad indices, missing agent, missing session.
const emptyTools = mount(makeAgent([], []))
await assert.rejects(() => emptyTools.get('queue_reorder').execute({ from: 0, to: 0 }, { agent: { id: 's1' } }), /队列是空的/)
await assert.rejects(() => tools.get('queue_reorder').execute({ from: 0, to: 9 }, { agent: { id: 's1' } }), /下标超出范围/)
await assert.rejects(() => tools.get('queue_reorder').execute({ from: 0.5, to: 1 }, { agent: { id: 's1' } }), /整数/)
await assert.rejects(() => tools.get('queue_reorder').execute({ from: 0, to: 1 }, {}), /没有会话上下文/)
const idleTools = mount(undefined)
await assert.rejects(() => idleTools.get('queue_reorder').execute({ from: 0, to: 1 }, { agent: { id: 's1' } }), /没有活跃的 agent/)
const idleList = await idleTools.get('queue_list').execute({}, { agent: { id: 'nobody' } })
assert.deepEqual(idleList.items, [], 'an inactive session lists an empty queue')
assert.equal(idleList.active, false)

// 7. A shrinking queue is reported instead of pretending success.
const raceAgent = makeAgent(['A', 'B', 'C'])
raceAgent.inbox.splice = () => [] // the agent claimed everything between read and write
const raceTools = mount(raceAgent)
await assert.rejects(() => raceTools.get('queue_reorder').execute({ from: 0, to: 2 }, { agent: { id: 's1' } }), /被取走/)

console.log('queue harness: all assertions passed')
