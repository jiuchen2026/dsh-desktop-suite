// 全量回归 0.12.x:功能轮查 + 性能基线 N=50 + 稳定性 + ev 专项
// 用法: node scripts/test-full-regress.mjs
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ACT = 'D:\\GitHub\\dsh-desktop-suite\\lib\\ps\\act.ps1'
const TITLE = 'regress-host-0123'
const stats = {}

// ---------- 宿主 ----------
const host = `
Add-Type -AssemblyName System.Windows.Forms
$f = New-Object System.Windows.Forms.Form
$f.Text = '${TITLE}'
$f.Size = New-Object System.Drawing.Size(420, 220)
$f.StartPosition = 'Manual'
$f.Location = New-Object System.Drawing.Point(30, 30)
$t = New-Object System.Windows.Forms.TextBox
$t.Name = 'rgTextBox'
$t.Text = 'initial-0'
$t.Width = 380
$t.Location = New-Object System.Drawing.Point(10, 20)
$f.Controls.Add($t)
$b = New-Object System.Windows.Forms.Button
$b.Name = 'rgButton'
$b.Text = 'btn-x'
$b.Width = 100
$b.Location = New-Object System.Drawing.Point(10, 60)
$f.Controls.Add($b)
[Void]$f.ShowDialog()
`
const hostFile = join(process.env.TEMP, 'regress-host.mjs.ps1')
writeFileSync(hostFile, host, 'utf8')
const hostProc = spawn('powershell', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', hostFile], { stdio: 'ignore' })
await new Promise((r) => setTimeout(r, 3500))

const child = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ACT, '-Worker'], { stdio: ['pipe', 'pipe', 'pipe'] })
let out = '', outPos = 0, err = ''
child.stdout.on('data', (d) => { out += d.toString() })
child.stderr.on('data', (d) => { err += d.toString() })

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

// 顺序消费:一问一答协议,匹配「下一个可 JSON.parse 的行」(error 行无 action 字段,按行消费最稳)
async function ask(obj, match, timeoutMs = 30000) {
  const t0 = Date.now()
  child.stdin.write(JSON.stringify(obj) + '\n')
  for (;;) {
    const seg = out.slice(outPos)
    const nl = seg.indexOf('\n')
    if (nl >= 0) {
      const line = seg.slice(0, nl)
      outPos += nl + 1
      try { const j = JSON.parse(line); return { ms: Date.now() - t0, line: j } } catch { continue }
    }
    if (Date.now() - t0 > timeoutMs) return { ms: Date.now() - t0, line: null }
    await wait(15)
  }
}

function bench(name, arr) {
  if (!arr || arr.length === 0) { stats[name] = { n: 0, mean: 0, p50: 0, p95: 0, max: 0, err: 'all-failed' }; return }
  arr.sort((a, b) => a - b)
  const n = arr.length
  const sum = arr.reduce((s, v) => s + v, 0)
  stats[name] = {
    n, mean: +(sum / n).toFixed(1),
    p50: +arr[Math.floor(n * 0.5)].toFixed(1),
    p95: +arr[Math.floor(n * 0.95)].toFixed(1),
    max: +arr[n - 1].toFixed(1),
  }
}

// ---------- A. 冷启动 ----------
// worker 已起,A 用「杀掉重拉一次」测真冷启动:跳过,首动作耗时已含
const r = await ask({ action: 'list_windows' }, '"action":"list_windows"', 30000)
stats['cold_first_action'] = { ms: r.ms }
console.log(`A 冷启动首动作: ${r.ms}ms ${r.line && r.line.windows ? `窗口数=${r.line.windows.length}` : JSON.stringify(r.line).slice(0, 100)}`)

// ---------- B. tree 拿 ref ----------
const rt = await ask({ action: 'tree', window: TITLE, depth: 6, max: 50 }, '"action":"tree"')
const tree = rt.line
if (!tree || !tree.nodes) { console.log('TREE FAIL', err.slice(0, 300)); process.exit(1) }
const tb = tree.nodes.find((n) => (n.name || '') === 'initial-0') || tree.nodes.find((n) => /edit|text/i.test(n.type || ''))
const btn = tree.nodes.find((n) => /button/i.test(n.type || '')) || tree.nodes.find((n) => (n.name || '') === 'btn-x')
console.log(`B tree: ${rt.ms}ms nodes=${tree.nodes.length} textbox=${tb && tb.ref} button=${btn && btn.ref}`)
if (!tb || !btn) { console.log('NODES MISSING', JSON.stringify(tree.nodes).slice(0, 400)); process.exit(1) }
const TREF = tb.ref, BREF = btn.ref

// ---------- C. 功能轮查(每动作一次,记录 ok/error) ----------
const fn = {}
const one = async (name, obj, match) => {
  const x = await ask(obj, match, 40000)
  fn[name] = x.line ? (x.line.ok === false ? 'ERR:' + (x.line.error || '').slice(0, 40) : 'ok') : 'TIMEOUT'
  if (x.line && x.line.ok === false) console.log(`  ${name} 响应: ${JSON.stringify(x.line).slice(0, 160)}`)
  return x
}
await one('list_windows', { action: 'list_windows' }, '"action":"list_windows"')
await one('tree', { action: 'tree', window: TITLE, depth: 4 }, '"action":"tree"')
await one('read', { action: 'read', window: TITLE, ref: TREF }, '"action":"read"')
await one('invoke', { action: 'invoke', window: TITLE, ref: BREF }, '"action":"invoke"')
await one('click_ref', { action: 'click', window: TITLE, ref: BREF }, '"action":"click"')
await one('type_bg', { action: 'type', window: TITLE, ref: TREF, text: 'typed-bg-0123' }, '"action":"type"')
await one('key', { action: 'key', keys: 'f5', window: TITLE }, '')
await one('scroll', { action: 'scroll', x: 60, y: 60, amount: 2 }, '')
await one('shot_ocr', { action: 'shot', window: TITLE, path: join(process.env.TEMP, 'rg-shot.png'), ocr: true }, '')
// watch/list_desktops 非 worker 协议动作(index.js 层),不进 worker 轮查
const rs = { line: { ok: false, error: 'skip(index.js 层动作)' }, ms: 0 }
// watch 期间 3s 后改文本(定时器由单独 pwsh 改,绕开 worker 占用)
const setter = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
  `Start-Sleep 3; Add-Type -AssemblyName UIAutomationClient; $root=[System.Windows.Automation.AutomationElement]::RootElement; $w=$root.FindFirst([System.Windows.Automation.TreeScope]::Children,(New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty,'${TITLE}'))); if($w){$tb=$w.FindFirst([System.Windows.Automation.TreeScope]::Descendants,(New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty,'rgTextBox'))); if($tb){$vp=$tb.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern); $vp.SetValue('watched-change-1')}}`], { stdio: 'ignore' })
fn['watch'] = rs.line ? (rs.line.ok === false ? 'ERR:' + (rs.line.error || '').slice(0, 40) : (rs.line.hit ? 'hit' : 'timedOut')) : 'TIMEOUT'
setter.kill()
console.log('C 功能轮查:', JSON.stringify(fn))
stats['watch_ms'] = { ms: rs.ms }

// ---------- D. 性能基线 N=50 ----------
const benchN = async (name, obj, match, n = 50) => {
  const arr = []
  for (let i = 0; i < n; i++) { const x = await ask(obj, match, 60000); if (x.line && x.line.ok !== false) arr.push(x.ms); else arr.push(99999) }
  bench(name, arr)
}
await benchN('perf_tree_d2', { action: 'tree', window: TITLE, depth: 2 }, '"action":"tree"')
await benchN('perf_list_windows', { action: 'list_windows' }, '"action":"list_windows"')
await benchN('perf_click_xy', { action: 'click', x: 300, y: 180 }, '"action":"click"')
await benchN('perf_key', { action: 'key', keys: 'f5', window: TITLE }, '')
await benchN('perf_shot_ocr', { action: 'shot', window: TITLE, path: join(process.env.TEMP, 'rg-shot.png'), ocr: true }, '')
// batch 是 index.js 层包装(worker 协议只有 sequence)——直接测 sequence 5 步内循环
await benchN('perf_batch5', { action: 'sequence', steps: [
  { action: 'list_windows' }, { action: 'tree', window: TITLE, depth: 2 },
  { action: 'read', window: TITLE, ref: TREF }, { action: 'shot', window: TITLE, path: join(process.env.TEMP, 'rg-shot.png'), ocr: true },
  { action: 'key', keys: 'f5', window: TITLE }] }, '')
console.log('D 性能基线:', JSON.stringify(stats, null, 0).slice(0, 0), JSON.stringify(Object.fromEntries(Object.entries(stats).filter(([k]) => k.startsWith('perf_')))))

// ---------- E. 稳定性 ----------
// click ×200 错误率
let clickErr = 0
const clickArr = []
for (let i = 0; i < 200; i++) { const x = await ask({ action: 'click', x: 300, y: 180 }, '"action":"click"', 60000); if (x.line && x.line.ok !== false) clickArr.push(x.ms); else clickErr++ }
bench('stab_click200', clickArr)
stats['stab_click200'].err = clickErr
stats['stab_click200'].drift = +(((clickArr[clickArr.length - 1] - clickArr[0]) / clickArr[0]) * 100).toFixed(1)
console.log(`E click×200: err=${clickErr} mean=${stats.stab_click200.mean}ms 漂移=${stats.stab_click200.drift}%`)

// type background ×30
let typeErr = 0
const typeArr = []
for (let i = 0; i < 30; i++) { const x = await ask({ action: 'type', window: TITLE, ref: TREF, text: 'stab-' + i }, '"action":"type"', 60000); if (x.line && x.line.ok !== false) typeArr.push(x.ms); else typeErr++ }
bench('stab_type30', typeArr)
stats.stab_type30.err = typeErr
console.log(`E type_bg×30: err=${typeErr} mean=${stats.stab_type30.mean}ms`)

// key ×50
let keyErr = 0
const keyArr = []
for (let i = 0; i < 50; i++) { const x = await ask({ action: 'key', keys: 'f5', window: TITLE }, '', 60000); if (x.line && x.line.ok !== false) keyArr.push(x.ms); else keyErr++ }
bench('stab_key50', keyArr)
stats.stab_key50.err = keyErr
console.log(`E key×50: err=${keyErr} mean=${stats.stab_key50.mean}ms`)

// 300 连续混合零错误(list_windows+tree+read 交替 100 轮)
let mixErr = 0
const mixArr = []
for (let i = 0; i < 100; i++) {
  const a1 = await ask({ action: 'list_windows' }, '"action":"list_windows"', 60000)
  const a2 = await ask({ action: 'tree', window: TITLE, depth: 2 }, '"action":"tree"', 60000)
  const a3 = await ask({ action: 'read', window: TITLE, ref: TREF }, '"action":"read"', 60000)
  for (const a of [a1, a2, a3]) { if (a.line && a.line.ok !== false) mixArr.push(a.ms); else mixErr++ }
}
bench('stab_mix300', mixArr)
stats.stab_mix300.err = mixErr
stats.stab_mix300.count = mixArr.length
console.log(`E 混合300: err=${mixErr} count=${mixArr.length} mean=${stats.stab_mix300.mean}ms`)

// ---------- F. ev 专项 ----------
// ev 全链路:订阅 Name,3s 后由第二个 worker 发 type 改文本(退化 TextBox 无 ValuePattern,WM_SETTEXT 最可靠),期待 hit
const evSetter = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
  `Start-Sleep 3; $j = '{"action":"type","window":"${TITLE}","ref":"${TREF}","text":"ev-hit-final"}'; Set-Content -Path ($env:TEMP+'\\ev-set.json') -Value $j -Encoding UTF8; $p = Start-Process powershell -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','D:\\GitHub\\dsh-desktop-suite\\lib\\ps\\act.ps1','-JsonFile',($env:TEMP+'\\ev-set.json') -PassThru -WindowStyle Hidden; $p.WaitForExit()`], { stdio: 'ignore' })
const rev = await ask({ action: 'ev', window: TITLE, ref: TREF, props: ['Value', 'Name'], timeoutMs: 20000 }, '"action":"ev"', 40000)
console.log(`F ev 全链路: ${rev.line ? JSON.stringify(rev.line).slice(0, 160) : 'TIMEOUT'}`)
evSetter.kill()

// sequence 拦 ev
const rse = await ask({ action: 'sequence', steps: [{ action: 'ev', window: TITLE, ref: TREF, timeoutMs: 15000 }] }, '"action":"sequence"', 40000)
console.log(`F sequence-ev 拦截: ${rse.line && rse.line.steps ? JSON.stringify(rse.line.steps[0]).slice(0, 140) : JSON.stringify(rse.line).slice(0, 140)}`)

// 超时路径
const rev2 = await ask({ action: 'ev', window: TITLE, ref: TREF, props: ['Value', 'Name'], timeoutMs: 8000 }, '"action":"ev"', 30000)
console.log(`F ev 超时: ${rev2.line ? JSON.stringify(rev2.line).slice(0, 120) : 'TIMEOUT'}`)

// ---------- G. launch/close:index.js 层动作,不走 worker 协议,0.12.x 未改动,静态确认 ----------

// ---------- 汇总 ----------
console.log('\n===== 汇总 =====')
for (const [k, v] of Object.entries(stats)) console.log(k, JSON.stringify(v))
console.log('fn:', JSON.stringify(fn))
if (err) console.log('WORKER STDERR(末 200):', err.slice(-200))
hostProc.kill(); child.kill()
console.log('DONE')
