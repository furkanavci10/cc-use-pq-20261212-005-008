import test from 'node:test'
import assert from 'node:assert/strict'
import { standard, validatePlan } from '../peel/method.mjs'
import { reconstruct, locate, interpolate } from '../peel/curve.mjs'
import { troughs, integrate, evaluate, rollup } from '../peel/verdict.mjs'
import { example } from '../rig/strip.mjs'

function curve(data, options = {}) {
  const zeroes = [99, 100, 101].map((load, index) =>
    ({ index, tick: index, x: 0, load, route: 'settle' }))
  const readings = data.map(([x, load, route = 'contact', tick], i) =>
    ({ x, load, route, tick: tick ?? 10 + i * 10, index: i + 3 }))
  const method = { ...standard().method, start: 0, end: 2000, ...options }
  const c = reconstruct(example(), { observations: [...zeroes, ...readings] }, method)
  return { ...c, result: evaluate(c, method) }
}

test('plan checks physical and administrative limits', () => {
  const p = standard()
  assert.equal(validatePlan(p), p)
  for (const patch of [
    { start: p.method.end }, { minCoverage: 1001 },
    { maxDelay: 0 }, { gain: -1 }, { maxSpeed: 49 },
    { weakBelow: 86 }, { maxBlind: 17000 }, { minMean: 0 }
  ]) {
    const value = { ...p, method: { ...p.method, ...patch } }
    assert.throws(() => validatePlan(value), { code: 'RANGE' })
  }
  assert.throws(() => validatePlan(standard('Film', ['A', 'A'])), { code: 'SLOTS' })
  assert.throws(() => validatePlan(standard('Film', ['A'])), { code: 'RANGE' })
})

test('window interpolation and work use actual distance, not sample count', () => {
  const c = curve([[0, 0], [1000, 1000], [2000, 2000]], { start: 500, end: 1750 })
  assert.equal(c.spans.length, 2)
  assert.equal(c.spans[0].from, 50)
  assert.equal(c.spans[1].to, 175)
  assert.equal(c.result.metrics.mean, 112.5)
  assert.equal(c.result.metrics.workPerWidth, 0.140625)
  assert.equal(c.result.metrics.peak.x, 1750)
  assert.equal(c.result.metrics.minimum.x, 500)
  assert.ok(Math.abs(c.result.metrics.deviation - 125 / Math.sqrt(12)) < 1e-6)
  assert.equal(locate(c, 750)[0].strength, 75)
  assert.equal(locate(c, 1000).length, 2)
  assert.throws(() => locate(c, 400), { code: 'RANGE' })
  assert.throws(() => interpolate({ x: 0 }, { x: 2 }, 4), { code: 'BOUNDS' })
})

test('stationary readings delimit neighboring slopes without adding work', () => {
  const c = curve([[0, 1000], [1000, 1000], [1000, 500], [2000, 500]])
  assert.equal(c.stations.length, 3)
  assert.equal(c.stations[1].stationaryMs, 10)
  assert.deepEqual(c.stations[1].frameIds, [4, 5])
  assert.equal(c.result.metrics.mean, 75)
  assert.equal(c.result.metrics.workPerWidth, 0.15)
  assert.deepEqual(locate(c, 1000).map(s => s.strength), [100, 50])
  assert.equal(c.result.longestWeak, 1000)
})

test('no interpolation across both sides of a missing frame', () => {
  const c = curve([[0, 1000], [1000, 1000, 'stale'], [2000, 1000]])
  assert.equal(c.runs.length, 1)
  assert.equal(c.coverage.accepted, 0)
  assert.equal(c.result.metrics, null)
  assert.equal(c.result.grade, 'repeat')
  assert.ok(c.result.reservations.includes('NO_METRIC'))
  assert.deepEqual(locate(c, 1000).map(n => n.strength), [null, null])
  assert.equal(integrate([]), null)
})

test('travel outside recorded stroke counts against coverage', () => {
  const c = curve([[500, 1000], [1500, 1000]])
  assert.equal(c.runs.length, 3)
  assert.deepEqual(c.runs[0].reasons, ['OUTSIDE'])
  assert.equal(c.runs.at(-1).length, 500)
  assert.equal(c.coverage.permille, 500)
  const absent = curve([[3000, 0], [4000, 0]])
  assert.equal(absent.coverage.longest, 2000)
  assert.equal(absent.result.grade, 'repeat')
})

test('distance, elapsed time and speed have independent effects', () => {
  const c = curve([[0, 400], [1000, 400, 'contact', 55], [2000, 400, 'contact', 65]])
  assert.deepEqual(c.spans[0].reasons, ['DELAY', 'SPEED'])
  assert.equal(c.spans[1].valid, true)
  const d = curve([[0, 300], [2000, 300, 'contact', 30]], { maxJump: 1500 })
  assert.deepEqual(d.spans[0].reasons, ['DISTANCE'])
  assert.equal(c.result.grade, 'repeat')
  assert.deepEqual(c.result.failures, ['LOW_MEAN'])
  const e = curve([[0, 1000], [1000, 1000], [2000, 1000]], { minSpeed: 100, maxSpeed: 100 })
  assert.equal(e.coverage.permille, 1000)
})

test('coverage equality and longest blind gap are checked separately', () => {
  const points = [[0, 1000], [1000, 1000], [2000, 1000, 'stale']]
  const ok = curve(points, { minCoverage: 500, maxBlind: 1000 })
  const long = curve(points, { minCoverage: 500, maxBlind: 999 })
  const thin = curve(points, { minCoverage: 501, maxBlind: 1000 })
  assert.equal(ok.result.grade, 'pass')
  assert.equal(long.result.grade, 'repeat')
  assert.equal(thin.result.grade, 'repeat')
})

test('trough crossings and equality split weak runs', () => {
  function edge(x, a, b) {
    return { start: x, end: x + 1000, from: a, to: b, valid: true }
  }
  const list = [
    edge(0, 100, 20), edge(1000, 20, 60), edge(2000, 60, 20),
    { valid: false }, edge(4000, 10, 110)
  ]
  const weak = troughs(list, 60)
  assert.equal(weak.length, 3)
  assert.equal(weak[0].start, 500)
  assert.equal(weak[0].end, 2000)
  assert.deepEqual(weak[0].edges, [0, 1])
  assert.equal(weak[1].length, 1000)
  assert.equal(weak[2].length, 500)
  assert.equal(weak[2].minimum, 10)
  assert.deepEqual(troughs([edge(0, 60, 60)], 60), [])
})

test('slot readiness precedes batch spread', () => {
  const p = standard()
  const a = { slot: 'A', run: 'first', mean: 90, grade: 'pass' }
  const b = { slot: 'B', run: 'other', mean: 120, grade: 'pass' }
  const summary = other => rollup(p, [a, { ...b, ...other }])
  assert.equal(rollup(p, []).decision, 'pending')
  assert.deepEqual(rollup(p, [a]).pending, ['B'])
  assert.equal(summary({}).decision, 'release')
  assert.equal(summary({}).median, 105)
  assert.equal(summary({ mean: 121 }).decision, 'review')
  assert.equal(summary({ grade: 'fail' }).decision, 'reject')
  assert.equal(summary({ grade: 'repeat' }).decision, 'pending')
  assert.throws(() => rollup(p, [a, a]), { code: 'SLOTS' })
})
