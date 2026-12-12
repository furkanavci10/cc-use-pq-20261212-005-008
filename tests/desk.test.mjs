import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { Desk } from '../lab/desk.mjs'
import { Archive } from '../lab/archive.mjs'
import { standard } from '../peel/method.mjs'
import { example } from '../rig/strip.mjs'
import { sheet, checkSheet } from '../lab/sheet.mjs'
import { changes } from '../lab/changes.mjs'
import { digest } from '../common.mjs'

function session(t) {
  const dir = mkdtempSync(join(tmpdir(), 'peel-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return new Desk(dir)
}

test('lost stroke, approval, replacement, negative result and locked issue', t => {
  const desk = session(t)
  const open = desk.open('setup', standard())
  assert.equal(open.revision, 1)
  const init = desk.status()
  assert.deepEqual(init.aggregate.pending, ['A', 'B'])
  const a = example('gap')
  const bad = desk.measure('first', 1, a)
  assert.equal(bad.event.summary.grade, 'repeat')
  assert.equal(bad.event.summary.distance, 14000)
  assert.deepEqual(desk.measure('first', 1, a), bad)
  assert.throws(() => desk.measure('first', 1, example()), { code: 'OPERATION' })
  const old = sheet(desk.archive)
  const oldName = old.fingerprint
  const at = desk.at('R1', 10000)
  assert.equal(at.neighbors.length, 2)
  assert.equal(at.observations[1].route, 'stale')
  assert.equal(at.neighbors[0].strength, null)
  const record = desk.evidence('R1', 13)
  assert.equal(record.frame.load, 1000)
  assert.equal(record.source.mode, 'lost')
  assert.equal(record.recordHex.length, 32)
  assert.match(record.lines[0], /stale/)
  assert.match(record.lines.at(-1), /record/)
  const fresh = example('steady', 'R2')
  assert.throws(() => desk.measure('tooSoon', 2, fresh, 'R1'), { code: 'REPLACE' })
  assert.throws(() => desk.request('ask', 1, 'R1', '缺失', 'Li'), { code: 'CONFLICT' })
  assert.throws(() => desk.request('ask', 2, 'R1', '', 'Li'), { code: 'NOTE' })
  const request = desk.request('ask', 2, 'R1', '缺少中段记录', 'Li')
  assert.equal(request.revision, 3)
  assert.equal(desk.status().openRequests.length, 1)
  assert.throws(() => desk.request('more', 3, 'R1', '重复申请', 'Li'), { code: 'REQUEST' })
  assert.throws(() => desk.sign('sign', 3, 'Li'), { code: 'PENDING' })
  assert.throws(() => desk.measure('again', 3, fresh, 'R0'), { code: 'REPLACE' })
  assert.throws(() => desk.measure('again', 3, { ...fresh, piece: a.piece }, 'R1'),
    { code: 'PIECE' })
  const good = desk.measure('again', 3, fresh, 'R1')
  assert.equal(good.event.summary.grade, 'pass')
  const reopened = new Desk(desk.archive.root)
  assert.equal(reopened.read('R1').summary.grade, 'repeat')
  assert.equal(reopened.status().openRequests.length, 0)
  assert.deepEqual(reopened.trials('A').map(t => t.run), ['R1', 'R2'])
  const diff = reopened.compare('R1', 'R2')
  assert.equal(diff.sameOutput, true)
  assert.equal(diff.gradeChanged, true)
  assert.equal(diff.differences[0].rightSpans.length, 2)
  assert.ok(diff.differences[0].rightSpans.every(s => s.valid))
  assert.ok(diff.differences[0].leftSpans.every(s => !s.valid))
  const rows = changes(reopened.archive, 2, 4)
  assert.equal(rows.affected.length, 1)
  const [update] = rows.affected
  assert.equal(update.old.phase, 'repeat')
  assert.equal(update.next.phase, 'pass')
  assert.equal(update.sameIndication, true)
  assert.equal(update.sameExecution, false)
  assert.equal(update.routeChanges, 1)
  assert.equal(update.quality.acceptedChange, 2000)
  assert.equal(rows.actions[0].reason.operator, 'Li')
  assert.equal(rows.actions[1].reason.replaced, 'R1')
  assert.equal(sheet(reopened.archive, 2).fingerprint, oldName)
  assert.equal(checkSheet(reopened.archive, old).current, false)
  assert.throws(() => reopened.request('retry', 4, 'R1', '再来一次', 'Li'),
    { code: 'CURRENT' })
  const b = example('weak', 'R3', 'B')
  reopened.measure('other', 4, b)
  const unfit = reopened.read('R3')
  assert.equal(unfit.summary.grade, 'fail')
  assert.ok(unfit.decision.longestWeak > 6000)
  assert.throws(() => reopened.request('discard', 5, 'R3', '不想保留', 'Li'),
    { code: 'FINAL' })
  assert.throws(() => reopened.review('review', 5, 'release', 'Mo', '同意放行'),
    { code: 'REVIEW' })
  const cert = reopened.sign('sign', 5, 'Han')
  assert.equal(cert.event.decision, 'reject')
  assert.deepEqual(cert.event.runs, ['R2', 'R3'])
  assert.deepEqual(reopened.sign('sign', 5, 'Han'), cert)
  assert.throws(() => reopened.sign('new', 6, 'Wu'), { code: 'CLOSED' })
  assert.throws(() => reopened.measure('more', 6, example('steady', 'R4')), { code: 'CLOSED' })
  const issued = sheet(reopened.archive)
  const check = checkSheet(reopened.archive, issued)
  assert.equal(check.current, true)
  assert.equal(check.signed, true)
  assert.equal(issued.content.positions[0].history.length, 2)
  assert.equal(issued.content.positions[0].history[0].active, false)
  const history = reopened.verify(true)
  assert.equal(history.rows.length, 3)
  assert.equal(history.rows.filter(r => r.active).length, 2)
  assert.ok(history.rows.every(r => r.remeasured))
  assert.ok(history.inventory.uniqueBytes < history.inventory.referencedBytes)
  assert.deepEqual(history.inventory.loose, [])
})

test('review dispersion without changing the actual grades', t => {
  const d = session(t)
  d.open('opening', standard())
  const high = example('steady', 'High', 'B')
  high.width = 7000
  d.measure('one', 1, example())
  d.measure('two', 2, high)
  assert.equal(d.status().aggregate.decision, 'review')
  assert.ok(d.status().aggregate.spread > 30)
  assert.throws(() => d.sign('final', 3, 'Dan'), { code: 'PENDING' })
  assert.throws(() => d.review('approval', 3, 'hold', 'Dan', '无法确认'), { code: 'DECISION' })
  d.review('approval', 3, 'reject', 'Dan', '离散度未能排除')
  assert.equal(d.status().aggregate.decision, 'reject')
  assert.ok(d.status().rows.every(r => r.grade === 'pass'))
  assert.throws(() => d.sign('final', 4, 'Dan'), { code: 'SIGNER' })
  d.sign('final', 4, 'Lu')
  assert.equal(d.status().certificate.operator, 'Lu')
  const diff = changes(d.archive, 3, 5)
  assert.equal(diff.actions[0].reason.operator, 'Dan')
  assert.equal(diff.affected.length, 0)
  assert.equal(diff.signed, true)
  assert.equal(diff.to.decision, 'reject')
  assert.equal(diff.from.decision, 'review')
  assert.throws(() => changes(d.archive, 5, 3), { code: 'RANGE' })
})

test('damaged raw records cannot be issued', t => {
  const d = session(t)
  d.open('start', standard())
  const first = d.measure('measure', 1, example())
  d.measure('second', 2, example('steady', 'B1', 'B'))
  const original = sheet(d.archive)
  const draft = structuredClone(original)
  draft.content.positions[0].history[0].grade = 'fail'
  draft.fingerprint = digest(draft.content)
  assert.throws(() => checkSheet(d.archive, draft), { code: 'SHEET' })
  assert.equal(d.status().aggregate.decision, 'release')
  const ref = first.event.refs.trace
  const file = join(d.archive.store, ref.key + '.gz')
  const saved = readFileSync(file)
  writeFileSync(file, saved.subarray(0, 20))
  assert.throws(() => d.read('R1'), { code: 'DAMAGED' })
  assert.throws(() => d.sign('issue', 3, 'Xia'), { code: 'DAMAGED' })
  assert.equal(d.status().revision, 3)
  writeFileSync(file, saved)
  const signed = d.sign('issue', 3, 'Xia')
  assert.equal(signed.event.decision, 'release')
  const file2 = join(d.archive.journal, '00000002.json')
  const payload = JSON.parse(readFileSync(file2))
  payload.event.summary.grade = 'fail'
  writeFileSync(file2, JSON.stringify(payload))
  assert.throws(() => d.verify(), { code: 'CHAIN' })
})

test('two writers on a common starting revision never replace each other', t => {
  const d = session(t)
  const a = d.archive
  const b = new Archive(a.root)
  const start = a.read()
  const other = b.read()
  const ref = a.put(Buffer.from('test'))
  const x = a.append(start, 'a', digest('first'), { type: 'x' })
  assert.equal(x.revision, 1)
  assert.throws(() => b.append(other, 'b', digest('second'), { type: 'y' }),
    { code: 'CONFLICT' })
  assert.deepEqual(b.append(other, 'a', digest('first'), { type: 'x' }), x)
  assert.equal(a.read()[0].operation, 'a')
  assert.deepEqual(a.inventory(a.read()).loose, [ref.key + '.gz'])
  assert.equal(a.get(ref).toString(), 'test')
  assert.throws(() => b.get({ ...ref, key: 'bad' }), { code: 'REFERENCE' })
  assert.throws(() => b.get({ ...ref, length: 9 }), { code: 'DAMAGED' })
})

test('JSON command interface persists results across processes', t => {
  const d = session(t)
  const root = d.archive.root
  const call = (args, data) => JSON.parse(execFileSync(process.execPath,
    ['cli.mjs', ...args], { input: JSON.stringify(data), encoding: 'utf8' }))
  const plan = call(['plan'])
  const opened = call(['apply', root, '-'], {
    action: 'open', revision: 0, op: 'op1', body: plan
  })
  assert.equal(opened.event.type, 'opened')
  const strip = call(['example', 'burst'])
  const observed = call(['apply', root, '-'], {
    action: 'measure', revision: 1, op: 'op2', body: { strip }
  })
  assert.equal(observed.event.summary.grade, 'pass')
  const status = call(['status', root])
  assert.equal(status.revision, 2)
  assert.deepEqual(status.aggregate.pending, ['B'])
  const point = call(['at', root, 'R1', '9000'])
  assert.equal(point.neighbors[0].strength, 250)
  const audit = call(['verify', root])
  assert.equal(audit.rows[0].remeasured, false)
  const invalid = spawnSync(process.execPath, ['cli.mjs', 'apply', root, '-'],
    { input: '{', encoding: 'utf8' })
  assert.equal(invalid.status, 1)
  assert.equal(JSON.parse(invalid.stderr).code, 'JSON')
  assert.equal(d.status().revision, 2)
})
