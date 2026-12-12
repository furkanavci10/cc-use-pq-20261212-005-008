import { check, digest, integer } from '../common.mjs'
import { witness, compare } from '../rig/witness.mjs'
import { reconstruct, locate } from '../peel/curve.mjs'
import { evaluate } from '../peel/verdict.mjs'

export function examine(plan, machine, strip, capture) {
  const evidence = witness(strip, capture, machine)
  const curve = reconstruct(strip, evidence, plan.method)
  const decision = evaluate(curve, plan.method)
  const summary = {
    slot: strip.slot,
    piece: strip.piece,
    run: strip.run,
    grade: decision.grade,
    mean: decision.metrics?.mean ?? null,
    reservations: decision.reservations,
    failures: decision.failures,
    distance: curve.coverage.accepted,
    weak: decision.longestWeak,
    path: evidence.identity.path,
    raw: evidence.traceHash,
    evaluation: digest({ curve, decision })
  }
  return { strip, evidence, curve, decision, summary }
}

export function reopen(archive, state, run) {
  const entry = state.runs.get(run)
  check(entry, 'RUN_ID', '未登记这次运行', { run })
  const { strip, capture } = archive.recover(entry.refs)
  const result = examine(state.plan, state.machine, strip, capture)
  check(digest(result.summary) === digest(entry.summary), 'MISMATCH', '原件与已发结论不一致', { run })
  return result
}

export function verifyAll(archive, state, bench) {
  check(state.plan, 'PLAN', '没有已登记的试验批次')
  if (bench) {
    check(digest(state.machine) === digest(bench.identity), 'MACHINE', '当前测量环境已变化')
  }
  const rows = []
  for (const [run, entry] of state.runs) {
    const saved = reopen(archive, state, run)
    let remeasured = false
    if (bench) {
      const capture = bench.run(saved.strip)
      const actual = examine(state.plan, state.machine, saved.strip, capture)
      const diff = compare(saved.evidence, actual.evidence)
      check(diff.sameInput && diff.sameOutput && diff.samePath &&
        actual.summary.evaluation === saved.summary.evaluation,
        'DIVERGED', '重跑得到不同轨迹或结论', { run, first: diff.differences[0] ?? null })
      remeasured = true
    }
    rows.push({
      run,
      active: state.current.get(entry.summary.slot) === run,
      grade: saved.decision.grade,
      evidence: saved.evidence.identity,
      remeasured
    })
  }
  return { head: state.head, revision: state.revision, rows }
}

export function coordinate(result, x) {
  const neighbors = locate(result.curve, x)
  const { observations } = result.evidence
  const frames = new Set(neighbors.flatMap(n => n.frames))
  const station = result.curve.stations.find(s => s.x === x)
  if (station) {
    for (const i of station.frameIds) frames.add(i)
  }
  const findings = result.decision.weak.filter(w => x >= w.start && x <= w.end)
  return {
    run: result.strip.run,
    x,
    neighbors,
    findings,
    observations: [...frames].sort((a, b) => a - b).map(i => observations[i]),
    trace: result.evidence.traceHash
  }
}

export function context(archive, state, run, index) {
  const result = reopen(archive, state, run)
  const all = result.evidence.observations
  integer('index', index, 0, all.length - 1)
  const frame = all[index]
  const { capture } = archive.recover(state.runs.get(run).refs)
  const end = capture.trace.indexOf(10, frame.writeOffset)
  const trace = capture.trace.toString('ascii', frame.traceOffset, end)
  const record = capture.port.subarray(frame.portOffset, frame.portOffset + 16)
  return {
    run,
    frame,
    source: result.strip.rows[index],
    recordHex: record.toString('hex'),
    lines: trace.split('\n'),
    traceHash: result.evidence.traceHash,
    machine: capture.machine.elf
  }
}

export function reconcile(left, right) {
  const differences = compare(left.evidence, right.evidence)
  const rows = differences.differences.map(change => {
    const hit = (curve, frame) => curve.spans
      .filter(s => s.frames.includes(frame))
      .map(s => ({ start: s.start, end: s.end, valid: s.valid }))
    return {
      ...change,
      leftSpans: hit(left.curve, change.i),
      rightSpans: hit(right.curve, change.i)
    }
  })
  return {
    ...differences,
    differences: rows,
    left: left.summary,
    right: right.summary,
    gradeChanged: left.summary.grade !== right.summary.grade
  }
}
