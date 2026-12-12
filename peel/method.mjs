import { check, id, integer, shape, unique } from '../common.mjs'

export function standard(lot = 'Film7', slots = ['A', 'B']) {
  return {
    lot,
    slots,
    method: {
      start: 2000,
      end: 18000,
      maxJump: 2000,
      maxDelay: 25,
      zeroRange: 8,
      minCoverage: 960,
      maxBlind: 1200,
      minMean: 85,
      weakBelow: 60,
      maxWeakSpan: 2500,
      minSpeed: 50,
      maxSpeed: 150,
      maxSpread: 30,
      gain: 1000
    }
  }
}

export function validatePlan(plan) {
  shape(plan, ['lot', 'slots', 'method'])
  id(plan.lot)
  check(Array.isArray(plan.slots), 'SLOTS', '必须列出取样位置')
  integer('slots', plan.slots.length, 2, 24)
  unique(plan.slots, id, 'SLOTS')
  const m = plan.method
  shape(m, Object.keys(standard().method))
  integer('start', m.start, 0, 999999)
  integer('end', m.end, m.start + 1, 1000000)
  integer('maxJump', m.maxJump, 1, 1000000)
  integer('maxDelay', m.maxDelay, 1, 3600000)
  integer('zeroRange', m.zeroRange, 0, 4095)
  integer('minCoverage', m.minCoverage, 1, 1000)
  integer('maxBlind', m.maxBlind, 0, m.end - m.start)
  integer('minMean', m.minMean, 1, 1000000)
  integer('weakBelow', m.weakBelow, 1, m.minMean)
  integer('maxWeakSpan', m.maxWeakSpan, 0, m.end - m.start)
  integer('minSpeed', m.minSpeed, 1, 1000000)
  integer('maxSpeed', m.maxSpeed, m.minSpeed, 1000000)
  integer('maxSpread', m.maxSpread, 0, 1000000)
  integer('gain', m.gain, 1, 10000)
  return plan
}
