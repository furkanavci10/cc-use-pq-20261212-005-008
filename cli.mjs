import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, parse } from './common.mjs'
import { withBench } from './rig/program.mjs'
import { example } from './rig/strip.mjs'
import { standard } from './peel/method.mjs'
import { examine, reconcile } from './lab/examination.mjs'
import { changes } from './lab/changes.mjs'
import { Desk } from './lab/desk.mjs'
import { sheet, checkSheet } from './lab/sheet.mjs'

function input(file) {
  const bytes = readFileSync(file === '-' ? 0 : file)
  check(bytes.length <= 8 * 1024 * 1024, 'SIZE', '输入过大')
  return parse(bytes.toString(), file)
}

function acceptance() {
  const path = mkdtempSync(join(tmpdir(), 'peel-session-'))
  try {
    const desk = new Desk(path)
    const opened = desk.open('start', standard())
    const first = desk.measure('initial', 1, example('gap'))
    check(first.event.summary.grade === 'repeat', 'DEMO', '失采试条未要求复测')
    const request = desk.request('ticket', 2, 'R1', '中段失采，另取同位试条', 'Wu')
    const next = desk.measure('again', 3, example('steady', 'R2'), 'R1')
    const comparison = desk.compare('R1', 'R2')
    check(comparison.sameOutput && !comparison.samePath && comparison.gradeChanged,
      'DEMO', '未分辨相同示值的不同运行')
    const final = desk.measure('second', 4, example('weak', 'R3', 'B'))
    const signed = desk.sign('issue', 5, 'Min')
    check(signed.event.decision === 'reject', 'DEMO', '弱段未反映到批次结论')
    const page = sheet(desk.archive)
    const verified = checkSheet(desk.archive, page)
    return {
      machine: opened.event.machine,
      initial: first.event.summary,
      request: request.event,
      retest: next.event.summary,
      change: comparison.differences,
      otherPosition: final.event.summary,
      certificate: signed.event,
      verified,
      audit: desk.verify(true)
    }
  } finally {
    rmSync(path, { force: true, recursive: true })
  }
}

function usage() {
  return {
    experiment: ['build', 'acceptance', 'example KIND', 'plan', 'pair KIND KIND'],
    archive: [
      'apply DIR FILE', 'status DIR [REV]', 'trials DIR SLOT', 'read DIR RUN',
      'at DIR RUN X', 'evidence DIR RUN INDEX', 'compare DIR RUN RUN',
      'changes DIR FROM TO', 'verify DIR', 'rerun DIR', 'sheet DIR [REV]', 'check DIR FILE'
    ]
  }
}

function pair(a, b) {
  const plan = standard()
  const first = example(a, 'sampleA')
  const second = example(b, 'sampleB')
  return withBench(bench => {
    const run = strip => examine(plan, bench.identity, strip, bench.run(strip))
    const left = run(first)
    const right = run(second)
    return {
      machine: bench.identity,
      first: left.evidence.identity,
      second: right.evidence.identity,
      leftPaths: left.evidence.counts,
      rightPaths: right.evidence.counts,
      leftDecision: left.decision,
      rightDecision: right.decision,
      contrast: reconcile(left, right)
    }
  })
}

function main(args) {
  const [action, dir, a, b] = args
  if (!action || action === 'help') return usage()
  if (action === 'build') return withBench(bench => bench.identity)
  if (action === 'acceptance') return acceptance()
  if (action === 'example') return example(dir)
  if (action === 'plan') return standard()
  if (action === 'pair') return pair(dir, a)
  check(dir, 'USAGE', '请指定案卷目录')
  const desk = new Desk(dir)
  const revision = () => a === undefined ? undefined : Number(a)
  switch (action) {
    case 'apply': return desk.execute(input(a))
    case 'status': return desk.status(revision())
    case 'trials': return desk.trials(a)
    case 'read': return desk.read(a)
    case 'at': return desk.at(a, Number(b))
    case 'evidence': return desk.evidence(a, Number(b))
    case 'compare': return desk.compare(a, b)
    case 'changes': return changes(desk.archive, Number(a), Number(b))
    case 'verify': return desk.verify()
    case 'rerun': return desk.verify(true)
    case 'sheet': return sheet(desk.archive, revision())
    case 'check': return checkSheet(desk.archive, input(a))
    default: check(false, 'USAGE', '用 help 查看实验操作')
  }
}

try {
  console.log(JSON.stringify(main(process.argv.slice(2)), null, 2))
} catch (error) {
  console.error(JSON.stringify({
    code: error.code || 'SYSTEM',
    message: error.message,
    details: error.details
  }))
  process.exitCode = 1
}
