import { check, median, rounded } from '../common.mjs'

function lowPart(span, threshold) {
  if (!span.valid) return null
  if (span.from >= threshold && span.to >= threshold) return null
  let start = span.start
  let end = span.end
  if (span.from >= threshold || span.to >= threshold) {
    const fraction = (threshold - span.from) / (span.to - span.from)
    const crossing = start + (end - start) * fraction
    if (span.from >= threshold) start = crossing
    else end = crossing
  }
  return { start, end }
}

export function troughs(spans, threshold) {
  const result = []
  let active = null
  for (const [index, s] of spans.entries()) {
    const part = lowPart(s, threshold)
    if (!part) {
      active = null
      continue
    }
    if (!active || part.start !== active.end || s.from >= threshold) {
      active = { start: part.start, end: part.end, edges: [], minimum: Infinity }
      result.push(active)
    }
    active.end = part.end
    active.edges.push(index)
    active.minimum = Math.min(active.minimum, s.from, s.to)
    if (s.to >= threshold) active = null
  }
  return result.map(r => ({
    ...r,
    start: rounded(r.start),
    end: rounded(r.end),
    length: rounded(r.end - r.start),
    minimum: rounded(r.minimum)
  }))
}

export function integrate(spans) {
  let area = 0
  let second = 0
  let length = 0
  let peak = null
  let minimum = null
  let correction = 0
  for (const span of spans) {
    if (!span.valid) continue
    const width = span.end - span.start
    check(width > 0, 'WIDTH', '区间长度必须为正')
    const { from, to } = span
    const term = (from + to) * width / 2 - correction
    const sum = area + term
    correction = (sum - area) - term
    area = sum
    length += width
    second += width * (from * from + from * to + to * to) / 3
    for (const [x, value] of [[span.start, from], [span.end, to]]) {
      const point = { x, value: rounded(value), frames: span.frames }
      if (!peak || point.value > peak.value) peak = point
      if (!minimum || point.value < minimum.value) minimum = point
    }
  }
  if (!length) return null
  const mean = area / length
  const variance = Math.max(0, second / length - mean * mean)
  return {
    length,
    mean: rounded(mean),
    workPerWidth: rounded(area / 1e6),
    deviation: rounded(Math.sqrt(variance)),
    peak,
    minimum
  }
}

export function evaluate(curve, method) {
  const { spans, calibration, coverage } = curve
  const weak = troughs(spans, method.weakBelow)
  const metrics = integrate(spans)
  const reservations = []
  const failures = []
  if (!calibration.stable) reservations.push('UNSTABLE_ZERO')
  if (!coverage.sufficient) reservations.push('INSUFFICIENT_TRAVEL')
  if (!metrics) reservations.push('NO_METRIC')
  if (metrics && metrics.mean < method.minMean) failures.push('LOW_MEAN')
  const longestWeak = Math.max(0, ...weak.map(w => w.length))
  if (longestWeak > method.maxWeakSpan) failures.push('LONG_TROUGH')
  let grade = 'pass'
  if (failures.length) grade = 'fail'
  if (reservations.length) grade = 'repeat'
  return { grade, reservations, failures, metrics, weak, longestWeak }
}

export function rollup(plan, rows) {
  const pending = []
  const rejected = []
  const accepted = []
  const bySlot = new Map(rows.map(row => [row.slot, row]))
  check(bySlot.size === rows.length, 'SLOTS', '同一位置有多个现行结果')
  for (const slot of plan.slots) {
    const row = bySlot.get(slot)
    if (!row || row.grade === 'repeat') {
      pending.push(slot)
    } else {
      if (row.grade === 'fail') rejected.push(slot)
      accepted.push(row)
    }
  }
  const values = accepted.map(r => r.mean)
  const spread = values.length ? rounded(Math.max(...values) - Math.min(...values)) : null
  let decision = 'pending'
  if (!pending.length) {
    if (rejected.length) decision = 'reject'
    else decision = spread > plan.method.maxSpread ? 'review' : 'release'
  }
  return {
    decision,
    pending,
    rejected,
    contributing: accepted.map(r => r.run),
    median: values.length ? rounded(median(values)) : null,
    spread
  }
}
