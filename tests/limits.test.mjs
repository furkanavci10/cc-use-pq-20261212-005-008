import test from 'node:test'
import assert from 'node:assert/strict'
import { example, feed } from '../rig/strip.mjs'
import { withBench } from '../rig/program.mjs'
import { witness, compare } from '../rig/witness.mjs'
import { standard } from '../peel/method.mjs'
import { examine } from '../lab/examination.mjs'

test('longest supported stroke keeps each transition, including the final exit', () => {
  const s = example()
  s.rows.length = 3
  for (let i = 0; i < 2044; i++) {
    const lost = i % 127 === 0
    s.rows.push({
      tick: 4 + i,
      x: i * 100,
      mode: lost ? 'lost' : 'pull',
      adc: lost ? 0 : 1100 + i % 31
    })
  }
  s.rows.push({ tick: 2050, x: 204300, adc: 0, mode: 'open' })
  withBench(bench => {
    const a = bench.run(s)
    const b = bench.run(s)
    const observed = witness(s, a, bench.identity)
    const replica = witness(s, b, bench.identity)
    const check = compare(observed, replica)
    assert.equal(check.samePath, true)
    assert.equal(check.sameOutput, true)
    assert.equal(observed.observations.length, 2048)
    assert.equal(observed.counts.stale, 17)
    assert.equal(observed.observations[3].load, 0)
    assert.equal(observed.observations.at(-1).route, 'release_grip')
    assert.equal(observed.observations.at(-2).x, 204300)
    assert.ok(observed.identity.blocks > 2048)
    assert.ok(a.trace.length > 1024 * 1024)
    assert.equal(a.port.length, 2048 * 16 + 12)
    assert.equal(a.input.length, 2048 * 16 + 8)
  })
  s.rows.push({ tick: 2060, x: 204300, adc: 0, mode: 'open' })
  assert.throws(() => feed(s), { code: 'RANGE' })
})

test('repeated coordinate uses the two recorded flanks, not a synthetic average', () => {
  const s = example()
  const previous = s.rows[13]
  s.rows.splice(14, 0, { ...previous, tick: previous.tick + 1, mode: 'lost', adc: 0 })
  withBench(bench => {
    const run = examine(standard(), bench.identity, s, bench.run(s))
    assert.equal(run.curve.coverage.accepted, 15000)
    assert.equal(run.curve.coverage.longest, 1000)
    assert.equal(run.curve.stations[10].stationaryMs, 1)
    assert.deepEqual(run.curve.stations[10].invalid, [14])
    assert.equal(run.curve.runs[1].start, 10000)
    assert.equal(run.curve.runs[1].end, 11000)
    assert.equal(run.decision.grade, 'repeat')
  })
})
