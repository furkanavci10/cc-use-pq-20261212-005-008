import { check, digest, id, integer } from '../common.mjs'
import { validatePlan } from '../peel/method.mjs'
import { rollup } from '../peel/verdict.mjs'
import { inspectStrip } from '../rig/strip.mjs'

function text(value) {
  check(typeof value === 'string' && value.trim() === value &&
    value.length >= 2 && value.length <= 300, 'NOTE', '需要明确的处置说明')
  return value
}

export function projection() {
  return {
    revision: 0,
    head: null,
    plan: null,
    machine: null,
    current: new Map(),
    runs: new Map(),
    requests: new Map(),
    pieces: new Set(),
    operations: new Set(),
    approval: null,
    certificate: null
  }
}

export function active(state) {
  check(state.plan, 'PLAN', '未开立试验批次')
  check(!state.certificate, 'CLOSED', '已签发的案卷不可再改动')
}

export function report(state) {
  check(state.plan, 'PLAN', '没有已登记的试验批次')
  const rows = []
  for (const slot of state.plan.slots) {
    const run = state.current.get(slot)
    if (!run) continue
    const entry = state.runs.get(run)
    rows.push({ ...entry.summary, revision: entry.revision })
  }
  const aggregate = rollup(state.plan, rows)
  if (state.approval) aggregate.decision = state.approval.decision
  return {
    lot: state.plan.lot,
    method: digest(state.plan.method),
    revision: state.revision,
    head: state.head,
    rows,
    aggregate,
    openRequests: [...state.requests.values()],
    approval: state.approval,
    certificate: state.certificate
  }
}

export function permit(state, strip, replacement) {
  active(state)
  inspectStrip(strip)
  const { slot, run, piece } = strip
  check(state.plan.slots.includes(slot), 'SLOT', '未计划的取样位置', { slot })
  check(!state.pieces.has(piece), 'PIECE', '试条已消耗，不可重复使用', { piece })
  check(!state.runs.has(run), 'RUN_ID', '运行编号已存在', { run })
  const old = state.current.get(slot)
  if (old) {
    const ticket = state.requests.get(slot)
    check(ticket && ticket.run === replacement && old === replacement,
      'REPLACE', '仅可凭当前复测申请替换同一位置', { slot, old })
  } else {
    check(replacement === null, 'REPLACE', '首测不能指定替换对象')
  }
}

export function authorize(state, run, reason, operator) {
  active(state)
  const row = state.runs.get(id(run))?.summary
  check(row && row.run === state.current.get(row.slot), 'CURRENT', '只能处理当前位置的试条')
  check(row.grade === 'repeat', 'FINAL', '有效的不合格试条不得通过复测抹去')
  check(!state.requests.has(row.slot), 'REQUEST', '此位置已有未完成申请')
  return { type: 'request', slot: row.slot, run, reason: text(reason), operator: id(operator) }
}

export function assess(state, decision, reviewer, reason) {
  active(state)
  check(['release', 'reject'].includes(decision), 'DECISION', '会签结论无效')
  check(report(state).aggregate.decision === 'review',
    'REVIEW', '仅离散度超差且无缺测的批次可会签')
  return { type: 'review', decision, reviewer: id(reviewer), reason: text(reason), basis: state.head }
}

export function issue(state, operator) {
  active(state)
  const summary = report(state)
  const { decision } = summary.aggregate
  check(['release', 'reject'].includes(decision), 'PENDING', '批次仍有待办事项')
  check(!state.requests.size, 'REQUEST', '复测申请尚未关闭')
  check(state.approval?.reviewer !== operator, 'SIGNER', '会签与签发需分别署名')
  return {
    type: 'certificate',
    lot: state.plan.lot,
    operator: id(operator),
    decision,
    basis: state.head,
    summary: digest(summary),
    runs: summary.rows.map(r => r.run)
  }
}

function register(state, entry) {
  const { event, revision } = entry
  const { summary, replaces } = event
  active(state)
  const { slot, run, piece, grade } = summary
  check(state.plan.slots.includes(slot) && !state.runs.has(id(run)) &&
    !state.pieces.has(id(piece)), 'REGISTER', '试条身份冲突')
  check(['pass', 'fail', 'repeat'].includes(grade), 'REGISTER', '试条结论无效')
  const previous = state.current.get(slot) ?? null
  check(previous === replaces, 'REGISTER', '缺少历史版本关联')
  if (previous) {
    check(state.requests.get(slot)?.run === previous, 'REGISTER', '未获复测许可')
    state.requests.delete(slot)
  }
  state.current.set(slot, run)
  state.pieces.add(piece)
  state.runs.set(run, { ...event, revision })
}

export function fold(entries) {
  const state = projection()
  for (const entry of entries) {
    const { event, operation, revision } = entry
    integer('revision', revision, state.revision + 1, state.revision + 1)
    check(!state.operations.has(id(operation)), 'OPERATION', '重复的操作编号')
    state.operations.add(operation)
    let expected
    switch (event.type) {
      case 'opened':
        check(revision === 1, 'PLAN', '不可更换已开立的计划')
        state.plan = validatePlan(event.plan)
        state.machine = event.machine
        break
      case 'measurement':
        register(state, entry)
        break
      case 'request':
        expected = authorize(state, event.run, event.reason, event.operator)
        state.requests.set(event.slot, expected)
        break
      case 'review':
        expected = assess(state, event.decision, event.reviewer, event.reason)
        state.approval = expected
        break
      case 'certificate':
        expected = issue(state, event.operator)
        state.certificate = expected
        break
      default:
        check(false, 'EVENT', '无法解释的批次操作')
    }
    if (expected) check(digest(expected) === digest(event), 'EVENT', '操作与历史不一致')
    state.revision = revision
    state.head = entry.hash
  }
  return state
}

export function lineage(state, slot) {
  check(state.plan?.slots.includes(slot), 'SLOT', '未知取样位置')
  const records = []
  let run = state.current.get(slot)
  while (run) {
    const row = state.runs.get(run)
    records.push({
      run,
      piece: row.summary.piece,
      grade: row.summary.grade,
      reasons: row.summary.reservations,
      revision: row.revision
    })
    run = row.replaces
  }
  return records.reverse()
}
