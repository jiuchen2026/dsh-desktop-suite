// ev 测试 v3:目标 = WinForms TextBox(原生 ValuePattern,结构可预测)
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ACT = 'D:\\GitHub\\dsh-desktop-suite\\lib\\ps\\act.ps1'
const TITLE = 'ev-test-host'
const PS = ['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ACT, '-Worker']
const send = (obj) => child.stdin.write(JSON.stringify(obj) + '\n')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

// 宿主:WinForms 窗口 + TextBox,窗口不抢前台(ShowWithoutActivation)
const host = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$f = New-Object System.Windows.Forms.Form
$f.Text = '${TITLE}'
$f.Size = New-Object System.Drawing.Size(420, 160)
$f.StartPosition = 'Manual'
$f.Location = New-Object System.Drawing.Point(10, 10)
$t = New-Object System.Windows.Forms.TextBox
$t.Name = 'evTextBox'
$t.Text = 'initial-value-0'
$t.Width = 380
$t.Location = New-Object System.Drawing.Point(10, 20)
$f.Controls.Add($t)
$f.Add_Shown({ $t.Focus() | Out-Null })
[Void]$f.ShowDialog()
`
const hostFile = join(process.env.TEMP, 'ev-host.ps1')
writeFileSync(hostFile, host, 'utf8')
const hostProc = spawn('powershell', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', hostFile], { stdio: 'ignore' })
await wait(3500)

const child = spawn(PS[0], PS.slice(1), { stdio: ['pipe', 'pipe', 'pipe'] })
let out = '', err = ''
child.stdout.on('data', (d) => { out += d.toString() })
child.stderr.on('data', (d) => { err += d.toString() })

// 1. tree 拿 TextBox 的 ref
send({ action: 'tree', window: TITLE, depth: 5, max: 30 })
await wait(4000)
const treeLine = out.split('\n').find((l) => l.includes('"action":"tree"'))
if (!treeLine) { console.log('NO TREE RESP'); console.log('ERR:', err.slice(0, 400)); hostProc.kill(); process.exit(1) }
const tree = JSON.parse(treeLine)
console.log('nodes:', tree.nodes.map((n) => `${n.ref}:${n.type}:"${(n.name || '').slice(0, 25)}"`).join(' | '))
const box = tree.nodes.find((n) => /edit|document|text/i.test(n.type || '')) || tree.nodes.find((n) => (n.name || '') !== '')
if (!box) { console.log('NO TEXTBOX NODE'); hostProc.kill(); process.exit(1) }
console.log('target:', JSON.stringify(box))

// 2. ev 订阅 Value,3 秒后 setter 改值
send({ action: 'ev', window: TITLE, ref: box.ref, props: ['Value'], timeoutMs: 20000 })
await wait(3000)
const setScript = `
param([string]$title, [string]$newVal)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
$root = [System.Windows.Automation.AutomationElement]::RootElement
$wins = $root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
$win = $null
foreach ($w in $wins) { if ($w.Current.Name -eq $title) { $win = $w; break } }
if (-not $win) { Write-Host 'NO WINDOW'; exit 1 }
$edCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::IsValuePatternAvailableProperty, $true)
$ed = $win.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $edCond)
if (-not $ed) { Write-Host 'NO VALUE ELEMENT'; exit 1 }
$vp = $ed.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
$vp.SetValue($newVal)
Write-Host ('SET OK: ' + $vp.Current.Value)
`
const argFile = join(process.env.TEMP, 'ev-set2.ps1')
writeFileSync(argFile, setScript, 'utf8')
const setter = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', argFile, TITLE, 'ev-test-changed-' + Date.now()], { stdio: 'pipe' })
let setOut = ''
setter.stdout.on('data', (d) => { setOut += d.toString() })
setter.stderr.on('data', (d) => { setOut += d.toString() })
await new Promise((r) => { setter.on('exit', r); setTimeout(r, 8000) })
console.log('setter:', setOut.trim().slice(0, 200))

// 3. 等 ev 响应
const t0 = Date.now()
let resp = null
while (Date.now() - t0 < 30000) {
  await wait(500)
  const lines = out.split('\n').filter((l) => l.includes('"action":"ev"'))
  if (lines.length) { resp = JSON.parse(lines[lines.length - 1]); break }
}
console.log('EV RESP:', JSON.stringify(resp))
console.log('worker err:', err.slice(0, 300))
child.kill()
hostProc.kill()
process.exit(resp && resp.hit && resp.prop === 'Value' ? 0 : 2)
