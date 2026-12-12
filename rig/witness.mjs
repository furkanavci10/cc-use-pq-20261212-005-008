import { check, digest, sha, shape, integer } from '../common.mjs'
import { feed } from './strip.mjs'

const outcomes = ['settle', 'contact', 'stale', 'overrange', 'floor_zero', 'release_grip']
const markers = [...outcomes, 'measure', 'record', 'finish']

function dictionary(machine) {
  shape(machine, ['version', 'gcc', 'elf', 'source', 'addresses'])
  shape(machine.addresses, markers)
  const lookup = new Map()
  for (const name of markers) {
    const pc = integer('pc', machine.addresses[name], 0x100000, 0x11ffff)
    check(!lookup.has(pc), 'MAPPING', '样机入口冲突', { name, pc })
    lookup.set(pc, name)
  }
  return lookup
}

export function pathEvents(trace, machine) {
  const entries = dictionary(machine)
  const events = []
  const pattern = /^Trace 0: 0x[0-9a-f]+ \[[0-9a-f]+\/([0-9a-f]+)\/[0-9a-f]+\/[0-9a-f]+\]/
  let offset = 0
  let blocks = 0
  let rolling = 0
  // QEMU can announce a block and then stop before executing it at a
  // scheduling boundary. Only retire it once the next line is known.
  let pending
  function retire() {
    if (!pending) return
    const { pc, offset: position } = pending
    rolling = (Math.imul(rolling, 31) + pc) >>> 0
    blocks++
    const name = entries.get(pc)
    if (name) events.push({ name, pc, blocks, offset: position, rolling })
    pending = undefined
  }
  while (offset < trace.length) {
    const end = trace.indexOf(10, offset)
    check(end !== -1, 'TRACE', '末尾执行块不完整', { offset })
    const line = trace.toString('ascii', offset, end)
    const stop = /^Stopped execution of TB chain before (0x[0-9a-f]+) \[([0-9a-f]+)\]/.exec(line)
    if (stop) {
      check(pending && pending.host === stop[1] && pending.pc === Number.parseInt(stop[2], 16),
        'TRACE', '暂停标志找不到对应的待执行块', { offset })
      pending = undefined
    } else {
      retire()
      const match = pattern.exec(line)
      check(match, 'TRACE', '无法辨认执行记录', { offset, line: line.slice(0, 140) })
      const pc = Number.parseInt(match[1], 16)
      check(pc >= 0x100000 && pc < 0x120000, 'TRACE', '执行块超出样机范围', { pc })
      pending = { pc, offset, host: line.split(' ')[2] }
    }
    offset = end + 1
  }
  retire()
  // Guest exit can interrupt the translated epilogue. Only work through
  // the final measurement marker belongs to this run's comparison key.
  const terminal = events.at(-1)
  return { events, blocks: terminal?.blocks ?? 0, rolling: terminal?.rolling ?? 0 }
}

export function decodePort(port, rows) {
  const size = 12 + 16 * rows.length
  check(port.length === size && port.toString('ascii', 0, 4) === 'PRG1',
    'PORT', '仪表读出尺寸或格式不符', { size, observed: port.length })
  let sum = 2166136261
  for (let i = 0; i < size - 4; i++) {
    sum = Math.imul(sum ^ port[i], 16777619) >>> 0
  }
  check(sum === port.readUInt32LE(size - 4), 'PORT', '读数校验不符')
  check(port.readUInt32LE(size - 8) === rows.length, 'COUNT', '终点计数不符')
  return rows.map((row, i) => {
    const offset = 4 + 16 * i
    const index = port.readUInt32LE(offset)
    const tick = port.readUInt32LE(offset + 4)
    const x = port.readUInt32LE(offset + 8)
    const load = port.readUInt32LE(offset + 12)
    check(index === i && tick === row.tick && x === row.x,
      'SYNC', '执行序号、时间或位移与行程不符', { i, index, tick, x })
    return { index, tick, x, load, portOffset: offset }
  })
}

function confirm(row, event, datum, previous, zero) {
  const { name } = event
  const details = { index: datum.index, name, mode: row.mode }
  if (row.mode === 'zero') {
    check(name === 'settle' && datum.load === row.adc, 'TARE', '校零与设备输出不一致', details)
  } else if (row.mode === 'open') {
    check(name === 'release_grip' && !datum.load, 'RELEASE', '缺少松夹执行记录', details)
  } else if (row.mode === 'lost') {
    check(name === 'stale' && datum.load === previous, 'HOLD', '失采沿用值不一致', details)
  } else {
    const expected = Math.max(0, row.adc - zero)
    check(datum.load === Math.min(3072, expected) &&
      (name === 'overrange') === (expected > 3072), 'LOAD', '超量程与实际校零不一致', details)
    const good = (name === 'contact' && datum.load > 0 && datum.load <= 3072) ||
      (name === 'overrange' && datum.load === 3072) ||
      (name === 'floor_zero' && datum.load === 0)
    check(good, 'LOAD', '载荷路径与仪表示值不一致', details)
  }
}

export function witness(strip, capture, expected) {
  const { input, machine, port, trace } = capture
  check(Buffer.isBuffer(input) && input.equals(feed(strip)), 'INPUT', '输入行程不匹配')
  check(digest(machine) === digest(expected), 'MACHINE', '执行物或入口映射已改变')
  const values = decodePort(port, strip.rows)
  const { events, blocks, rolling } = pathEvents(trace, machine)
  check(events.length === 2 * values.length + 2 &&
    events[0].name === 'measure' && events.at(-1).name === 'finish',
    'BOUNDARY', '执行起止或样本数异常', { events: events.length })
  const counts = Object.fromEntries(outcomes.map(k => [k, 0]))
  const tare = values.filter(v => strip.rows[v.index].mode === 'zero')
  const zero = Math.round(tare.reduce((s, p) => s + p.load, 0) / tare.length)
  let previous = 0
  const observations = values.map((value, i) => {
    const decision = events[1 + i * 2]
    const write = events[2 + i * 2]
    check(outcomes.includes(decision.name) && write.name === 'record',
      'ORDER', '判读与写出未成对', { i })
    confirm(strip.rows[i], decision, value, previous, zero)
    if (decision.name !== 'settle') previous = value.load
    counts[decision.name]++
    return {
      ...value,
      route: decision.name,
      pc: decision.pc,
      traceOffset: decision.offset,
      writeOffset: write.offset,
      block: decision.blocks
    }
  })
  const identity = {
    run: strip.run,
    machine: machine.elf,
    input: sha(input),
    port: sha(port),
    path: digest(events.map(e => [e.name, e.pc, e.blocks, e.rolling])),
    blocks,
    rolling
  }
  return { observations, counts, identity, traceHash: sha(trace) }
}

export function compare(left, right) {
  const a = left.observations
  const b = right.observations
  const differences = []
  const size = Math.max(a.length, b.length)
  for (let i = 0; i < size; i++) {
    const x = a[i]
    const y = b[i]
    const fields = []
    if (!x || !y) fields.push('missing')
    else {
      if (x.tick !== y.tick || x.x !== y.x) fields.push('position')
      if (x.load !== y.load) fields.push('load')
      if (x.route !== y.route) fields.push('route')
    }
    if (fields.length) differences.push({ i, fields, left: x ?? null, right: y ?? null })
  }
  return {
    sameMachine: left.identity.machine === right.identity.machine,
    sameInput: left.identity.input === right.identity.input,
    sameOutput: left.identity.port === right.identity.port,
    samePath: left.identity.path === right.identity.path,
    differences
  }
}
