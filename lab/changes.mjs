import { integer, rounded } from '../common.mjs'
import { fold, report } from './lot.mjs'
import { reopen, reconcile } from './examination.mjs'

function delta(a, b) {
  if (a === null || b === null) return null
  return rounded(b - a)
}

function position(state, slot) {
  const run = state.current.get(slot)
  if (!run) return { phase: 'empty', run: null }
  const row = state.runs.get(run)
  const pending = state.requests.has(slot)
  return {
    phase: pending ? 'authorized' : row.summary.grade,
    run,
    piece: row.summary.piece,
    at: row.revision
  }
}

function transition(archive, before, after, slot) {
  const old = position(before, slot)
  const next = position(after, slot)
  if (old.phase === next.phase && old.run === next.run) return null
  const updated = { slot, old, next }
  if (!old.run || !next.run || old.run === next.run) return updated
  const previous = reopen(archive, before, old.run)
  const current = reopen(archive, after, next.run)
  const detail = reconcile(previous, current)
  const changes = detail.differences
  const routeChanges = changes.filter(item => item.fields.includes('route'))
  const quality = {
    acceptedChange: current.summary.distance - previous.summary.distance,
    meanChange: delta(previous.summary.mean, current.summary.mean),
    troughChange: delta(previous.summary.weak, current.summary.weak)
  }
  return {
    ...updated,
    quality,
    sameIndication: detail.sameOutput,
    sameExecution: detail.samePath,
    changes: changes.length,
    routeChanges: routeChanges.length,
    firstDifference: changes[0] ?? null
  }
}

function reason(entry) {
  const event = entry.event
  switch (event.type) {
    case 'measurement':
      return {
        position: event.summary.slot,
        assigned: event.summary.run,
        replaced: event.replaces,
        concerns: [...event.summary.reservations, ...event.summary.failures]
      }
    case 'request':
      return { operator: event.operator, run: event.run, note: event.reason }
    case 'review':
      return { operator: event.reviewer, decision: event.decision, note: event.reason }
    case 'certificate':
      return { operator: event.operator, decision: event.decision, basis: event.basis }
  }
}

export function changes(archive, from, to) {
  const history = archive.read()
  integer('from', from, 1, history.length)
  integer('to', to, from, history.length)
  const before = fold(history.slice(0, from))
  const after = fold(history.slice(0, to))
  const left = report(before)
  const right = report(after)
  const affected = []
  for (const slot of after.plan.slots) {
    const difference = transition(archive, before, after, slot)
    if (difference) affected.push(difference)
  }
  const actions = history.slice(from, to).map(entry => ({
    operation: entry.operation,
    at: entry.revision,
    type: entry.event.type,
    reason: reason(entry)
  }))
  return {
    lot: left.lot,
    from: { revision: from, head: before.head, decision: left.aggregate.decision },
    to: { revision: to, head: after.head, decision: right.aggregate.decision },
    affected,
    actions,
    medianChange: delta(left.aggregate.median, right.aggregate.median),
    spreadChange: delta(left.aggregate.spread, right.aggregate.spread),
    signed: right.certificate !== null
  }
}
