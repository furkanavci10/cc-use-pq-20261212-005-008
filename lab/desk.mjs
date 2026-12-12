import { Archive } from './archive.mjs'
import { check, digest, id, integer, shape } from '../common.mjs'
import { validatePlan } from '../peel/method.mjs'
import { fold, permit, report, authorize, assess, issue, lineage } from './lot.mjs'
import { examine, reopen, verifyAll, coordinate, reconcile, context } from './examination.mjs'
import { withBench } from '../rig/program.mjs'

export class Desk {
  constructor(folder) {
    this.archive = new Archive(folder)
  }

  transact(operation, revision, request, prepare) {
    id(operation)
    integer('revision', revision, 0, 99999998)
    const history = this.archive.read()
    const requestHash = digest(request)
    const old = history.find(e => e.operation === operation)
    if (old) {
      check(old.requestHash === requestHash, 'OPERATION', '同号操作内容不同')
      return old
    }
    const state = fold(history)
    check(state.revision === revision, 'CONFLICT', '操作所依据的批次版本已过期', {
      expected: revision, actual: state.revision
    })
    const event = prepare(state)
    return this.archive.append(history, operation, requestHash, event)
  }

  open(operation, plan) {
    validatePlan(plan)
    return this.transact(operation, 0, { type: 'open', plan }, () =>
      withBench(bench => ({ type: 'opened', plan, machine: bench.identity })))
  }

  measure(operation, revision, strip, replaces = null) {
    const request = { type: 'measurement', strip, replaces }
    return this.transact(operation, revision, request, state => {
      permit(state, strip, replaces)
      return withBench(bench => {
        check(digest(bench.identity) === digest(state.machine),
          'MACHINE', '执行物与开批时不一致')
        const capture = bench.run(strip)
        const { summary } = examine(state.plan, state.machine, strip, capture)
        const refs = this.archive.preserve(strip, capture)
        return { type: 'measurement', summary, refs, replaces }
      })
    })
  }

  request(operation, revision, run, reason, operator) {
    const request = { type: 'request', run, reason, operator }
    return this.transact(operation, revision, request, state =>
      authorize(state, run, reason, operator))
  }

  review(operation, revision, decision, reviewer, reason) {
    const request = { type: 'review', decision, reviewer, reason }
    return this.transact(operation, revision, request, state =>
      assess(state, decision, reviewer, reason))
  }

  sign(operation, revision, operator) {
    return this.transact(operation, revision, { type: 'sign', operator }, state => {
      const certificate = issue(state, operator)
      verifyAll(this.archive, state)
      return certificate
    })
  }

  state(revision) {
    const history = this.archive.read()
    if (revision === undefined) return fold(history)
    integer('revision', revision, 1, history.length)
    return fold(history.slice(0, revision))
  }

  status(revision) {
    return report(this.state(revision))
  }

  trials(slot) {
    return lineage(this.state(), id(slot))
  }

  read(run) {
    return reopen(this.archive, this.state(), id(run))
  }

  at(run, x) {
    return coordinate(this.read(run), x)
  }

  evidence(run, index) {
    return context(this.archive, this.state(), id(run), index)
  }

  compare(run, other) {
    const state = this.state()
    const left = reopen(this.archive, state, id(run))
    const right = reopen(this.archive, state, id(other))
    return reconcile(left, right)
  }

  verify(repeat = false) {
    const entries = this.archive.read()
    const state = fold(entries)
    check(state.plan, 'PLAN', '没有已登记的试验批次')
    const inventory = this.archive.inventory(entries)
    const perform = bench => verifyAll(this.archive, state, bench)
    const result = repeat ? withBench(perform) : perform()
    return { ...result, inventory }
  }

  execute(message) {
    shape(message, ['op', 'revision', 'action', 'body'])
    const { op, revision, action, body } = message
    switch (action) {
      case 'open':
        check(revision === 0, 'CONFLICT', '开批版本为零')
        return this.open(op, body)
      case 'measure':
        shape(body, ['strip'], ['replaces'])
        return this.measure(op, revision, body.strip, body.replaces)
      case 'request':
        shape(body, ['run', 'reason', 'operator'])
        return this.request(op, revision, body.run, body.reason, body.operator)
      case 'review':
        shape(body, ['decision', 'reviewer', 'reason'])
        return this.review(op, revision, body.decision, body.reviewer, body.reason)
      case 'sign':
        shape(body, ['operator'])
        return this.sign(op, revision, body.operator)
      default:
        check(false, 'ACTION', '未知的实验操作', { action })
    }
  }
}
