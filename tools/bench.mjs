// bench.mjs — dsh-desktop-suite 控制链路性能基准(直连 act.ps1 -Worker,不含 node 工具层)
// 用法: node tools/bench.mjs [轮数=30]
// 测项: list_windows / tree / click(坐标,背景) / type / shot / key,全部对临时记事本窗口(无副作用)
import { spawn } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ACT_PS = join(__dirname, '..', 'lib', 'ps', 'act.ps1')
const N = Number(process.argv[2] || 30)

const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ACT_PS, '-Worker'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
child.stdout.setEncoding('utf8')
let outBuf = ''
let errText = ''
const waiters = []
child.stdout.on('data', (d) => {
  outBuf += d
  let i
  while ((i = outBuf.indexOf('\n')) >= 0) {
    const line = outBuf.slice(0, i).trim()
    outBuf = outBuf.slice(i + 1)
    if (line && waiters.length) waiters.shift()(JSON.parse(line))
  }
})
child.stderr.setEncoding('utf8')
child.stderr.on('data', (d) => { errText = (errText || '') + d })
function call(req) {
  return new Promise((resolve) => {
    waiters.push(resolve)
    child.stdin.write(JSON.stringify(req) + '\n')
  })
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function stats(samples) {
  if (!samples.length) return { n: 0, mean: '-', p50: '-', p95: '-', max: '-' }
  const s = [...samples].sort((a, b) => a - b)
  const mean = s.reduce((a, b) => a + b, 0) / s.length
  return { n: s.length, mean: mean.toFixed(1), p50: s[Math.floor(s.length * 0.5)].toFixed(1), p95: s[Math.floor(s.length * 0.95)].toFixed(1), max: s[s.length - 1].toFixed(1) }
}
async function bench(label, fn, n = N) {
  await fn() // 预热一次(不计)
  const t = []
  for (let i = 0; i < n; i++) {
    const t0 = process.hrtime.bigint()
    const r = await fn()
    const ms = Number(process.hrtime.bigint() - t0) / 1e6
    if (r && r.ok === false) { console.log(`  !! ${label} 第 ${i + 1} 次报错: ${r.error}`); break }
    t.push(ms)
  }
  const s = stats(t)
  console.log(`${label.padEnd(28)} n=${s.n}  mean=${s.mean}ms  p50=${s.p50}ms  p95=${s.p95}ms  max=${s.max}ms`)
  return t
}

console.log(`=== dsh-desktop-suite 控制链路基准 (N=${N}) ===`)
console.log('--- 冷启动(首次动作) ---')
let t0 = process.hrtime.bigint()
const lw = await call({ action: 'list_windows' })
console.log(`首次 list_windows: ${(Number(process.hrtime.bigint() - t0) / 1e6).toFixed(0)}ms (ok=${lw.ok}, ${lw.windows.length} 窗口)`)

const notepad = spawn('notepad.exe', [], { detached: true, stdio: 'ignore' })
notepad.unref()
await sleep(1200)

const lw2 = await call({ action: 'list_windows' })
const np = (lw2.windows || []).find((w) => /记事本|Notepad/i.test(w.title))
if (!np) { console.log('!! 没找到记事本窗口,退出'); process.exit(1) }
console.log(`目标窗口: ${np.title} rect=${np.rect}`)

console.log('--- 各操作热态基准 ---')
await bench('tree(记事本, depth=2)', () => call({ action: 'tree', window: np.title, depth: 2 }))
await bench('list_windows', () => call({ action: 'list_windows' }))

// 记事本空白区坐标(窗口中央偏下,避开菜单与文本区边缘)——背景 PostMessage 点击无副作用
const m = np.rect.match(/^(-?\d+),(-?\d+),(\d+)x(\d+)$/)
let cx = null, cy = null
if (m) { cx = Math.round(Number(m[1]) + Number(m[3]) / 2); cy = Math.round(Number(m[2]) + Number(m[4]) / 2) + 60 }
if (cx != null) await bench('click(坐标,背景 PostMessage)', () => call({ action: 'click', window: np.title, x: cx, y: cy, mode: 'background' }))

const tr4 = await call({ action: 'tree', window: np.title, depth: 4 })
const editNode = (tr4.nodes || []).find((n) => /edit/i.test(n.type || '') || /编辑/.test(n.name || ''))
const editRef = editNode ? editNode.ref : null
console.log(`type 目标 ref: ${editRef || '(未找到,跳过)'}`)
if (editRef) await bench('type(值写入编辑区,背景)', () => call({ action: 'type', window: np.title, ref: editRef, text: 'hello 123', mode: 'background' }))
await bench('key(END 键,背景)', () => call({ action: 'key', window: np.title, keys: 'END', mode: 'background' }))
await bench('shot(记事本窗口)', () => call({ action: 'shot', window: np.title, path: join(tmpdir(), 'bench-shot.png') }))
// batch 序列:5 个动作一次往返(worker 内循环执行)
const batchSteps = [
  { action: 'click', window: np.title, x: cx, y: cy, mode: 'background' },
  { action: 'type', window: np.title, text: 'bench', mode: 'background' },
  { action: 'key', window: np.title, keys: 'END', mode: 'background' },
  { action: 'click', window: np.title, x: cx, y: cy, mode: 'background' },
  { action: 'shot', window: np.title, path: join(tmpdir(), 'bench-batch.png') },
]
await bench('batch(5 动作,一次往返)', () => call({ action: 'sequence', steps: batchSteps }), 20)

const closeR = await call({ action: 'close', pid: notepad.pid })
console.log(`close 记事本: ok=${closeR.ok}`)
child.stdin.end()
console.log('=== 完成 ===')
process.exit(0)
