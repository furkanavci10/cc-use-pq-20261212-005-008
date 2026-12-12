import { createHash } from 'node:crypto'

export class LabError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'LabError'
    this.code = code
    this.details = details
  }
}

export function check(condition, code, text, details) {
  if (!condition) throw new LabError(code, text, details)
}

export function shape(input, required, optional = []) {
  check(input && typeof input === 'object' && !Array.isArray(input),
    'TYPE', '需要对象')
  for (const field of required) {
    check(Object.hasOwn(input, field), 'FIELD', '缺少字段', { field })
  }
  for (const field of Object.keys(input)) {
    check(required.includes(field) || optional.includes(field),
      'FIELD', '无法识别字段', { field })
  }
  return input
}

export function integer(name, value, low, high) {
  check(Number.isSafeInteger(value) && value >= low && value <= high,
    'RANGE', '需要范围内的整数', { name, value, low, high })
  return value
}

export function id(value) {
  check(typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(value),
    'ID', '编号以字母开头，最多48个字符', { value })
  return value
}

export function unique(list, key, code) {
  const seen = new Set()
  for (const item of list) {
    const token = key(item)
    check(!seen.has(token), code, '不允许重复登记', { token })
    seen.add(token)
  }
}

export function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value !== null && typeof value === 'object') {
    const fields = Object.keys(value).sort()
    return '{' + fields.map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}'
  }
  check(value !== undefined && (typeof value !== 'number' || Number.isFinite(value)),
    'JSON', '不能记录非有限值或空字段')
  return JSON.stringify(value)
}

export function sha(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

export function digest(value) {
  return sha(canonical(value))
}

export function parse(text, origin) {
  try {
    return JSON.parse(text)
  } catch {
    throw new LabError('JSON', '记录格式错误', { origin })
  }
}

export function rounded(value) {
  return Math.round(value * 1e6) / 1e6
}

export function median(values) {
  check(values.length, 'EMPTY', '数据不足，无法计算中位数')
  const ordered = [...values].sort((a, b) => a - b)
  const index = Math.floor(ordered.length / 2)
  if (ordered.length % 2) return ordered[index]
  return (ordered[index - 1] + ordered[index]) / 2
}
