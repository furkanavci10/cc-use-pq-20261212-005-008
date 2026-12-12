import {
  closeSync, existsSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync,
  readdirSync, readFileSync, unlinkSync, writeFileSync
} from 'node:fs'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { gzipSync, gunzipSync } from 'node:zlib'
import { canonical, check, digest, parse, sha, shape, LabError } from '../common.mjs'

const pattern = /^[0-9a-f]{64}$/
const rootHash = '0'.repeat(64)
const maxRaw = 18 * 1024 * 1024

function regular(file, limit) {
  check(existsSync(file), 'MISSING', '缺少案卷文件', { file })
  const stat = lstatSync(file)
  check(stat.isFile() && stat.size <= limit, 'FILE', '文件类型或长度错误', { file })
  return readFileSync(file)
}

// Publish only after closing and syncing a complete temporary file. A hard
// link never replaces a simultaneous writer's existing revision.
function publish(folder, leaf, buffer) {
  const temporary = join(folder, '.' + randomUUID())
  const destination = join(folder, leaf)
  const fd = openSync(temporary, 'wx', 0o600)
  try {
    try {
      writeFileSync(fd, buffer)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    try {
      linkSync(temporary, destination)
    } catch (error) {
      if (error.code === 'EEXIST') return false
      throw error
    }
    const wrap = openSync(folder, 'r')
    try {
      fsyncSync(wrap)
    } finally {
      closeSync(wrap)
    }
    return true
  } finally {
    unlinkSync(temporary)
  }
}

function filename(revision) {
  return String(revision).padStart(8, '0') + '.json'
}

export class Archive {
  constructor(folder) {
    this.root = resolve(folder)
    this.journal = join(this.root, 'journal')
    this.store = join(this.root, 'records')
  }

  setup() {
    mkdirSync(this.journal, { recursive: true })
    mkdirSync(this.store, { recursive: true })
  }

  read() {
    if (!existsSync(this.journal)) return []
    const names = readdirSync(this.journal).filter(f => !f.startsWith('.')).sort()
    const history = []
    let last = rootHash
    for (const name of names) {
      const revision = history.length + 1
      check(name === filename(revision), 'CHAIN', '卷内编号不连续', { name, revision })
      const file = join(this.journal, name)
      const entry = parse(regular(file, 256 * 1024).toString(), name)
      shape(entry, ['revision', 'parent', 'operation', 'requestHash', 'event', 'hash'])
      const { hash, ...body } = entry
      check(entry.parent === last && entry.revision === revision && digest(body) === hash,
        'CHAIN', '案卷关联或摘要不符', { revision })
      check(pattern.test(entry.requestHash), 'CHAIN', '操作摘要错误')
      history.push(entry)
      last = hash
    }
    return history
  }

  append(history, operation, requestHash, event) {
    const revision = history.length + 1
    const body = {
      revision,
      parent: history.at(-1)?.hash ?? rootHash,
      operation,
      requestHash,
      event
    }
    const entry = { ...body, hash: digest(body) }
    const bytes = canonical(entry) + '\n'
    check(Buffer.byteLength(bytes) <= 256 * 1024, 'SIZE', '变更记录过大')
    this.setup()
    const fresh = publish(this.journal, filename(revision), bytes)
    if (!fresh) {
      const current = this.read()[revision - 1]
      if (current?.operation === operation && current.requestHash === requestHash) {
        return current
      }
      throw new LabError('CONFLICT', '案卷已变化，请核对最新版本', { revision })
    }
    return entry
  }

  put(bytes) {
    check(Buffer.isBuffer(bytes) && bytes.length <= maxRaw, 'SIZE', '原始记录过大')
    const key = sha(bytes)
    const compressed = gzipSync(bytes, { level: 6 })
    this.setup()
    const reference = { key, length: bytes.length }
    if (!publish(this.store, key + '.gz', compressed)) {
      check(this.get(reference).equals(bytes), 'COLLISION', '内容寻址冲突')
    }
    return reference
  }

  get(reference) {
    shape(reference, ['key', 'length'])
    const { key, length } = reference
    check(pattern.test(key) && Number.isInteger(length) && length >= 0 && length <= maxRaw,
      'REFERENCE', '原始记录引用无效')
    const file = join(this.store, key + '.gz')
    const bytes = regular(file, maxRaw + 65536)
    let raw
    try {
      raw = gunzipSync(bytes, { maxOutputLength: maxRaw })
    } catch {
      throw new LabError('DAMAGED', '原始记录无法展开', { key })
    }
    check(raw.length === length && sha(raw) === key, 'DAMAGED', '原始记录内容不符', { key })
    return raw
  }

  preserve(strip, capture) {
    return {
      strip: this.put(Buffer.from(canonical(strip))),
      machine: this.put(Buffer.from(canonical(capture.machine))),
      input: this.put(capture.input),
      port: this.put(capture.port),
      trace: this.put(capture.trace)
    }
  }

  recover(refs) {
    shape(refs, ['strip', 'machine', 'input', 'port', 'trace'])
    const strip = parse(this.get(refs.strip).toString(), 'strip')
    const machine = parse(this.get(refs.machine).toString(), 'machine')
    return {
      strip,
      capture: {
        machine,
        input: this.get(refs.input),
        trace: this.get(refs.trace),
        port: this.get(refs.port)
      }
    }
  }

  inventory(history) {
    const linked = new Map()
    let referencedBytes = 0
    let references = 0
    for (const entry of history) {
      if (entry.event.type !== 'measurement') continue
      for (const ref of Object.values(entry.event.refs)) {
        linked.set(ref.key, ref)
        referencedBytes += ref.length
        references++
      }
    }
    let storedBytes = 0
    let uniqueBytes = 0
    for (const ref of linked.values()) {
      const path = join(this.store, ref.key + '.gz')
      this.get(ref)
      uniqueBytes += ref.length
      storedBytes += lstatSync(path).size
    }
    const loose = readdirSync(this.store).filter(name =>
      name.endsWith('.gz') && !linked.has(name.slice(0, -3)))
    return { references, distinct: linked.size, referencedBytes, uniqueBytes, storedBytes, loose }
  }
}
