// T3:sequence 对 ev/watch 的拦截 + ev 本体不被误伤
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ACT = 'D:\\GitHub\\dsh-desktop-suite\\lib\\ps\\act.ps1'
const TITLE = 'ev-test-host'
const PS = ['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ACT, '-Worker']
const send = (obj) => child.stdin.write(JSON.stringify(obj) + '\n')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const lastLine = (kw) => { const l = out.split('\n').filter((x) => x.includes(kw)).pop(); return l ? JSON.parse(l) : null }

const host = `
Add-Type -AssemblyName System.Windows.Forms
$f = New-Object System.Windows.Forms.Form
$f.Text = '${TITLE}'
$f.Size = New-Object System.Drawing.Size(420, 160)
$t = New-Object System.Windows.Forms.TextBox
$t.Name = 'evTextBox'
$t.Text = 'initial-value-0'
$f.Controls.Add($t)
[Void]$f.ShowDialog()
`
const hostFile = join(process.env.TEMP, 'ev-host-guard.ps1')
writeFileSync(hostFile, host, 'utf8')
const hostProc = spawn('powershell', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', hostFile], { stdio: 'ignore' })
await wait(3500)

const child = spawn(PS[0], PS.slice(1), { stdio: ['pipe', 'pipe', 'pipe'] })
let out = '', err = ''
child.stdout.on('data', (d) => { out += d.toString() })
child.stderr.on('data', (d) => { err += d.toString() })

// tree 拿 ref
send({ action: 'tree', window: TITLE, depth: 5, max: 30 })
await wait(4000)
const tree = lastLine('"action":"tree"')
const box = tree && tree.nodes.find((n) => (n.name || '') !== '')
if (!box) { console.log('NO TARGET NODE'); hostProc.kill(); child.kill(); process.exit(1) }
console.log('target ref:', box.ref)

// T3a: sequence 内的 ev → 期待拒绝且不阻塞
const t0 = Date.now()
send({ action: 'sequence', steps: [{ action: 'ev', window: TITLE, ref: box.ref, timeoutMs: 15000 }] })
await wait(6000)
const seqEv = lastLine('"action":"sequence"')
console.log(`T3a sequence-ev: ${JSON.stringify(seqEv && seqEv.steps[0])} 耗时=${Date.now() - t0}ms (期待立即报错不阻塞)`)

// T3b: sequence 内的 watch → 同样拒绝
send({ action: 'sequence', steps: [{ action: 'watch', window: TITLE, ref: box.ref, timeoutSeconds: 15 }] })
await wait(6000)
const seqWatch = lastLine('"action":"sequence"')
console.log(`T3b sequence-watch: ${JSON.stringify(seqWatch && seqWatch.steps[0])} (期待报错)`)

// T3c: 单发 ev → 不被误伤,15s 超时路径正常(timedOut)
send({ action: 'ev', window: TITLE, ref: box.ref, props: ['Value'], timeoutMs: 15000 })
await wait(22000)
const evSolo = lastLine('"action":"ev"')
console.log(`T3c 单发 ev: ${JSON.stringify(evSolo)} (期待 timedOut:true——没人改值)`)

hostProc.kill(); child.kill()
console.log('DONE')
