import test from 'node:test'
import assert from 'node:assert/strict'
import { example, feed, inspectStrip } from '../rig/strip.mjs'
import { withBench } from '../rig/program.mjs'
import { compare, decodePort, pathEvents, witness } from '../rig/witness.mjs'
import { examine } from '../lab/examination.mjs'
import { standard } from '../peel/method.mjs'

const error = code => e => e.code === code

test('input preserves raw counts, ticks, mode and position', () => {
  const s = example('gap')
  const b = feed(s)
  assert.equal(b.toString('ascii', 0, 4), 'PEL1')
  assert.equal(b.readUInt32LE(4), 25)
  const start = 8 + 13 * 16
  assert.equal(b.readUInt32LE(start), 110)
  assert.equal(b.readUInt32LE(start + 4), 10000)
  assert.equal(b.readUInt32LE(start + 8), 0)
  assert.equal(b.readUInt32LE(start + 12), 3)
  assert.deepEqual(inspectStrip(s), { zeroes: 3, pulls: 21, travel: 20000, duration: 220 })
})

test('reject malformed strokes before the instrument starts', () => {
  function bad(change, code) {
    const s = example()
    change(s, s.rows)
    assert.throws(() => feed(s), error(code))
  }
  bad(s => s.width = 1, 'RANGE')
  bad(s => s.slot = '../x', 'ID')
  bad(s => s.rows = {}, 'ROWS')
  bad((s, r) => r[0].adc = 4096, 'RANGE')
  bad((s, r) => r[5].tick = r[4].tick, 'TIME')
  bad((s, r) => r[6].x = 0, 'TRAVEL')
  bad((s, r) => r[8].mode = 'zero', 'ZERO')
  bad((s, r) => r.shift(), 'ZERO')
  bad((s, r) => r[3].mode = 'lost', 'MISSING')
  bad((s, r) => r[3].mode = 'other', 'MODE')
  bad((s, r) => r.pop(), 'INCOMPLETE')
  bad((s, r) => r.at(-1).adc = 1, 'OPEN')
  bad((s, r) => r.push({ ...r.at(-1), tick: 300 }), 'OPEN')
  bad((s, r) => r[3].force = 100, 'FIELD')
  bad(s => delete s.run, 'FIELD')
})

test('identical indicated loads do not prove identical acquisition', () => {
  withBench(bench => {
    const steady = example()
    const gap = example('gap')
    const a = bench.run(steady)
    const b = bench.run(gap)
    assert.equal(bench.identity.gcc, '12.2.0')
    assert.match(bench.identity.version, /QEMU emulator version 11/)
    assert.equal(a.machine.elf, b.machine.elf)
    assert.deepEqual(a.port, b.port)
    assert.notDeepEqual(a.input, b.input)
    const first = examine(standard(), bench.identity, steady, a)
    const second = examine(standard(), bench.identity, gap, b)
    const diff = compare(first.evidence, second.evidence)
    assert.equal(diff.sameOutput, true)
    assert.equal(diff.samePath, false)
    assert.equal(diff.sameInput, false)
    assert.equal(diff.differences.length, 1)
    const [change] = diff.differences
    assert.deepEqual(change.fields, ['route'])
    assert.equal(change.i, 13)
    assert.equal(change.left.route, 'contact')
    assert.equal(change.right.route, 'stale')
    assert.equal(change.right.pc, bench.identity.addresses.stale)
    assert.equal(first.decision.grade, 'pass')
    assert.equal(second.decision.grade, 'repeat')
    assert.equal(first.curve.coverage.accepted, 16000)
    assert.equal(second.curve.coverage.accepted, 14000)
    assert.equal(second.decision.metrics.mean, 100)
    assert.equal(second.curve.coverage.longest, 2000)
    const missing = second.curve.runs.find(r => !r.valid)
    assert.equal(missing.start, 9000)
    assert.equal(missing.end, 11000)
    assert.deepEqual(missing.reasons, ['LOST'])
    const replay = witness(gap, bench.run(gap), bench.identity)
    assert.equal(compare(second.evidence, replay).samePath, true)
  })
})

test('endpoint ADC and overflow agree on port but not on support', () => {
  withBench(bench => {
    const a = example('limit')
    const b = example('clip')
    const observed = examine(standard(), bench.identity, a, bench.run(a))
    const clipped = examine(standard(), bench.identity, b, bench.run(b))
    assert.equal(observed.evidence.identity.port, clipped.evidence.identity.port)
    assert.equal(observed.evidence.counts.overrange, 0)
    assert.equal(clipped.evidence.counts.overrange, 1)
    assert.equal(observed.decision.metrics.peak.value, 307.2)
    assert.equal(clipped.decision.metrics.peak.value, 100)
    assert.equal(observed.decision.grade, 'pass')
    assert.equal(clipped.decision.grade, 'repeat')
    assert.equal(clipped.curve.runs[1].reasons[0], 'CLIPPED')
  })
})

test('a real zero is a measurement, even on a fully detached strip', () => {
  withBench(bench => {
    const s = example('flat')
    const f = examine(standard(), bench.identity, s, bench.run(s))
    assert.equal(f.evidence.counts.floor_zero, 21)
    assert.equal(f.curve.coverage.permille, 1000)
    assert.equal(f.decision.grade, 'fail')
    assert.equal(f.decision.metrics.mean, 0)
    assert.equal(f.decision.longestWeak, 16000)
    assert.deepEqual(f.decision.failures, ['LOW_MEAN', 'LONG_TROUGH'])
  })
})

test('unreadable captures fail closed at specific boundaries', () => {
  withBench(bench => {
    const s = example()
    const c = bench.run(s)
    const check = (patch, code) => assert.throws(() =>
      witness(s, { ...c, ...patch }, bench.identity), error(code))
    check({ input: Buffer.alloc(8) }, 'INPUT')
    check({ machine: { ...c.machine, gcc: 'different' } }, 'MACHINE')
    check({ port: c.port.subarray(0, -4) }, 'PORT')
    const bad = Buffer.from(c.port)
    bad[25] ^= 1
    check({ port: bad }, 'PORT')
    check({ trace: Buffer.from('unfinished') }, 'TRACE')
    check({ trace: Buffer.from('noise\n') }, 'TRACE')
    check({ trace: Buffer.alloc(0) }, 'BOUNDARY')
    const { events } = pathEvents(c.trace, c.machine)
    const cut = c.trace.subarray(0, events.at(-1).offset)
    check({ trace: cut }, 'BOUNDARY')
    const first = events[1]
    const next = events[2]
    const section = c.trace.subarray(first.offset, next.offset)
    check({ trace: Buffer.concat([c.trace, section]) }, 'BOUNDARY')
    const remap = structuredClone(c.machine)
    remap.addresses.record = remap.addresses.settle
    assert.throws(() => pathEvents(c.trace, remap), error('MAPPING'))
    const orders = structuredClone(s.rows)
    orders[3].tick++
    assert.throws(() => decodePort(c.port, orders), error('SYNC'))
    const wrong = example('clip')
    const mix = { ...bench.run(wrong), trace: c.trace }
    assert.throws(() => witness(wrong, mix, bench.identity), error('LOAD'))
  })
})

test('uncertain zero prevents material rejection', () => {
  withBench(bench => {
    const strip = example('drift')
    const result = examine(standard(), bench.identity, strip, bench.run(strip))
    assert.equal(result.curve.calibration.range, 39)
    assert.equal(result.decision.grade, 'repeat')
    assert.deepEqual(result.decision.reservations, ['UNSTABLE_ZERO'])
    assert.equal(result.evidence.counts.release_grip, 1)
  })
})
