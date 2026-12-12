import { check, integer, median, rounded } from '../common.mjs'

export function zeroReport(observations, method) {
  const values = observations.filter(p => p.route === 'settle').map(p => p.load)
  check(values.length >= 3, 'ZERO', '缺少实际校零轨迹')
  const low = Math.min(...values)
  const high = Math.max(...values)
  const center = median(values)
  const deviations = values.map(v => Math.abs(v - center))
  return {
    low,
    high,
    center,
    mad: median(deviations),
    range: high - low,
    stable: high - low <= method.zeroRange,
    samples: values.length
  }
}

function point(observation, width, gain) {
  const { x, tick, index, load, route } = observation
  let problem = null
  if (route === 'stale') problem = 'LOST'
  if (route === 'overrange') problem = 'CLIPPED'
  return {
    x,
    tick,
    index,
    route,
    problem,
    strength: load * gain / width
  }
}

function groups(points) {
  const result = []
  for (const p of points) {
    let group = result.at(-1)
    if (!group || group.x !== p.x) {
      group = { x: p.x, readings: [] }
      result.push(group)
    }
    group.readings.push(p)
  }
  return result.map(({ x, readings }) => {
    const first = readings[0]
    const last = readings.at(-1)
    return {
      x,
      first,
      last,
      stationaryMs: last.tick - first.tick,
      frameIds: readings.map(p => p.index),
      invalid: readings.filter(p => p.problem).map(p => p.index)
    }
  })
}

export function interpolate(a, b, x) {
  check(b.x > a.x && x >= a.x && x <= b.x,
    'BOUNDS', '插值超出原始行程')
  if (x === a.x) return a.strength
  if (x === b.x) return b.strength
  return a.strength + (b.strength - a.strength) * (x - a.x) / (b.x - a.x)
}

function bridge(left, right, m) {
  const a = left.last
  const b = right.first
  const start = Math.max(m.start, a.x)
  const end = Math.min(m.end, b.x)
  if (end <= start) return null
  const dt = b.tick - a.tick
  const dx = b.x - a.x
  const speed = dx / dt
  const reasons = new Set()
  for (const p of [a, b]) {
    if (p.problem) reasons.add(p.problem)
  }
  if (dx > m.maxJump) reasons.add('DISTANCE')
  if (dt > m.maxDelay) reasons.add('DELAY')
  if (speed < m.minSpeed || speed > m.maxSpeed) reasons.add('SPEED')
  const valid = reasons.size === 0
  return {
    start,
    end,
    valid,
    reasons: [...reasons],
    frames: [a.index, b.index],
    speed: rounded(speed),
    from: valid ? interpolate(a, b, start) : null,
    to: valid ? interpolate(a, b, end) : null
  }
}

function outside(start, end) {
  return {
    start,
    end,
    valid: false,
    reasons: ['OUTSIDE'],
    frames: [],
    speed: null,
    from: null,
    to: null
  }
}

function fillGaps(edges, method) {
  const spans = []
  let cursor = method.start
  for (const edge of edges) {
    check(edge.start >= cursor, 'ORDER', '行程出现重叠')
    if (edge.start > cursor) spans.push(outside(cursor, edge.start))
    spans.push(edge)
    cursor = edge.end
  }
  if (cursor < method.end) spans.push(outside(cursor, method.end))
  return spans
}

function islands(spans) {
  const runs = []
  for (const [index, span] of spans.entries()) {
    let current = runs.at(-1)
    if (!current || current.valid !== span.valid) {
      current = {
        start: span.start,
        end: span.end,
        valid: span.valid,
        edges: [],
        reasons: []
      }
      runs.push(current)
    }
    current.end = span.end
    current.edges.push(index)
    for (const reason of span.reasons) {
      if (!current.reasons.includes(reason)) current.reasons.push(reason)
    }
  }
  return runs.map(r => ({ ...r, length: r.end - r.start }))
}

export function reconstruct(strip, evidence, method) {
  const { observations } = evidence
  const calibration = zeroReport(observations, method)
  const points = observations
    .filter(p => p.route !== 'settle' && p.route !== 'release_grip')
    .map(p => point(p, strip.width, method.gain))
  check(points.length >= 2, 'EMPTY', '没有可定位的拉伸数据')
  const stations = groups(points)
  const edges = []
  for (let i = 1; i < stations.length; i++) {
    const edge = bridge(stations[i - 1], stations[i], method)
    if (edge) edges.push(edge)
  }
  const spans = fillGaps(edges, method)
  const runs = islands(spans)
  const distance = method.end - method.start
  const accepted = runs.filter(r => r.valid).reduce((sum, r) => sum + r.length, 0)
  const blind = runs.filter(r => !r.valid)
  const longest = Math.max(0, ...blind.map(r => r.length))
  return {
    calibration,
    stations,
    spans,
    runs,
    coverage: {
      distance,
      accepted,
      longest,
      permille: rounded(accepted * 1000 / distance),
      sufficient: accepted * 1000 >= distance * method.minCoverage &&
        longest <= method.maxBlind
    }
  }
}

export function locate(curve, x) {
  const { spans } = curve
  integer('x', x, spans[0].start, spans.at(-1).end)
  const neighbors = spans.filter(s => s.start <= x && x <= s.end)
  return neighbors.map(s => {
    let strength = null
    if (s.valid) {
      const f = (x - s.start) / (s.end - s.start)
      strength = rounded(s.from + (s.to - s.from) * f)
    }
    return {
      range: [s.start, s.end],
      strength,
      reasons: s.reasons,
      frames: s.frames
    }
  })
}
