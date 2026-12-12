import { check, shape, integer, id } from '../common.mjs'

const modes = ['zero', 'pull', 'open', 'lost']
const required = ['tick', 'x', 'adc', 'mode']

export function inspectStrip(strip) {
  shape(strip, ['run', 'piece', 'slot', 'width', 'rows'])
  id(strip.run)
  id(strip.piece)
  id(strip.slot)
  integer('width', strip.width, 100, 100000)
  const rows = strip.rows
  check(Array.isArray(rows), 'ROWS', '缺少采样序列')
  integer('rows', rows.length, 6, 2048)
  let zeroes = 0
  let pulls = 0
  let previous = -1
  let travel = 0
  let opened = false
  for (const [i, row] of rows.entries()) {
    shape(row, required)
    const { tick, x, adc, mode } = row
    integer('tick', tick, 0, 3600000)
    integer('x', x, 0, 1000000)
    integer('adc', adc, 0, 4095)
    check(modes.includes(mode), 'MODE', '采集模式未知', { i })
    check(tick > previous, 'TIME', '毫秒时间应严格递增', { i })
    check(x >= travel, 'TRAVEL', '横梁行程发生倒退', { i })
    check(!opened, 'OPEN', '松夹后出现多余记录', { i })
    if (mode === 'zero') {
      check(!pulls && !x, 'ZERO', '空载校零只能位于起始位置', { i })
      zeroes++
    } else if (mode === 'open') {
      check(adc === 0 && x === travel, 'OPEN', '松夹时应保持末位置并归零')
      opened = true
    } else {
      check(zeroes >= 3, 'ZERO', '校零点少于三个')
      if (mode === 'lost') check(adc === 0, 'MISSING', '失采点不得携带读数', { i })
      pulls++
    }
    previous = tick
    travel = x
  }
  check(opened && pulls >= 2 && travel > 0, 'INCOMPLETE', '缺少有效行程或松夹终点')
  return { zeroes, pulls, travel, duration: previous - rows[0].tick }
}

export function feed(strip) {
  inspectStrip(strip)
  const bytes = Buffer.alloc(8 + strip.rows.length * 16)
  bytes.write('PEL1')
  bytes.writeUInt32LE(strip.rows.length, 4)
  strip.rows.forEach(({ tick, x, adc, mode }, index) => {
    const offset = 8 + index * 16
    bytes.writeUInt32LE(tick, offset)
    bytes.writeUInt32LE(x, offset + 4)
    bytes.writeUInt32LE(adc, offset + 8)
    bytes.writeUInt32LE(modes.indexOf(mode), offset + 12)
  })
  return bytes
}

export function example(kind = 'steady', name = 'R1', slot = 'A') {
  const presets = ['steady', 'weak', 'gap', 'limit', 'clip', 'slack', 'flat', 'drift', 'burst']
  check(presets.includes(kind), 'EXAMPLE', '没有这种试条', { presets })
  const rows = [99, 100, kind === 'drift' ? 138 : 101].map((adc, tick) =>
    ({ tick, x: 0, adc, mode: 'zero' }))
  for (let i = 0; i <= 20; i++) {
    let adc = 1100
    if (kind === 'weak' && i >= 6 && i <= 12) adc = 400
    if (kind === 'burst' && i === 9) adc = 2600
    if (kind === 'limit' && i === 10) adc = 3172
    if (kind === 'clip' && i === 10) adc = 3173
    if (kind === 'flat') adc = 100
    if (kind === 'slack' && i < 4) adc = 98
    const lost = kind === 'gap' && i === 10
    rows.push({
      tick: 10 + i * 10,
      x: i * 1000,
      mode: lost ? 'lost' : 'pull',
      adc: lost ? 0 : adc
    })
  }
  rows.push({ tick: 220, x: 20000, mode: 'open', adc: 0 })
  return { run: name, piece: 'P_' + name, slot, width: 10000, rows }
}
