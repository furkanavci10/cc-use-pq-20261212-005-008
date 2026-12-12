import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync,
  rmSync, statSync, writeFileSync
} from 'node:fs'
import { check, sha, LabError } from '../common.mjs'
import { feed } from './strip.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
// A read-only system installation is also supported on lab workstations
// whose data volume does not allow execution.
const packageName = 'qemu-portable-linux-x64-musl'
const installed = join(root, 'node_modules', packageName)
const systemCopy = join('/opt/ccusr/task-node/node_modules', packageName)
function emulatorRoot() {
  if (!existsSync(systemCopy)) return installed
  const binary = 'bin/qemu-system-x86_64'
  check(sha(readFileSync(join(systemCopy, binary))) === sha(readFileSync(join(installed, binary))),
    'VERSION', '系统模拟器与本地锁定副本不同')
  return systemCopy
}
const runtime = join(root, 'node_modules/musl-sysroot-x86_64-linux-musl/usr/lib/libc.so')
const flags = [
  '-m32', '-O1', '-ffreestanding', '-fno-pie', '-nostdlib', '-static',
  '-no-pie', '-fno-optimize-sibling-calls', '-Wl,--build-id=none',
  '-Wl,-T,fixtures/bench.ld', '-Wall', '-Werror'
]
const limits = { timeout: 12000, maxBuffer: 1024 * 1024, cwd: root }
const entries = [
  'settle', 'contact', 'stale', 'floor_zero', 'overrange',
  'release_grip', 'record', 'finish', 'measure'
]

function command(file, args) {
  try {
    return execFileSync(file, args, { ...limits, encoding: 'utf8', stdio: 'pipe' })
  } catch (err) {
    throw new LabError('TOOL', '样机工具不可用', {
      file, status: err.status, reason: err.stderr?.slice(0, 800) || err.code
    })
  }
}

function symbols(elf) {
  const map = {}
  const used = new Set()
  for (const line of command('nm', ['-n', elf]).split('\n')) {
    const match = /^([0-9a-f]+) T (\w+)$/.exec(line)
    if (!match || !entries.includes(match[2])) continue
    const address = Number.parseInt(match[1], 16)
    check(address >= 0x100000 && address < 0x120000 && !used.has(address),
      'SYMBOL', '样机入口位置不唯一或超出采集范围')
    used.add(address)
    map[match[2]] = address
  }
  check(used.size === entries.length, 'SYMBOL', '样机缺少必要标记')
  return map
}

function build(dir) {
  const elf = join(dir, 'peel.elf')
  const loader = join(dir, 'ld-musl')
  copyFileSync(runtime, loader)
  chmodSync(loader, 0o700)
  const emulator = emulatorRoot()
  const prefix = [
    '--library-path', join(emulator, 'lib'),
    join(emulator, 'bin/qemu-system-x86_64')
  ]
  const version = command(loader, [...prefix, '--version']).split('\n')[0]
  check(version.startsWith('QEMU emulator version 11.0.2'), 'VERSION', '模拟器版本不符')
  const gcc = command('gcc', ['-dumpfullversion']).trim()
  check(gcc === '12.2.0', 'VERSION', '使用 GCC 12.2.0 生成台架程序', { gcc })
  command('gcc', [...flags, '-o', elf, 'fixtures/peel.c'])
  const binary = readFileSync(elf)
  check(binary.readUInt32LE(0) === 0x464c457f &&
    binary[4] === 1 && binary.readUInt16LE(18) === 3,
    'ELF', '台架程序不是 i386 ELF')
  const identity = {
    version,
    gcc,
    elf: sha(binary),
    source: sha(readFileSync(join(root, 'fixtures/peel.c'))),
    addresses: symbols(elf)
  }
  return { identity, elf, prefix, loader, emulator }
}

function limitedRead(path, maximum) {
  const size = statSync(path).size
  check(size > 0 && size <= maximum, 'CAPTURE', '现场记录长度异常', { size })
  return readFileSync(path)
}

function launch(dir, machine, strip) {
  const trace = join(dir, 'events')
  const readings = join(dir, 'port')
  const input = join(dir, 'feed')
  const bytes = feed(strip)
  writeFileSync(input, bytes)
  const args = [
    ...machine.prefix,
    '-L', join(machine.emulator, 'share/qemu'),
    '-nodefaults', '-machine', 'pc', '-accel', 'tcg,thread=single',
    '-icount', 'shift=0,sleep=off',
    '-display', 'none', '-nic', 'none', '-no-reboot',
    '-m', '32M', '-device', 'isa-debug-exit,iobase=0xf4,iosize=0x04',
    '-debugcon', 'file:' + readings,
    '-d', 'exec,nochain', '-dfilter', '0x100000..0x11ffff',
    '-D', trace, '-kernel', machine.elf, '-initrd', input
  ]
  const run = spawnSync(machine.loader, args, { ...limits, killSignal: 'SIGKILL' })
  // isa-debug-exit returns (guest code << 1) | 1. A host error can also
  // return 1, so both trace and terminal count must still be verified.
  check(!run.error && run.status === 1 && !run.stderr.length,
    'RUN', '样机未正常完成', {
      error: run.error?.code ?? null,
      status: run.status,
      stderr: run.stderr?.toString().slice(0, 500) ?? ''
    })
  return {
    machine: structuredClone(machine.identity),
    input: bytes,
    port: limitedRead(readings, 65536),
    trace: limitedRead(trace, 18 * 1024 * 1024)
  }
}

export function withBench(callback) {
  check(process.version === 'v22.23.4', 'VERSION', '需要 Node.js 22.23.4')
  const dir = mkdtempSync(join(tmpdir(), 'peel-bench-'))
  try {
    const machine = build(dir)
    return callback({
      identity: structuredClone(machine.identity),
      run(strip) {
        const scratch = mkdtempSync(join(dir, 'run-'))
        try {
          return launch(scratch, machine, strip)
        } finally {
          rmSync(scratch, { recursive: true, force: true })
        }
      }
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
