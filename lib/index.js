/**
 * dsh-desktop-suite —— 自研桌面控制套件(host 半侧)
 *
 * 一个工具 desktop_suite 管齐这些事:
 *   list_windows   枚举可见顶层窗口(标题 / hwnd / 位置 / pid / 进程 / 是否前台)
 *   tree           读窗口的 UIA 控件树(编号 ref + 可用控件模式 patterns)
 *   read           读窗口或控件的文字(UIA TextPattern/ValuePattern,或全窗聚合)
 *   invoke         按控件 ref 或可见名触发默认动作(Invoke/Toggle/Select/Expand,不动鼠标)
 *   click          点控件(ref)或屏幕坐标(x,y)
 *   type           往控件填字(后台=ValuePattern/WM_SETTEXT;takeover=剪贴板粘贴)
 *   key            按键(background=PostMessage WM_KEYDOWN/UP;takeover=SendKeys)
 *   scroll         指定点滚轮(背景=PostMessage WM_MOUSEWHEEL;takeover=真实滚轮)
 *   shot           截图存 PNG(全屏或指定窗口)
 *   launch         启动程序:普通跑在当前桌面;带 desktop 的在隐藏桌面后台起
 *   close          按 pid 结束进程
 *   list_desktops  列出当前 window station 的桌面名
 *
 * 三种去处(动鼠标/键盘/滚轮/启动程序前必须先确认,不替用户默认):
 *   mode:"background"  当前桌面·后台:不抢前台、不移动鼠标、不碰剪贴板(UIA 控件模式 + PostMessage)
 *   mode:"takeover"    当前桌面·接管:窗口带到前台、真实鼠标/键盘(尽量还原指针),只在用户明确选了才用
 *   desktop:"名字"     隐藏桌面(非输入桌面)里后台跑,窗口根本不出现在交互桌面上,
 *                      只支持 background 动作;应用需先在该桌面 launch,已有窗口搬不过去
 * 读操作(list_windows / list_desktops / tree / read / shot)不需要先选去处。
 *
 * 实现:当前桌面与每个隐藏桌面各有一个常驻 Windows PowerShell worker(act.ps1 -Worker,
 * 逐行 JSON 收发),UIA/Win32 热路径由预编译的 C# 程序集 DesktopSuite.dll 承担(没有 DLL 时
 * 自动用同目录 DesktopSuite.cs 现场编译兜底);隐藏桌面 worker 藏在隐藏桌面里,所以只要
 * 它还活着,那个桌面就保持存活,动作毫秒级。零 npm 依赖——Windows 自带什么就用什么。
 */

import { spawn, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { writeFileSync, readFileSync, unlinkSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { politeWait } from './polite.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ACT_PS = join(__dirname, 'ps', 'act.ps1')
const HIDDEN_PS = join(__dirname, 'ps', 'hidden.ps1')
const OCR_PS = join(__dirname, 'ps', 'ocr.ps1')
const STATUSBAR_PS = join(__dirname, 'ps', 'statusbar.ps1')
let sbProc = null
let sbTimer = null
let sbBase = 'cyan'   // 常驻底色(1.0.6):前台接管执行=青,后台/隐藏桌面=白
const LAMP_FILE = join(tmpdir(), 'dsh-desktop-suite-lamp.txt')
let sbLampState = 'off'
let sbIdleTimer = null
let sbBusy = false
// 1.2.6 闲置自熄:常驻底色(青/白)停了 3 分钟没有新动作就自动熄——
// 治「任务做完模型忘了 lamp off,灯亮一晚上」;红/琥珀不自动熄(等确认/等处理要人注意),绿本来 5 秒自灭。
function armLampIdle() {
  if (sbIdleTimer) clearTimeout(sbIdleTimer)
  sbIdleTimer = setTimeout(() => {
    sbIdleTimer = null
    if (sbBusy) { armLampIdle(); return }   // watch/ev 等长跑动作还在执行,等下一轮再查
    if (sbLampState === 'cyan' || sbLampState === 'white') showStatusbar('off')
  }, 3 * 60 * 1000)
  if (sbIdleTimer.unref) sbIdleTimer.unref()
}
function showStatusbar(color) {
  // 平滑切色(1.0.4):状态条进程常驻,切色只写状态文件(脚本自己 260ms 插值过渡),不再 kill 旧灯再 spawn
  if (sbTimer) { clearTimeout(sbTimer); sbTimer = null }
  const c = String(color || 'off')
  sbLampState = c
  if (c === 'cyan' || c === 'white' || c === 'red' || c === 'amber') armLampIdle()
  else if (sbIdleTimer) { clearTimeout(sbIdleTimer); sbIdleTimer = null }  // off/green 不挂闲置计时(绿有自己 5 秒的归零)
  try { writeFileSync(LAMP_FILE, c) } catch {}
  if (c === 'off') { return }  // 熄灯:状态文件写 off,常驻灯进程自己隐藏(不杀进程,下次点亮不用冷启动)
  if (sbProc) { return }
  try {
    // detached:true(DETACHED_PROCESS)会让 powershell.exe 秒退 code=0(实测 A/B/C 全秒退,
    // 无 detached 的组合正常跑满 -Ms)——绝不能加;windowsHide 只压 console 黑窗,不影响脚本
    sbProc = spawn(SHELL, ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', STATUSBAR_PS, '-Color', c, '-Ms', '0', '-OwnerPid', String(process.pid), '-StateFile', LAMP_FILE], { windowsHide: true, stdio: 'ignore' })
    const lampChild = sbProc
    sbProc.on('error', () => { if (sbProc === lampChild) sbProc = null })
    sbProc.on('exit', () => { if (sbProc === lampChild) sbProc = null })
    sbProc.unref()
  } catch { sbProc = null }
}
function flashSuccess() {
  // 任务成功(1.0.7):绿闪 5 秒后熄灭(不回底色)——普通动作成功保持底色不变
  showStatusbar('green')
  if (!sbProc) return
  sbTimer = setTimeout(() => {
    sbTimer = null
    showStatusbar('off')
  }, 5000)
  if (sbTimer.unref) sbTimer.unref()
}
function showFail() {
  // 失败/警告(1.0.6):红常亮,不自动回退——红不处理就不变色,直到下一个动作或显式信号接管
  showStatusbar('red')
}
process.on('exit', () => { try { if (sbProc) sbProc.kill() } catch {} })
const SHELL = process.env.DSH_DESKTOP_SUITE_PSHELL || 'powershell.exe'
// 1.0.6:插件重载/重启时清理上一实例遗留的常驻灯进程(否则重载后旧灯还在屏幕上亮着),状态文件归零
try { writeFileSync(LAMP_FILE, 'off') } catch {}
try {
  spawnSync(SHELL, ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.CommandLine -like '*statusbar.ps1*' -and $_.CommandLine -like '*dsh-desktop-suite*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"], { windowsHide: true, timeout: 8000 })
} catch {}
const TIMEOUT_MS = 20000

export const name = 'dsh-desktop-suite'

// 任务级提交授权(0.11.3):以窗口(或隐藏桌面)为 key,用户同意过(submitOk:true 重试)即放行整个任务。
// type 的文字命中明确下单/支付短语、click/invoke 的目标控件名是提交类按钮 → 先拦下让模型问用户。
const submitConsent = new Map()
// 1.2.16 停止标记按进程分文件,多个 DSH 实例互不踩;stop 动作同时写三条(batch/watch/ev)
const SEQ_STOP = join(tmpdir(), `desktop-suite-seq-stop-${process.pid}`)
const WATCH_STOP = join(tmpdir(), `desktop-suite-watch-stop-${process.pid}`)
const EV_STOP = join(tmpdir(), `desktop-suite-ev-stop-${process.pid}`)
// 1.0.0 循环保护:连续失败次数(不替模型决定停不停,只防错误雪球滚成无限循环)
const failCount = new Map()   // sid → 连续失败次数;1.2.16 起按会话隔离
const VERSION = (() => { try { return JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')).version } catch { return '0.11.3' } })()
export const inject = ['webServer']


/* ───────────────────── PowerShell 子进程 ───────────────────── */

function runPs(script, args, timeoutMs = TIMEOUT_MS) {
  return new Promise((resolve) => {
    // 参数走临时 JSON 文件:stdin 管道在 PS 5.1 下编码不可靠,文件按 UTF-8 读最稳
    const argFile = join(tmpdir(), `desktop-suite-args-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`)
    try { writeFileSync(argFile, JSON.stringify(args), 'utf8') } catch (e) {
      return resolve({ ok: false, error: `写参数文件失败:${e.message}` })
    }
    const child = spawn(SHELL, [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', script, '-JsonFile', argFile,
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })

    let out = ''
    let err = ''
    let done = false
    const finish = (result) => {
      if (done) return
      done = true; clearTimeout(timer)
      try { unlinkSync(argFile) } catch {}
      resolve(result)
    }
    const timer = setTimeout(() => {
      try { child.kill() } catch {}
      finish({ ok: false, error: `PowerShell 超时(${timeoutMs}ms)` })
    }, timeoutMs)

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (d) => { out += d })
    child.stderr.on('data', (d) => { err += d })
    child.on('error', (e) => finish({ ok: false, error: `起 PowerShell 失败:${e.message}` }))
    child.on('close', () => {
      const text = (out || '').trim()
      if (!text) {
        finish({ ok: false, error: err.trim() ? `PowerShell 报错:${err.trim().split('\n')[0]}` : 'PowerShell 无输出' })
        return
      }
      try { finish(JSON.parse(text)) }
      catch { finish({ ok: false, error: `输出不是 JSON:${text.slice(0, 200)}` }) }
    })
  })
}

/* ───────────────────── OCR 与帧差(独立一次性进程) ───────────────────── */

// Windows.Media.Ocr 识别一张 PNG;不出屏幕、不碰窗口,隐藏桌面的截图也能识别。
async function runOcr(path, language = '') {
  return runPs(OCR_PS, { path, language }, 45000)
}


/* ───────────────────── 常驻 act.ps1 worker(当前桌面提速) ───────────────────── */

// 默认 0 = 常驻不回收(内存换速度,一个 worker 约 80MB);要自动回收可设正数毫秒
const WORKER_IDLE_MS = Number(process.env.DSH_DESKTOP_SUITE_IDLE_MS ?? 0)
const PS_BASE_ARGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass']

class ActWorker {
  // makeSpec:每次真正起进程前调用,返回 { argv, cleanup? }。隐藏桌面 worker 靠它
  // 每次重新写启动参数文件并登记退出时的清理;当前桌面 worker 用默认规格即可。
  constructor(makeSpec = null) {
    this.makeSpec = makeSpec || (() => ({ argv: [...PS_BASE_ARGS, '-File', ACT_PS, '-Worker'] }))
    this.child = null
    this.pending = []
    this.buf = ''
    this.err = ''
    this.idleTimer = null
  }

  start() {
    if (this.child) return
    this.buf = ''
    this.err = ''
    let child, spec
    try {
      spec = this.makeSpec()
      child = spawn(SHELL, spec.argv, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (e) {
      try { spec?.cleanup?.() } catch {}
      this.failAll(`起 PowerShell worker 失败:${e.message}`)
      return
    }
    const cleanup = () => { try { spec.cleanup?.() } catch {} }
    this.child = child
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (d) => this.onData(d))
    child.stderr.on('data', (d) => { this.err = (this.err + d).slice(-8000) })
    child.stdin.on('error', () => {})   // EPIPE 交给 exit/error 处理
    child.on('error', (e) => {
      cleanup()
      if (this.child !== child) return  // 已换代的旧进程迟到事件:不碰新进程的 pending
      this.child = null
      this.failAll(`PowerShell worker 出错:${e.message}`)
    })
    child.on('exit', (code, signal) => {
      cleanup()
      if (this.child !== child) return  // 同上:旧进程的 exit 不能把新进程的 pending 全失败掉
      this.child = null
      const err = this.err.trim()
      this.failAll(err ? `PowerShell worker 退出(${code}):${err.split('\n')[0]}` : `PowerShell worker 意外退出(${code ?? signal})`)
    })
  }

  onData(chunk) {
    this.buf += chunk
    let idx
    while ((idx = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, idx).replace(/\r$/, '')
      this.buf = this.buf.slice(idx + 1)
      if (!line.trim()) continue
      const job = this.pending.shift()
      if (!job) continue
      clearTimeout(job.timer)
      let result
      try { result = JSON.parse(line) }
      catch { result = { ok: false, error: `worker 输出不是 JSON:${line.slice(0, 200)}` } }
      job.resolve(result)
      this.armIdle()
    }
  }

  armIdle() {
    clearTimeout(this.idleTimer)
    if (this.pending.length === 0 && this.child && WORKER_IDLE_MS > 0) {
      // 默认不回收;显式配置了正数毫秒才在闲置后自动退出
      this.idleTimer = setTimeout(() => { if (this.pending.length === 0) this.stop() }, WORKER_IDLE_MS)
      if (this.idleTimer.unref) this.idleTimer.unref()
    }
  }

  stop() {
    clearTimeout(this.idleTimer)
    const c = this.child
    this.child = null
    if (c) {
      try { c.stdin.end() } catch {}
      const t = setTimeout(() => { try { c.kill() } catch {} }, 800)
      if (t.unref) t.unref()
    }
    this.failAll('PowerShell worker 已停止')
  }

  restart() {
    clearTimeout(this.idleTimer)
    const c = this.child
    this.child = null
    if (c) { try { c.kill() } catch {} }
    this.failAll('PowerShell worker 已重启')
  }

  failAll(msg) {
    this.buf = ''
    const jobs = this.pending.splice(0)
    for (const j of jobs) {
      clearTimeout(j.timer)
      j.resolve({ ok: false, error: msg })
    }
  }

  run(payload, timeoutMs = TIMEOUT_MS) {
    return new Promise((resolve) => {
      this.start()
      const child = this.child
      if (!child) return resolve({ ok: false, error: 'PowerShell worker 不可用' })
      clearTimeout(this.idleTimer)
      let line
      try { line = JSON.stringify(payload) }
      catch (e) { return resolve({ ok: false, error: `请求序列化失败:${e.message}` }) }
      const job = { resolve, timer: null }
      job.timer = setTimeout(() => {
        // 超时后迟到的响应会让逐行协议错位:直接重置 worker,后来的调用重新拉起
        const i = this.pending.indexOf(job)
        if (i >= 0) this.pending.splice(i, 1)
        this.restart()
        resolve({ ok: false, error: `PowerShell 超时(${timeoutMs}ms)` })
      }, timeoutMs)
      this.pending.push(job)
      try { child.stdin.write(line + '\n') }
      catch (e) {
        const i = this.pending.indexOf(job)
        if (i >= 0) this.pending.splice(i, 1)
        clearTimeout(job.timer)
        resolve({ ok: false, error: `写 PowerShell stdin 失败:${e.message}` })
      }
    })
  }
}

let actWorker = null
const getActWorker = () => (actWorker ??= new ActWorker())

// 每个隐藏桌面一个常驻 worker:由 hidden.ps1 在目标桌面里起 act.ps1 -Worker 并把 Node 交给
// hidden.ps1 的 stdio 管道原样继承给它。只要 worker 活着,那个隐藏桌面就保持存活。
const hiddenWorkers = new Map()   // desktop 小写名 → ActWorker
const hiddenLaunches = new Map()  // pid → { desktop }  close 掉某桌面最后一个已知进程时收 worker

function getHiddenWorker(desktop) {
  const key = String(desktop).toLowerCase()
  let w = hiddenWorkers.get(key)
  if (!w) {
    w = new ActWorker(() => {
      const argFile = join(tmpdir(), `desktop-suite-hidden-worker-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`)
      writeFileSync(argFile, JSON.stringify({ action: 'worker', desktop, script: ACT_PS }), 'utf8')
      return {
        argv: [...PS_BASE_ARGS, '-File', HIDDEN_PS, '-JsonFile', argFile],
        cleanup: () => { try { unlinkSync(argFile) } catch {} },
      }
    })
    hiddenWorkers.set(key, w)
  }
  return w
}

function stopHiddenWorker(desktop) {
  const key = String(desktop).toLowerCase()
  const w = hiddenWorkers.get(key)
  if (!w) return
  hiddenWorkers.delete(key)
  w.stop()
}

function shutdownWorkers() {
  if (actWorker) { actWorker.stop(); actWorker = null }
  for (const w of hiddenWorkers.values()) w.stop()
  hiddenWorkers.clear()
}
process.once('exit', shutdownWorkers)

// 把动作送进隐藏桌面执行:走该桌面的常驻 worker(逐行 JSON);非 act.ps1 的脚本仍走一次性 run
// 1.2.15:长等动作(wait / batch 内 wait)放宽 Node 端超时,不然 worker 20s 就被杀
function actionTimeout(payload) {
  const p = payload || {}
  let t = TIMEOUT_MS
  if (p.action === 'wait') t = Math.max(t, (Number(p.timeoutMs) || 30000) + 8000)
  else if (p.action === 'sequence') {
    let extra = 0
    for (const s of (p.steps || [])) if (s && s.action === 'wait') extra += (Number(s.timeoutMs) || 30000)
    t = Math.max(t, extra + TIMEOUT_MS + 10000)
  }
  return t
}
function runInDesktop(desktop, script, payload) {
  if (script !== ACT_PS) {
    return runPs(HIDDEN_PS, { action: 'run', desktop, script, args: payload, timeoutMs: 18000 }, 26000)
  }
  return getHiddenWorker(desktop).run(payload, Math.max(26000, actionTimeout(payload)))
}

// 在隐藏桌面启动程序:目标进程会比 hidden.ps1 活得久,不能走 runPs 的 stdout 管道
// 不然管道被孙进程继承,Node 的 close 事件永远不来。这里 stdio:ignore 彻底断开,
// hidden.ps1 把结果写到 resultFile,进程退出后读它。
function launchHidden(desktop, exe, args, cwd) {
  return new Promise((resolve) => {
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const argFile = join(tmpdir(), `desktop-suite-launch-${stamp}.json`)
    const resultFile = join(tmpdir(), `desktop-suite-launch-${stamp}.result.json`)
    try {
      writeFileSync(argFile, JSON.stringify({ action: 'launch', desktop, exe, args, cwd, resultFile }), 'utf8')
    } catch (e) { return resolve({ ok: false, error: `写参数文件失败:${e.message}` }) }

    let settled = false
    let child
    const finish = (r) => {
      if (settled) return
      settled = true; clearTimeout(timer)
      try { unlinkSync(argFile) } catch {}
      try { unlinkSync(resultFile) } catch {}
      resolve(r)
    }
    const timer = setTimeout(() => {
      try { child?.kill() } catch {}
      finish({ ok: false, error: '启动隐藏桌面程序超时(15s 内 hidden.ps1 没有返回)' })
    }, 15000)

    try {
      child = spawn(SHELL, [
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-File', HIDDEN_PS, '-JsonFile', argFile,
      ], { windowsHide: true, stdio: 'ignore' })
    } catch (e) { finish({ ok: false, error: `起 PowerShell 失败:${e.message}` }); return }

    child.on('error', (e) => finish({ ok: false, error: `起 PowerShell 失败:${e.message}` }))
    child.on('exit', (code) => {
      let raw = ''
      try { raw = readFileSync(resultFile, 'utf8').trim() } catch {}
      if (!raw) { finish({ ok: false, error: `hidden.ps1 没有写出结果(exit ${code})` }); return }
      try { finish(JSON.parse(raw)) } catch { finish({ ok: false, error: `启动结果不是 JSON:${raw.slice(0, 200)}` }) }
    })
  })
}

/* ───────────────────── SendKeys 转义与键名映射(takeover 用) ───────────────────── */

const KEY_NAMES = {
  enter: '{ENTER}', return: '{ENTER}', esc: '{ESC}', escape: '{ESC}',
  tab: '{TAB}', space: ' ', backspace: '{BACKSPACE}', bs: '{BACKSPACE}',
  del: '{DELETE}', delete: '{DELETE}', up: '{UP}', down: '{DOWN}', left: '{LEFT}', right: '{RIGHT}',
  home: '{HOME}', end: '{END}', pageup: '{PGUP}', pagedown: '{PGDN}',
  f1: '{F1}', f2: '{F2}', f3: '{F3}', f4: '{F4}', f5: '{F5}', f6: '{F6}',
  f7: '{F7}', f8: '{F8}', f9: '{F9}', f10: '{F10}', f11: '{F11}', f12: '{F12}',
}

// 'ctrl+shift+a' → '^+a';单键直接翻 KEY_NAMES;win 键 SendKeys 不支持,直接报
function keyChord(k) {
  const parts = String(k).split('+').map((s) => s.trim().toLowerCase()).filter(Boolean)
  const mods = []
  const singles = []
  for (const p of parts) {
    if (p === 'ctrl' || p === 'control') mods.push('^')
    else if (p === 'shift') mods.push('+')
    else if (p === 'alt') mods.push('%')
    else if (p === 'win' || p === 'meta') return null
    else singles.push(KEY_NAMES[p] ?? p)   // 未知键名原样传(单字符 a-z0-9 直接可用)
  }
  if (!singles.length) return null
  return mods.join('') + singles.join('')
}

/* ───────────────────── 控件树缓存(ref → 坐标,takeover 点坐标用) ───────────────────── */

const lastTree = new Map()   // window(小写) → { at: Date, nodes: [{ref,name,rect}] }

function rememberTree(windowTitle, nodes) {
  if (!windowTitle) return
  lastTree.set(windowTitle.toLowerCase(), { at: Date.now(), nodes: (nodes || []).filter((n) => n && n.ref) })
  if (lastTree.size > 16) {   // 只留最近 16 个窗口,旧的先丢
    const oldest = [...lastTree.entries()].sort((a, b) => a[1].at - b[1].at)[0]
    if (oldest) lastTree.delete(oldest[0])
  }
}

// rect "x,y,w"xh" → 中心屏幕坐标;找不到给 null
function rectCenter(windowTitle, ref) {
  const key = String(windowTitle || '').toLowerCase()
  const entry = lastTree.get(key)
  if (!entry) return null
  const node = entry.nodes.find((n) => n.ref === String(ref))
  if (!node || !node.rect) return null
  const m = /^(-?\d+),(-?\d+),(\d+)x(\d+)$/.exec(node.rect)
  if (!m) return null
  return { x: Math.round(Number(m[1]) + Number(m[3]) / 2), y: Math.round(Number(m[2]) + Number(m[4]) / 2) }
}

function renderTree(nodes, count) {
  if (!nodes || !nodes.length) return `控件树没有匹配的节点(共 ${count ?? 0} 个)`
  return nodes.map((n) => {
    const flags = [n.type, n.rect, n.patterns ? `{${n.patterns}}` : '', n.off ? '离屏' : '', n.enabled ? '' : '禁用'].filter(Boolean).join(' ')
    return `[${n.ref}] ${n.name ? JSON.stringify(n.name) : '(无名)'} — ${flags}`
  }).join('\n')
}

/* ───────────────────── 工具 ───────────────────── */

const TOOL_DESCRIPTION = [
  '桌面控制套件(Windows)。一个工具管齐:窗口枚举 / 控件树 / 读文字 / 触发控件 / 点击 / 输入 / 按键 / 滚轮 / 截图 / OCR 读屏 / 启动 / 结束进程 / 列桌面。',
  '【用前先问】click / type / key / scroll / launch 会动鼠标键盘或起程序,必须先问用户去哪执行:后台 mode:"background"(推荐,不抢鼠标) / 接管 mode:"takeover"(真实输入) / 隐藏桌面 desktop:"名字"(隔离后台)。读操作(list_windows / tree / read / shot / list_desktops)免确认。',
  '【提交授权】下单/支付类操作(写入提交类文字、点提交类按钮)首次执行会被拦,须问用户后带 submitOk:true 重试,同窗口任务内一次放行。',
          '【状态灯】执行中接管=青、后台=白,动作成功保持底色,失败红色常亮;等你确认/等你停手=琥珀;任务成功时调用 lamp(color:"green") 让绿灯闪 5 秒然后熄灭;青/白底色闲置 3 分钟无新动作会自动熄(正常干活时每个动作都会续期,不用管);红灯琥珀常亮直到换色,也可 lamp(color:"off") 手动熄。',
  '典型流程:list_windows 找窗口 → tree 拿 ref → click 按 ref 点 → type/key 操作;连续多步务必 batch(序列在常驻 worker 内一次连跑,少往返);watch/ev 阻塞等控件变化,不能进 batch;shot 加 ocr:true 返回图内文字。key 的 keys 是加号组合:ctrl+l / enter / f5 / shift+tab(两模式同语法)。隐藏桌面里全屏截图不可用,shot 必须带 window。click 加 relative:true 时 x,y 是 window 窗口内千分比(0-999),实时换算,窗口挪过也不点偏;takeover 的 batch 执行前会礼貌让路(用户停手 10 秒继续,55 秒等不到暂停亮琥珀)。',
  '1.2 新增:wait 条件等待(waitFor:windowOpen/windowClose/text/still/idle)——点完等窗口出现、等文字变、等画面安静再动手,别用固定 sleep 猜;takeover click 点前吸附落点控件中心并返回命中(hit),verify:true 开点后 250ms 抓同点位指纹比对并回报界面有无变化(只报告,不自动补点);锁屏/UAC 确认时写动作一律拒绝;batch 跑着时用 action:"stop" 叫停下一步。',
  '1.2.11 新增:actionability 三件套(click/type/invoke 的 background 模式生效)——waitMs:元素没出现(ref 过期/界面加载中)时最长等多少毫秒再报错,每 200ms 重试;给了 name 的话 ref 失效会自动按名字精确重找一次,结果带 refound 提示;waitStable 默认 true:动手前确认元素位置框连续两轮不动才动手(借鉴 Playwright 的 actionability),动画或加载中的元素会报「一直在动,没敢动手」而不是乱点,传 waitStable:false 跳过检测。',
].join('\n')

const WHERE_ACTIONS = new Set(['click', 'type', 'key', 'scroll', 'launch'])
const CHOOSE_WHERE_TEXT = [
  '工作去处需要用户确认，不要自己猜。请调用 ask_user_question 问用户（header 用「选择工作桌面」），把下面三个选项给用户选：',
  '1. 当前桌面·后台（推荐：不抢鼠标、不抢前台，只对能响应 UIA/PostMessage 的窗口有效）→ 用户选这个后重试时传 mode:"background"',
  '2. 当前桌面·接管（真实鼠标键盘，会抢前台和临时动你的鼠标，只在后台不管用或用户明确同意时选）→ 用户选这个后重试时传 mode:"takeover" 并带 consentOk:true（表示用户已同意）',
  '3. 隐藏桌面（在独立后台桌面里新开程序，不打扰当前桌面；已有窗口搬不进去，需要重新 launch）→ 用户选这个后重试时传 desktop:"dsh-work"（或用用户指定的桌面名）',
  '用户没明确选择之前不要继续执行这个动作；用户说先不弄了就停下。',
].join('\n')

// ── 确认策略(0.11.1 起):确认一次,一直有效直到会话结束 ──
// background 与隐藏桌面不抢鼠标;从后台切到接管视为新的授权(更重的动作要更明确的同意):
// 拦下一次,模型问过用户后带 consentOk:true 重试即放行(1.2.7,治 issue #3 的重复拦截死循环)。
const consentBySession = new Map()   // sid → { mode, at, count } 每会话各自的确认模式(1.2.16 按会话隔离);进程重启即清零
let reaskAt = 0      // 最近一次弹选择的时间

function consentBlock(reason, mode, prev) {
  reaskAt = Date.now()
  const head = {
    first: '还没有确认过工作去处。',
    switch: `本次要从「${prev}」切到「${mode}」——切到会抢鼠标键盘的模式需要重新确认。已在确认对话里问过用户且用户选了接管的话,重试时带 consentOk:true 即可放行。`,
  }[reason] ?? '还没有确认过工作去处。'
  return `${head}${CHOOSE_WHERE_TEXT}`
}

// ── 提交/支付类动作的一次授权(0.11.3)──
const SUBMIT_TEXT_RE = /(提交订单|提交并支付|立即购买|确认支付|确认付款|立即下单|去结算)/
const SUBMIT_LABEL_RE = /(提交订单|提交按钮|立即购买|立即下单|确认支付|确认付款|提交并支付|去结算|结账|付款|支付|下单|提交|checkout|pay\s*now|place\s*order|submit)/i

// 最近一次 tree 缓存里查 ref 的控件名(click/invoke 判提交类按钮用)
function refName(windowTitle, ref) {
  if (!windowTitle || !ref) return ''
  const entry = lastTree.get(String(windowTitle).toLowerCase())
  if (!entry) return ''
  const node = entry.nodes.find((n) => n.ref === String(ref))
  return node ? String(node.name || '') : ''
}

function submitTarget(a) {
  const act = String(a.action)
  if (act === 'type' && SUBMIT_TEXT_RE.test(String(a.text || ''))) return '写入提交类文字'
  if (act === 'invoke') {
    const nm = String(a.name || refName(a.window, a.ref) || '')
    if (nm && SUBMIT_LABEL_RE.test(nm)) return `触发「${nm}」`
  }
  if (act === 'click') {
    const nm = String(refName(a.window, a.ref) || '')
    if (nm && SUBMIT_LABEL_RE.test(nm)) return `点击「${nm}」`
  }
  return null
}

function submitConsentKey(a) {
  const w = a.__stepWindow != null ? String(a.__stepWindow) : String(a.window || '')
  return a.desktop ? `desktop:${String(a.desktop).toLowerCase()}` : w.toLowerCase()
}

function submitBlock(a, what) {
  const w = a.__stepWindow != null ? a.__stepWindow : a.window
  const where = a.desktop ? `桌面「${a.desktop}」` : `窗口「${w || '(未指定窗口)'}」`
  return [
    `检测到提交/支付类操作(${what})。这类动作有真实世界后果,同一个任务要先征得用户同意——插件替你把住了这一关。`,
    `请调用 ask_user_question(header 用「提交授权」)问用户:「${where}的提交/支付类操作,这个任务里放行吗?」`,
    `用户同意 → 重试本动作并加 submitOk:true,此后同处提交类操作整个任务不再拦;用户拒绝或未应答 → 停,不要换参数绕过。`,
  ].join('\n')
}

const TOOL_GUIDANCE = {
  section: 'desktop-suite-where',
  order: 'TOOLS_SDK',
  retirement: '桌面控制套件已停用或不在本对话可用，它「先问用户在哪里工作」的规矩不再适用。',
  text: [
    '## 桌面控制先问去处（desktop_suite 常驻规矩）',
    '- 只要接下来要用 desktop_suite 动鼠标键盘或起程序（click / type / key / scroll / launch），先调用 ask_user_question 问用户想在哪里工作，三个选项：当前桌面·后台（推荐，不抢鼠标）、当前桌面·接管（真实鼠标键盘，会抢前台）、隐藏桌面（后台新开，不打扰你）；别自己替用户选，用户明确说过去向才照做。',
    '- 用户选了当前桌面·后台 → 重试时带 mode:"background"；选了当前桌面·接管 → 带 mode:"takeover" 并带 consentOk:true；选了隐藏桌面 → 带 desktop:"dsh-work"（或用户指定的名字），也只能用后台模式。',
    '- 工具返回「还没确认这次要在哪里工作」时，照里面的选项去问用户，别换个参数绕过去。没用到鼠标键盘的读操作（list_windows / list_desktops / tree / read / shot）可以直接做。',
    '- 从后台切「接管」被拦（提示要重新确认）时，问过用户且用户选了接管，重试时带 mode:"takeover" 和 consentOk:true 即放行；之后同会话的接管动作不再拦。',
    '- 遇到「检测到提交/支付类操作」的拦截时，照提示调 ask_user_question 问用户是否放行；同意后带 submitOk:true 重试，同窗口的提交类动作整个任务不再拦；不同意就停，别换参数绕过去。',
  ].join('\n'),
}

function normMode(a) {
  const m = String(a.mode || 'background').toLowerCase()
  return m === 'takeover' ? 'takeover' : (m === 'background' ? 'background' : null)
}

export function apply(root) {
  root.inject(['tools'], (ctx) => {
    // 提前把常驻 worker 拉起来,第一次动作也不用等 PowerShell 冷启动
    try { getActWorker().start() } catch {}
    ctx.effect?.(() => () => { if (sbIdleTimer) { try { clearTimeout(sbIdleTimer) } catch {}; sbIdleTimer = null }; shutdownWorkers(); try { writeFileSync(LAMP_FILE, 'off') } catch {}; try { if (sbProc) sbProc.kill() } catch {} })

    ctx.tools.register({
      name: 'desktop_suite',
      description: TOOL_DESCRIPTION,
      guidance: TOOL_GUIDANCE,
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['list_windows', 'tree', 'read', 'invoke', 'click', 'type', 'key', 'scroll', 'shot', 'batch', 'watch', 'ev', 'wait', 'stop', 'launch', 'close', 'list_desktops', 'lamp'],
            description: '要做的动作。',
          },
          mode: {
            type: 'string',
            enum: ['background', 'takeover'],
            description: '执行模式。background=不抢前台/不动鼠标/不碰剪贴板;takeover=显式接管前台真实输入。click/type/key/scroll/launch 必须由用户先选定去处后才传:当前桌面后台传 background,当前桌面接管传 takeover;读操作可省略。隐藏桌面上只能用 background。',
          },
          desktop: {
            type: 'string',
            description: '隐藏桌面名字(如 "dsh-work")。给了它,动作就在该隐藏桌面里执行;该桌面要先由 launch+desktop 起过程序。',
          },
          window: { type: 'string', description: '目标窗口标题子串。tree/type 必填;click/key 用 ref 时必填;shot 省略=全屏(隐藏桌面里必填)。' },
          ref: { type: 'string', description: 'tree 输出的控件编号(如 "2.5")。background 的 click/type、以及 key 都优先用它。' },
          x: { type: 'number', description: '屏幕坐标 x(click/scroll;click 后台模式下可与 y 单独用,按该点所在窗口 PostMessage)。relative:true 时是窗口内千分比 0-999。' },
          y: { type: 'number', description: '屏幕坐标 y。relative:true 时是窗口内千分比 0-999(500,500=窗口正中)。' },
          relative: { type: 'boolean', description: 'click 专用:true 时 x,y 按 window 窗口宽高千分比(0-999)换算成屏幕坐标再点,执行时实时取窗口位置——窗口被挪动/滚动过也不点偏,不依赖 tree 缓存,两模式通用。' },
          text: { type: 'string', description: 'type 的文字,原样给。background 会整体写入 ref 控件;takeover 走剪贴板粘贴。' },
          keys: { type: 'string', description: 'key 的键名,加号组合语法(两模式同用):"ctrl+l"、"enter"、"esc"、"f5"、"shift+tab";内部按模式转 SendKeys 或 PostMessage,不支持 win 键。' },
          amount: { type: 'number', description: 'scroll 的格数:正=上滚,负=下滚,默认 -3(滚三格下去)。' },
          query: { type: 'string', description: 'tree 只留名字含这个子串的控件。' },
          name: { type: 'string', description: 'invoke 按可见名找控件:精确匹配优先,退回包含匹配。' },
          nth: { type: 'number', description: 'invoke 按 name 匹配多个时的第几个(1 起,默认 1)。' },
          waitMs: { type: 'number', description: 'click/type/invoke 专用:元素还没出现(ref 过期/界面加载中)时最长等多少毫秒再报错,每 200ms 重试一次,默认 0 不等;给了 name 时 ref 失效会按名字精确重找一次。' },
          waitStable: { type: 'boolean', description: 'click/type/invoke 专用(默认 true):动手前确认元素位置框连续两轮不动(借鉴 Playwright 的 actionability),动画或加载中的元素不乱点;传 false 跳过检测。' },
          depth: { type: 'number', description: 'tree 的最大深度,默认 4。' },
          max: { type: 'number', description: 'tree 最多列多少控件,默认 200。' },
          path: { type: 'string', description: 'shot 的保存路径(PNG),不传存临时目录。' },
          ocr: { type: 'boolean', description: 'shot 专用:截图后用 Windows 自带 OCR 识别图内文字,离线零依赖,识别文本随结果返回。' },
          onlyChanges: { type: 'boolean', description: 'shot 专用:画面盯守时传 true——与同窗口上一次截图逐字节比对,没变只回「画面没变」(省读图与 OCR),变了才返回完整结果。盯守循环推荐都带上。' },
          ocrLanguage: { type: 'string', description: 'OCR 的 BCP-47 语言标签(如 zh-Hans、en-US),不传用系统用户语言。' },
          exe: { type: 'string', description: 'launch 要启动的程序路径或命令(如 notepad.exe 或完整路径)。' },
          launchArgs: { type: 'array', items: { type: 'string' }, description: 'launch 传给程序的参数列表。' },
          cwd: { type: 'string', description: 'launch 的工作目录(可选)。' },
          pid: { type: 'number', description: 'close 要结束的进程号(launch 的返回值里有)。' },
          actions: { type: 'array', items: { type: 'object' }, description: 'batch 专用:要顺序执行的动作对象数组,每项与单独调用一致(含 action 与参数);省略 mode 的子步骤继承顶层 mode,takeover 序列执行前会礼貌让路。' },
          timeoutSeconds: { type: 'number', description: 'watch/ev/wait 专用:最长等待秒数,默认 300(watch 上限 3600,ev 上限 600,wait 默认 30 上限 120),超时返回。' },
          submitOk: { type: 'boolean', description: '提交/支付类动作的授权标记:插件拦下并经 ask_user_question 问过用户、用户同意后,重试时带 true,同窗口/桌面的提交类动作此任务内不再拦。' },
          consentOk: { type: 'boolean', description: '切到 takeover 的授权标记:插件拦下切换并经 ask_user_question 问过用户、用户选了「当前桌面·接管」后,重试时带 true;同会话后续 takeover 动作不再拦。' },
          waitFor: { type: 'string', description: 'wait 专用:windowOpen / windowClose / text / still / idle——等窗口出现/关闭、等控件文字(可配 contains)、等画面安静、等用户空闲。' },
          contains: { type: 'string', description: 'wait waitFor=text 专用:控件文字包含这个子串才算命中;省略则文字非空即命中。' },
          thresholdMs: { type: 'number', description: 'wait waitFor=idle 专用:用户空闲达到多少毫秒算空闲,默认 5000。' },
          verify: { type: 'boolean', description: 'click(takeover) 专用:true 时点后 250ms 抓同点位周边指纹和点击前比对,结果里给 verified:界面有变化=true / 没变化=false。只校验不补点——样式没变不代表动作没生效,也不自动重点(避免重复触发有副作用的按钮)。' },
          color: { type: 'string', description: 'lamp 专用:green=任务成功(绿闪 5 秒后熄灭)/red=警告错误(常亮)/amber=等你确认/cyan=执行中底色/white=后台底色/off=熄灯。青/白底色闲置 3 分钟自动熄。' },
        },
        required: ['action'],
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['ok', 'text'],
          properties: { ok: { type: 'boolean' }, text: { type: 'string' } },
        },
        render: (_args, value) => [{ type: 'text', text: String(value?.text ?? '') }],
      },
        execute: async function handleAction(args, exec) {
          // 1.0.0 循环保护:连续失败 6 次就暂停一轮并清零;1.2.16 起按会话计数,别的会话不受牵连
          const __failKey = (exec && exec.agent && exec.agent.id) ? String(exec.agent.id) : ''
          if ((failCount.get(__failKey) || 0) >= 6) { failCount.set(__failKey, 0); return { ok: false, text: '连续 6 次动作失败,已暂停桌面控制以免错误循环。请确认窗口/ref/参数后再调用。' } }
          sbBusy = true
          let __r
          try {
          const __r2 = await (async () => {
          const a = args || {}
          const sidKey = (exec && exec.agent && exec.agent.id) ? String(exec.agent.id) : ''
          let consent = consentBySession.get(sidKey) || null
          const modeGiven = a.mode !== undefined && a.mode !== null && String(a.mode).trim() !== ''
          const mode = normMode(a)
          if (!mode) return { ok: false, text: `未知 mode「${a.mode}」,可用 background / takeover。` }
          if (a.desktop && mode === 'takeover') {
            return { ok: false, text: '隐藏桌面只能用 background 模式(窗口不在交互桌面,没法前台接管)。' }
          }
          // batch 里混着写动作(click/type/key/scroll/launch)时,同样要过确认闸——
          // 否则 batch 子动作能绕过「先问去处」直接抢鼠标/写提交类文字(0.12.8 堵上)
          const isBatch = String(a.action) === 'batch'
          const batchWriteStep = isBatch && (a.actions || []).some((s) => s && WHERE_ACTIONS.has(String(s.action || '')))
          if (WHERE_ACTIONS.has(String(a.action)) || batchWriteStep) {
            // 桌面控制可视化:写动作青(执行中)→call 出口切绿/红。
            // 青的 spawn 延迟到 call 首次真正执行时(lazy)——consent/ref 等提前拒绝不亮条。
            var needSb = true
            const now = Date.now()
            if (!a.desktop && !modeGiven) { showStatusbar('amber'); return { ok: false, text: consentBlock('first') } }  // 等你确认:琥珀
              if (!consent) { consent = { mode, at: now, count: mode === 'takeover' ? 1 : 0 }; consentBySession.set(sidKey, consent) }
            else {
              // 0.11.1 起:确认一次全任务有效,不再过期/抢占重问;
              // 但从后台切到接管视为新的授权——更重的动作要更明确的同意。
              // 1.2.7:拦下后模型若已问过用户(重试带 consentOk:true),更新授权放行——
              // 旧逻辑不接住确认结果,consent.mode 停在 background,重试永远被拦(issue #3)。
              if (consent.mode === 'background' && mode === 'takeover') {
                if (!a.consentOk) { showStatusbar('amber'); return { ok: false, text: consentBlock('switch', mode, consent.mode) } }
                consent = { mode: 'takeover', at: now, count: 1 }; consentBySession.set(sidKey, consent)
              } else { consent = { mode, at: now, count: mode === 'takeover' ? (consent.mode === mode ? consent.count + 1 : 1) : 0 }; consentBySession.set(sidKey, consent) }
            }
        // 把动作分派到普通桌面或隐藏桌面:普通桌面的 act.ps1 走常驻 worker
            }
        // 提交/支付类动作的一次授权(0.11.3):问一次,同窗口任务内放行。
        // batch 的子动作同样要过闸(挑第一个命中的步骤),否则提交类文字能从 batch 溜进去
        const sHits = []
        if (isBatch) {
          for (const step of (a.actions || [])) {
            const t = step && submitTarget(step)
            if (t) sHits.push({ step, what: t })
          }
        } else { const t = submitTarget(a); if (t) sHits.push({ step: null, what: t }) }
        if (sHits.length) {
          let blocked = null
          for (const h of sHits) {
            const hkey = sidKey + '|' + (h.step ? submitConsentKey({ ...a, __stepWindow: h.step.window }) : submitConsentKey(a))
            if (submitConsent.has(hkey)) continue
            if (a.submitOk === true) { submitConsent.set(hkey, true); continue }
            if (!blocked) blocked = h
          }
          if (blocked) {
            showStatusbar('amber')
            return { ok: false, text: submitBlock(blocked.step ? { ...a, __stepWindow: blocked.step.window } : a, blocked.what) }
          }
        }

        // batch 子步骤的写动作不允许自带 mode 抢模式:一律跟顶层走(顶层已过确认闸),
        // 要切模式(takeover 抢鼠标)就单独执行——否则确认机制被子步骤绕过
        if (isBatch) {
          const topDesk = a.desktop ? String(a.desktop).toLowerCase() : ''
          for (let i = 0; i < (a.actions || []).length; i++) {
            const step = a.actions[i]
            if (!step) continue
            // 子步骤只在显式写了 mode/desktop 时才比对——没写就继承顶层(按默认值比较会把顶层 takeover 的 batch 误拒)
            const smGiven = step.mode !== undefined && step.mode !== null && String(step.mode).trim() !== ''
            if (smGiven) {
              const sm = normMode(step)
              if (sm !== mode) return { ok: false, text: `batch 第 ${i + 1} 步的 mode「${step.mode}」与顶层执行模式「${mode}」不一致——batch 内统一用顶层的 mode,要切模式请拆出来单独跑。` }
            }
            const sdGiven = step.desktop !== undefined && step.desktop !== null && String(step.desktop).trim() !== ''
            if (sdGiven && String(step.desktop).toLowerCase() !== topDesk) return { ok: false, text: `batch 第 ${i + 1} 步的 desktop「${step.desktop}」与顶层不一致——batch 内统一用顶层的 desktop,要换桌面请拆出来单独跑。` }
          }
        }
        const call = async (script, payload) => {
          let mySb = false
          if (needSb) { sbBase = mode === 'takeover' ? 'cyan' : 'white'; showStatusbar(sbBase); needSb = false; mySb = true }  // lazy:真正执行才亮底色(接管青/后台白)
          if (mode === 'takeover') {
            // 礼貌让路:用户正在动鼠标键盘就亮等待灯让路,停手 10 秒再上;
            // 55 秒还不停手就停下,黄灯保持,让用户重选控制方案(不执行、也不是放弃任务)
            const w = await politeWait(async () => {
              // 1.0.0:空闲检测走常驻 worker(GetLastInputInfo),不再每次起 pwsh 进程
              const ir = await getActWorker().run({ action: 'idle' })
              return ir && ir.ok ? ir.idleMs : 10000
            }, () => showStatusbar('amber'))
            if (w.timedOut) {
              return { ok: false, error: '接管动作暂停:用户 55 秒内一直在操作鼠标键盘,等不到停手 10 秒的空档。黄灯保持,请调用 ask_user_question 让用户重新选控制方案(当前桌面·后台 / 当前桌面·接管 / 隐藏桌面)后再试。', text: '接管动作暂停:用户 55 秒内一直在操作鼠标键盘,等不到停手 10 秒的空档。黄灯保持,请调用 ask_user_question 让用户重新选控制方案(当前桌面·后台 / 当前桌面·接管 / 隐藏桌面)后再试。' }
            }
            if (w.lit) { sbBase = 'cyan'; showStatusbar('cyan'); mySb = true }
          }
          const r = a.desktop
            ? await runInDesktop(String(a.desktop), script, payload)
            : (script === ACT_PS ? await getActWorker().run(payload, actionTimeout(payload)) : await runPs(script, payload))
          // 切色判定:只对本次动作自己亮过青的调用切色——watch 每秒的 read 也是 call,
          // 不限定的话它每秒把上一个写动作的绿窗续期一次,绿光带在 watch 期间永不熄灭
          const seqFail = r && r.action === 'sequence' && Array.isArray(r.steps) && r.steps.some((s) => s && s.ok === false)
          if (mySb && sbProc && (!(r && r.ok) || seqFail)) showFail()  // 1.0.6:成功保持底色,失败红色常亮;1.1.2:batch 子步骤失败也亮红
          return r
        }

        switch (a.action) {

          case 'list_windows': {
            const r = await call(ACT_PS, { action: 'list_windows' })
            if (!r.ok) return { ok: false, text: r.error }
            const lines = (r.windows || []).map((w) => `${w.hwnd}  pid=${w.pid} ${w.process || '?'}  ${w.rect}  ${w.iconic ? '[最小化] ' : ''}${w.foreground ? '[前台] ' : ''}${w.title}`)
            return { ok: true, text: `${lines.length} 个可见窗口${a.desktop ? `(桌面「${a.desktop}」)` : ''}:\n${lines.join('\n')}` }
          }

          case 'list_desktops': {
            const r = await runPs(HIDDEN_PS, { action: 'list' })
            if (!r.ok) return { ok: false, text: r.error }
            return { ok: true, text: `当前 window station 的桌面:\n${(r.desktops || []).join('\n')}` }
          }

          case 'tree': {
            if (!a.window) return { ok: false, text: 'tree 需要 window(窗口标题子串)。' }
            const r = await call(ACT_PS, { action: 'tree', window: a.window, query: a.query, depth: a.depth, max: a.max })
            if (!r.ok) return { ok: false, text: r.error }
            rememberTree(a.window, r.nodes)
            const sparse = !a.query && (r.count || 0) <= 8
            return { ok: true, text: `「${r.window}」控件树(${r.count} 个):\n${renderTree(r.nodes, r.count)}${sparse ? '\n提示: 树很稀疏——可能是 Chromium/WebView2/Electron 自绘窗口,网页内容不在 UIA 树里;用 shot+takeover click 点,文本用 CDP 读。' : ''}` }
          }

          case 'read': {
            if (!a.window) return { ok: false, text: 'read 需要 window(窗口标题子串)。' }
            const r = await call(ACT_PS, { action: 'read', window: a.window, ref: a.ref, max: a.max })
            if (!r.ok) return { ok: false, text: r.error }
            return { ok: true, text: `「${r.window}」读到 ${r.chars} 字(${r.via}):\n${r.text}` }
          }

          case 'invoke': {
            if (!a.window) return { ok: false, text: 'invoke 需要 window(窗口标题子串)。' }
            if (!a.ref && !a.name) return { ok: false, text: 'invoke 需要 ref(先 tree 拿编号)或 name(控件可见名,精确优先)。' }
            const r = await call(ACT_PS, { action: 'invoke', window: a.window, ref: a.ref, name: a.name, nth: a.nth, waitMs: a.waitMs, waitStable: a.waitStable })
            if (!r.ok) return { ok: false, text: r.error }
            const mNote = (r.matched && r.matched > 1) ? `(名字命中 ${r.matched} 个,用了第 ${a.nth || 1} 个)` : ''
            const rfNote = r.refound ? '(ref 已过期,按名字重新找到了控件)' : ''
            return { ok: true, text: `对「${r.window}」的「${r.name || a.name || a.ref}」(${r.type})执行了 ${r.via},全程没动鼠标。${mNote}${rfNote}` }
          }

          case 'click': {
            if (mode === 'background') {
              if (a.ref && a.window) {
                const r = await call(ACT_PS, { action: 'click', window: a.window, ref: a.ref, name: a.name, mode: 'background', waitMs: a.waitMs, waitStable: a.waitStable })
                const rfNote = r.refound ? '(ref 已过期,按名字重新找到了控件)' : ''
                return r.ok ? { ok: true, text: `后台点了「${a.window}」的 [${a.ref}](${r.via}${r.client ? ` @${r.client}` : ''})。${rfNote}` } : { ok: false, text: r.error }
              }
              if (a.x != null && a.y != null) {
                const r = await call(ACT_PS, { action: 'click', x: a.x, y: a.y, window: a.window, relative: a.relative, mode: 'background' })
                return r.ok ? { ok: true, text: `后台在 (${a.x},${a.y}) 发了点击(${r.via},hwnd ${r.hwnd})。` } : { ok: false, text: r.error }
              }
              return { ok: false, text: '后台 click 需要 window+ref(先 tree 拿控件编号)或 x,y 屏幕坐标;要真实鼠标点击请传 mode:"takeover"。' }
            }
            // takeover:需要屏幕坐标;给了 ref 就用最近一次 tree 的缓存换算
            let x = a.x, y = a.y
            if (x == null || y == null) {
              if (a.ref && a.window) {
                const c = rectCenter(a.window, a.ref)
                if (!c) return { ok: false, text: `ref「${a.ref}」不在缓存里——先对同一窗口跑一次 tree,再点。` }
                x = c.x; y = c.y
              } else return { ok: false, text: 'takeover click 需要 x,y 屏幕坐标(或 window+ref,用最近 tree 的缓存换算)。' }
            }
            const r = await call(ACT_PS, { action: 'click', window: a.window, x, y, relative: a.relative, verify: a.verify, mode: 'takeover' })
            if (!r.ok) return { ok: false, text: r.error }
            const hitTxt = r.hit ? ` 命中${r.hit}` : ''
            const verTxt = r.verified === true ? ' 点后校验:画面有变化' : (r.verified === false ? ' 点后校验:画面没变,可能未生效' : '')
            return { ok: true, text: `接管点击 (${r.at || `${x},${y}`})${a.window ? `,窗口「${a.window}」已带到前台` : ''}。${hitTxt}${verTxt}` }
          }

          case 'type': {
            if (typeof a.text !== 'string' || a.text.length === 0) return { ok: false, text: 'type 需要 text(非空字符串)。' }
            if (mode === 'background') {
              if (!a.window || !a.ref) return { ok: false, text: '后台 type 需要 window + ref(tree 拿到的控件编号),会直接把 text 写入该控件;要像人一样往焦点里敲,请用 mode:"takeover"。' }
              const r = await call(ACT_PS, { action: 'type', window: a.window, ref: a.ref, name: a.name, text: a.text, mode: 'background', waitMs: a.waitMs, waitStable: a.waitStable })
              const rfNote = r.refound ? '(ref 已过期,按名字重新找到了控件)' : ''
              return r.ok ? { ok: true, text: `后台往「${r.window}」的 [${a.ref}] 写入 ${r.chars} 个字符(${r.via})。${rfNote}` } : { ok: false, text: r.error }
            }
            // takeover:剪贴板写入优先用 DSH 主进程的 electron clipboard(同步完整提交);
            // 失败则 clipReady=false,由 act.ps1 进程内 P/Invoke 兜底。传原文,不再做 SendKeys 转义。
            let clipReady = false
            try {
              const { clipboard } = await import('electron')
              clipboard.writeText(String(a.text))
              clipReady = true
            } catch { }
            const r = await call(ACT_PS, { action: 'type', window: a.window, text: String(a.text), clipReady, mode: 'takeover' })
            return r.ok ? { ok: true, text: `往「${r.window}」发送了粘贴 ${r.chars} 个字符(${r.via}),是否生效未校验。${r.chromium ? '注意:这是 Chromium/WebView2 窗口,键盘通道可能无效——页面里没变就用 CDP 的 Input.insertText 写值。' : ''}` } : { ok: false, text: r.error }
          }

          case 'key': {
            if (!a.keys) return { ok: false, text: 'key 需要 keys,如 "ctrl+a"、"enter"。' }
            if (mode === 'background') {
              if (!a.window) return { ok: false, text: '后台 key 需要 window 参数。' }
              const r = await call(ACT_PS, { action: 'key', window: a.window, ref: a.ref, keysRaw: a.keys, mode: 'background' })
              return r.ok ? { ok: true, text: `后台往「${r.window}」发了按键 ${a.keys}(PostMessage)。` } : { ok: false, text: r.error }
            }
            const chord = keyChord(a.keys)
            if (!chord) return { ok: false, text: `键名「${a.keys}」翻译不了(win 键不支持,其他键名参考 SendKeys)。` }
            const r = await call(ACT_PS, { action: 'key', window: a.window, keys: chord, keysIsSendKeys: true, mode: 'takeover' })
            return r.ok ? { ok: true, text: `往「${r.window}」按了 ${a.keys}(SendKeys,是否生效未校验)。${r.chromium ? '注意:这是 Chromium/WebView2 窗口,键盘通道可能无效。' : ''}` } : { ok: false, text: r.error }
          }

          case 'scroll': {
            if (a.x == null || a.y == null) return { ok: false, text: 'scroll 需要 x,y(滚轮落点屏幕坐标)。' }
            const r = await call(ACT_PS, { action: 'scroll', x: a.x, y: a.y, amount: a.amount, window: a.window, mode })
            return r.ok ? { ok: true, text: `在 (${a.x},${a.y}) ${mode === 'takeover' ? '接管' : '后台'}滚了 ${r.amount} 格(${r.amount < 0 ? '向下' : '向上'},${r.via})。` } : { ok: false, text: r.error }
          }

          case 'shot': {
            if (a.desktop && !a.window) return { ok: false, text: '隐藏桌面里全屏截图不可用(拿不到隐藏桌面的屏幕像素),shot 必须带 window,用 PrintWindow 截该窗口。' }
            const path = a.path || join(tmpdir(), `desktop-suite-${Date.now()}.png`)
            const r = a.desktop
              ? await runInDesktop(String(a.desktop), ACT_PS, { action: 'shot', window: a.window, path, onlyChanges: a.onlyChanges })
              : await getActWorker().run({ action: 'shot', window: a.window, path, onlyChanges: a.onlyChanges })
            if (!r.ok) return { ok: false, text: r.error }
            if (a.onlyChanges && r.changed === false) return { ok: true, text: `画面没变（与上一次相同），不重复读图。文件仍是 ${r.path || a.path}`, changed: false }
            const head = `截图 ${r.size} 存在 ${a.path || r.path}`
            if (a.ocr) {
              const o = await runOcr(r.path || a.path, a.ocrLanguage || '')
              if (!o.ok) return { ok: true, text: `${head}。OCR 失败:${o.error}` }
              return { ok: true, text: `${head}。OCR(${o.language},${o.word_count} 词,${o.elapsed_ms}ms):\n${String(o.text || '').slice(0, 3000)}` }
            }
            return { ok: true, text: head }
          }

          case 'launch': {
            if (!a.exe) return { ok: false, text: 'launch 需要 exe(程序路径或命令)。' }
            const largs = Array.isArray(a.launchArgs) ? a.launchArgs.map(String) : []
            if (needSb) { sbBase = mode === 'takeover' ? 'cyan' : 'white'; showStatusbar(sbBase); needSb = false; var launchedSb = true }  // launch 不走 call,状态条自己管
            if (a.desktop) {
              const r = await launchHidden(String(a.desktop), String(a.exe), largs, a.cwd ? String(a.cwd) : undefined)
              if (launchedSb && sbProc && !r.ok) showFail()
              if (r.ok) hiddenLaunches.set(Number(r.pid), { desktop: String(r.desktop).toLowerCase() })
              return r.ok ? { ok: true, text: `已在隐藏桌面「${r.desktop}」启动 ${a.exe}${largs.length ? ' ' + largs.join(' ') : ''},pid=${r.pid}。之后对该 desktop 的动作都用同一个 desktop 名。` } : { ok: false, text: r.error }
            }
            const r2 = await new Promise((resolve) => {
              let child
              try {
                child = spawn(String(a.exe), largs, { cwd: a.cwd || undefined, detached: true, stdio: 'ignore', windowsHide: false })
              } catch (e) { return resolve({ ok: false, text: `启动失败:${e.message}` }) }
              let settled = false
              const done = (res) => { if (!settled) { settled = true; resolve(res) } }
              child.once('error', (e) => done({ ok: false, text: `启动失败:${e.message}` }))
              child.once('spawn', () => {
                const pid = child.pid
                try { child.unref() } catch {}
                done({ ok: true, text: `已启动 ${a.exe},pid=${pid}${a.cwd ? `,工作目录 ${a.cwd}` : ''}(当前桌面)。` })
              })
            })
            if (launchedSb && sbProc && !r2.ok) showFail()
            return r2
          }

          case 'lamp': {
            const c = String(a.color || 'green').toLowerCase()
            if (c === 'green') { flashSuccess(); return { ok: true, text: '任务成功信号:绿灯闪 5 秒后熄灭。' } }
            if (c === 'red') { showStatusbar('red'); return { ok: true, text: '红灯常亮(警告/错误),直到下一个动作或信号接管。' } }
            if (c === 'amber') { showStatusbar('amber'); return { ok: true, text: '琥珀灯亮(等你确认/等你处理)。' } }
            if (c === 'cyan' || c === 'white') { sbBase = c; showStatusbar(c); return { ok: true, text: '执行底色切到 ' + c + '(常亮,直到换色或手动熄)。' } }
            if (c === 'off') { showStatusbar('off'); return { ok: true, text: '灯已熄灭。' } }
            return { ok: false, text: '未知灯色「' + a.color + '」,可用 green / red / amber / cyan / white / off。' }
          }

          case 'close': {
            if (a.pid == null || !Number.isFinite(Number(a.pid)) || Number(a.pid) <= 0) return { ok: false, text: 'close 需要 pid(正整数,launch 的返回值里有)。' }
            const pid = Number(a.pid)
            let killed = true, killErr = ''
            try { process.kill(pid) } catch (e) { killed = false; killErr = e.message }
            // 隐藏桌面里已启动的进程全关掉后,顺手收掉那个桌面的常驻 worker,
            // 否则 worker 自己会一直让空桌面保持存活(系统就不会回收它了)
            const h = hiddenLaunches.get(pid)
            if (h) {
              hiddenLaunches.delete(pid)
              let stillInUse = false
              for (const v of hiddenLaunches.values()) if (v.desktop === h.desktop) { stillInUse = true; break }
              if (!stillInUse) stopHiddenWorker(h.desktop)
            }
            return killed ? { ok: true, text: `已结束进程 pid=${a.pid}。` } : { ok: false, text: `结束 pid=${a.pid} 失败:${killErr}` }
          }

          case 'batch': {
            const list = Array.isArray(a.actions) ? a.actions : []
            if (!list.length) return { ok: false, text: 'batch 需要 actions:动作对象数组,每项与单独调用格式一致(动鼠标键盘的必带 mode/desktop);步骤间可加 {delayMs:毫秒}。' }
            // 每步参数预检:type 需要 ref;click 需要 ref 或 xy——参数不合格的步骤不发进 worker
            for (let si = 0; si < list.length; si++) {
              const step = list[si]
              const act = (step && step.action) || ''
              const sGiven = step && step.mode !== undefined && step.mode !== null && String(step.mode).trim() !== ''
              const smode = sGiven ? normMode(step) : mode
              if (act === 'type' && smode === 'background' && !step.ref) return { ok: false, text: `batch 第 ${si + 1} 步 type(背景)需要 ref——先 tree 拿控件编号,或改用 mode:"takeover"。` }
              if (act === 'click' && smode === 'background' && !step.ref && (step.x == null || step.y == null)) return { ok: false, text: `batch 第 ${si + 1} 步 click(背景)需要 ref 或 x,y。` }
              if (act === 'ev' || act === 'watch') return { ok: false, text: `batch 第 ${si + 1} 步是 ${act}——它阻塞占住 worker,batch 不收,请单独调用。` }
            }
            // 序列下沉:整批一次发给 worker,在 worker 内循环执行,消掉逐步管道往返。
            // 1.1.3:顶层 mode 补进省略 mode 的子步骤再发——此前 steps 原样下沉,ps1 对
            // 没写 mode 的步骤一律按 background 执行,顶层 takeover 的 batch 会被静默降级
            // (确认闸收了接管授权,ps1 却没用上)
            const seqSteps = list.map((step) => {
              if (!step || !step.action || step.delayMs) return step
              const out = { ...step }
              const given = out.mode !== undefined && out.mode !== null && String(out.mode).trim() !== ''
              if (!given) out.mode = mode
              return out
            })
            // 1.2.0:batch 可中止——stop 文件固定路径,action:"stop" 写入,每步前检查;
            // batch 内的 wait 钳到 30 秒,别让一步长等占住 worker
            for (const step of seqSteps) if (step && step.action === 'wait') step.timeoutMs = Math.min(30000, Math.max(250, Number(step.timeoutSeconds ? step.timeoutSeconds * 1000 : (step.timeoutMs || 30000))))
            const seqStop = SEQ_STOP
            try { unlinkSync(seqStop) } catch {}
            const r = await call(ACT_PS, { action: 'sequence', steps: seqSteps, stopFile: seqStop })
            try { unlinkSync(seqStop) } catch {}
            if (!r.ok) return { ok: false, text: r.error || 'sequence 执行失败' }
            const steps = Array.isArray(r.steps) ? r.steps : []
            const lines = steps.map((s) => `#${s.step} ${s.action} → ${s.ok ? 'OK' : 'FAIL: ' + String(s.error || s.text || '')}`)
            const failCount = steps.filter((s) => !s.ok).length
            // 1.1.3:礼貌让路超时被暂停 → 琥珀常亮(等你重选控制方案),与单步路径行为一致
            if (steps.some((s) => !s.ok && /等不到让路/.test(String(s.error || '')))) showStatusbar('amber')
            return { ok: failCount === 0, text: `batch ${steps.length - failCount}/${steps.length} 步成功:\n${lines.join('\n')}` }
          }

          case 'watch': {
            if (!a.window || !a.ref) return { ok: false, text: 'watch 需要 window + ref(先 tree 拿控件编号)。' }
            const timeoutSec = Math.min(3600, Math.max(5, Number(a.timeoutSeconds) || 300))
            const stopWatch = WATCH_STOP
            try { unlinkSync(stopWatch) } catch {}
            const rd = () => call(ACT_PS, { action: 'read', window: a.window, ref: a.ref, max: 2000 })
            const first = await rd()
            if (!first.ok) return { ok: false, text: `watch 初始读取失败:${first.error}` }
            let last = String(first.text || '')
            const deadline = Date.now() + timeoutSec * 1000
            while (Date.now() < deadline) {
              await new Promise((r2) => setTimeout(r2, 1000))
              if (existsSync(stopWatch)) { try { unlinkSync(stopWatch) } catch {}; return { ok: true, text: `【watch 终止】收到停止标记。最后读值:\n${last.slice(0, 400)}` } }
              const r = await rd()
              if (r.ok && String(r.text || '') !== last) {
                try { unlinkSync(stopWatch) } catch {}
                return { ok: true, text: `【watch 命中】值变了:\n旧:${last.slice(0, 400)}\n新:${String(r.text || '').slice(0, 400)}` }
              }
            }
            return { ok: true, text: `【watch 超时】${timeoutSec} 秒内值未变化。最后读值:\n${last.slice(0, 400)}` }
          }

          case 'wait': {
            if (!a.waitFor) return { ok: false, text: 'wait 需要 waitFor:windowOpen / windowClose / text / still / idle。' }
            if ((a.waitFor === 'windowOpen' || a.waitFor === 'windowClose') && !a.window) return { ok: false, text: `wait waitFor=${a.waitFor} 需要 window(窗口标题子串)。` }
            if (a.waitFor === 'text' && (!a.window || !a.ref)) return { ok: false, text: 'wait waitFor=text 需要 window + ref(先 tree 拿控件编号)。' }
            const wTimeout = Math.min(120000, Math.max(250, Math.round((Number(a.timeoutSeconds) || 30) * 1000)))
            const r = await call(ACT_PS, { action: 'wait', waitFor: a.waitFor, window: a.window, ref: a.ref, contains: a.contains, thresholdMs: a.thresholdMs, x: a.x, y: a.y, timeoutMs: wTimeout })
            if (!r.ok) return { ok: false, text: r.error }
            return { ok: true, text: r.hit ? `【wait 命中】等了 ${((r.waitedMs || 0) / 1000).toFixed(1)} 秒:${r.detail || a.waitFor}` : `【wait 超时】${Math.round(wTimeout / 1000)} 秒内未命中(${a.waitFor})。` }
          }

          case 'stop': {
            try { writeFileSync(SEQ_STOP, 'stop', 'utf8') } catch (e) { return { ok: false, text: `写停止标记失败:${e.message}` } }
            try { writeFileSync(WATCH_STOP, 'stop', 'utf8') } catch {}
            try { writeFileSync(EV_STOP, 'stop', 'utf8') } catch {}
            return { ok: true, text: '已写停止标记:正在跑的 batch 会在下一步前停下,正在跑的 watch / ev 会尽快终止;没有在跑时,标记会在下次开始时清掉。' }
          }

          case 'ev': {
            // 元素属性变化事件:订阅 UIA PropertyChanged,系统推送,第一个命中即回。
            // 与 watch 的区别:watch 每秒轮询一次 read;ev 阻塞在 C# 等事件,命中/超时只回一行文字。
            if (!a.window || !a.ref) return { ok: false, text: 'ev 需要 window + ref(先 tree 拿控件编号)。' }
            if (a.desktop) return { ok: false, text: 'ev 暂只支持当前桌面(隐藏桌面里没有需要盯的可见窗口)。' }
            const timeoutSec = Math.min(600, Math.max(5, Number(a.timeoutSeconds) || 300))
            const evStop = EV_STOP
            try { unlinkSync(evStop) } catch {}
            // ev 占住 worker 直到返回,worker 超时要大于内部等待,留清理余量
            const wk = getActWorker()
            let r
            r = await wk.run({ action: 'ev', window: a.window, ref: a.ref, props: a.props, timeoutMs: timeoutSec * 1000, stopFile: evStop }, timeoutSec * 1000 + 8000)
            try { unlinkSync(evStop) } catch {}
            if (!r.ok) return { ok: false, text: r.error }
            if (r.hit) return { ok: true, text: `【ev 命中】控件「${r.control || a.ref}」的 ${r.prop} 变化:\n订阅时:${String(r.from || '').slice(0, 400)}\n现在:${String(r.to || '').slice(0, 400)}` }
            if (r.stopped) return { ok: true, text: `【ev 终止】收到停止标记。订阅时:${String(r.from && r.from.Value !== undefined ? r.from.Value : '(见 from)').slice(0, 200)}` }
            return { ok: true, text: `【ev 超时】${timeoutSec} 秒内属性未变化。订阅时:${Object.entries(r.from || {}).map(([k, v]) => `${k}=${v}`).join('; ').slice(0, 400)}\n(若本机 UIA 不转发元素属性事件,可能一直超时——改用 watch 轮询同样能盯到变化)` }
          }

          default:
            return { ok: false, text: `未知动作「${a.action}」。` }
        }
          })()
          __r = __r2
          } finally { sbBusy = false }
          const __soft = __r && __r.ok === false && /确认|授权|用前先问|还没确认/.test(String(__r.text || ''))
          if (__r && __r.ok === true) failCount.set(__failKey, 0)
          else if (__r && __r.ok === false && !__soft) failCount.set(__failKey, (failCount.get(__failKey) || 0) + 1)
          return __r
      },
    })
  // 概览面板的 HTTP 路由:仅回环访问,给 client 半侧读版本与状态
  root.inject(['webServer'], (webCtx) => {
    const web = webCtx.webServer || webCtx
    if (!web || typeof web.register !== 'function') return
    const localOnly = (req) => {
      const addr = (req.socket && req.socket.remoteAddress) || ''
      return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1'
    }
    const json = (res, code, obj) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(obj)) }
    const readBody = (req) => new Promise((resolve) => {
      let b = ''
      req.on('data', (c) => { b += c; if (b.length > 65536) req.destroy() })
      req.on('end', () => resolve(b)); req.on('error', () => resolve(''))
    })
    // 注意要用 webCtx.effect 挂生命周期(裸 effect 未定义,一执行就 ReferenceError,
    // 面板的 status 路由从来没注册上过——0.12.8 修)
    webCtx.effect?.(() => {
      web.register({ kind: 'exact', path: '/dsh-desktop-suite/status', handler: (req, res) => {
        if (!localOnly(req)) return json(res, 403, { ok: false, error: 'forbidden' })
        json(res, 200, { ok: true, version: VERSION, worker: true })
      } })
    })
  })
  })
}
