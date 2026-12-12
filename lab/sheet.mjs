import { check, digest } from '../common.mjs'
import { fold, report, lineage } from './lot.mjs'
import { reopen } from './examination.mjs'

function evidenceRow(trial) {
  const { summary, curve, evidence, decision } = trial
  const { metrics, weak } = decision
  const exclusions = curve.runs.filter(r => !r.valid).map(r => ({
    start: r.start,
    end: r.end,
    reasons: r.reasons,
    samples: [...new Set(r.edges.flatMap(i => curve.spans[i].frames))]
  }))
  return {
    ...summary,
    coverage: curve.coverage,
    calibration: curve.calibration,
    metrics,
    exclusions,
    weak,
    paths: evidence.counts,
    identity: evidence.identity
  }
}

export function sheet(archive, revision) {
  const entries = archive.read()
  const final = fold(entries)
  check(final.plan, 'PLAN', '尚未开批')
  const n = revision ?? final.revision
  check(Number.isSafeInteger(n) && n >= 1 && n <= final.revision,
    'RANGE', '找不到指定历史版本')
  const state = fold(entries.slice(0, n))
  const status = report(state)
  const positions = []
  for (const slot of state.plan.slots) {
    const trials = lineage(state, slot)
    const history = []
    for (const t of trials) {
      const trial = reopen(archive, state, t.run)
      const approval = entries.slice(0, n).find(item =>
        item.event.type === 'request' && item.event.run === t.run)
      history.push({
        ...t,
        active: state.current.get(slot) === t.run,
        evidence: evidenceRow(trial),
        request: approval?.event ?? null
      })
    }
    positions.push({ slot, history })
  }
  const content = {
    plan: state.plan,
    instrument: state.machine.elf,
    status,
    positions
  }
  return { content, fingerprint: digest(content) }
}

export function checkSheet(archive, supplied) {
  const original = sheet(archive, supplied.content?.status?.revision)
  const actual = digest(supplied.content)
  check(actual === supplied.fingerprint && actual === original.fingerprint,
    'SHEET', '出具清单与相应版本不一致')
  const latest = archive.read().at(-1)
  return {
    fingerprint: actual,
    revision: original.content.status.revision,
    current: latest.hash === original.content.status.head,
    signed: Boolean(original.content.status.certificate)
  }
}
