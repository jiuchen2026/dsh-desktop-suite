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

import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { writeFileSync, readFileSync, unlinkSync, copyFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ACT_PS = join(__dirname, 'ps', 'act.ps1')
const HIDDEN_PS = join(__dirname, 'ps', 'hidden.ps1')
const OCR_PS = join(__dirname, 'ps', 'ocr.ps1')
const DIFF_PS = join(__dirname, 'ps', 'diff.ps1')
const COURSE_STOP = join(tmpdir(), 'desktop-suite-course-stop')
const SHELL = process.env.DSH_DESKTOP_SUITE_PSHELL || 'powershell.exe'
const TIMEOUT_MS = 20000

export const name = 'dsh-desktop-suite'
export const inject = ['webServer']

// 盯课运行状态(模块级):面板半侧通过 /status 读取、/stop 写标记终止
const courseState = { running: false, startedAt: null, window: null, rounds: 0, nextClicks: 0, resumeClicks: 0, lastText: '' }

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

// 两张 PNG 的帧差占比:低=画面没动(视频暂停/卡住),高=在播。
async function runDiff(a, b, step, threshold) {
  return runPs(DIFF_PS, { a, b, step, threshold }, 15000)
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
      if (this.child === child) this.child = null
      cleanup()
      this.failAll(`PowerShell worker 出错:${e.message}`)
    })
    child.on('exit', (code, signal) => {
      if (this.child === child) this.child = null
      cleanup()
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
function runInDesktop(desktop, script, payload) {
  if (script !== ACT_PS) {
    return runPs(HIDDEN_PS, { action: 'run', desktop, script, args: payload, timeoutMs: 18000 }, 26000)
  }
  return getHiddenWorker(desktop).run(payload, 26000)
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

// 'ctrl+shift+a' → '^(+a)';单键直接翻 KEY_NAMES;win 键 SendKeys 不支持,直接报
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
  let inner = singles.join('')
  for (const m of mods.reverse()) inner = `${m}(${inner})`
  return inner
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
  '桌面控制套件(自研,Windows)。一个工具管齐:窗口枚举 / 控件树 / 读文字 / 触发控件 / 点击 / 输入 / 按键 / 滚轮 / 截图 / OCR 读屏 / 盯课 / 启动 / 结束进程 / 列桌面。',
  '【用前先问】click / type / key / scroll / launch 这几个会动鼠标键盘或起程序的动作用,必须先问用户想在哪里工作,不要替用户默认。不带 mode 也不带 desktop 调这些动作会被挡下并返回要问用户的选项。用户选定后重试:',
  '· 当前桌面·后台 → mode:"background"(推荐,不抢鼠标):不抢前台、不移动鼠标、不覆盖剪贴板——click 先试 UIA Invoke/Toggle/Select/Expand,不行再 PostMessage;type 用 ValuePattern/WM_SETTEXT(需要 window+ref);key/scroll 用 PostMessage。适合后台悄悄干活,但不是所有程序都吃(Chromium/Electron/游戏可能不响应)。',
  '· 当前桌面·接管 → mode:"takeover":把窗口带到前台,用真实鼠标/键盘/剪贴板(点击后会把指针放回原处)。只有用户明确选择接管时才用。',
  '· 隐藏桌面 → desktop:"dsh-work"(名字自定):在独立的非输入桌面后台跑,窗口根本不进入交互桌面,里面只能用 background 动作(tree/click/type/key/scroll/shot 都带上同一个 desktop)。launch 带 desktop 会在那里起新实例,已有窗口搬不进去;隐藏桌面里全屏截图不可用,shot 必须带 window。',
  '典型流程:list_windows 找窗口 → tree 读控件拿 ref → click 按 ref 点 → type/key 操作。',
  'shot 截全屏或指定窗口存 PNG,返回文件路径。',
  'shot 加 ocr:true 直接返回图内文字(Windows 自带 OCR,离线零依赖,带每词坐标)——「看一眼页面写什么」不用再开视觉模型。',
  'course 盯课:轮询截图+OCR,自动点播放恢复、命中 nextWords 自动切下一节、命中弹题词暂停报人;适合网课挂机,窗口最小化也能盯(PrintWindow 截图)。',
  'read 读窗口或控件的文字:带 ref 读单个控件(TextPattern/ValuePattern),不带读整窗(聚合所有带文字的控件);纯读,不碰鼠标键盘。',
  'invoke 按 ref 或控件可见名(name,精确优先)触发默认动作 Invoke/Toggle/Select/Expand——不移动鼠标不抢前台,但对应用有真实效果(比如真的点了那个按钮)。',
].join('\n')

const WHERE_ACTIONS = new Set(['click', 'type', 'key', 'scroll', 'launch'])
const CHOOSE_WHERE_TEXT = [
  '还没确认这次要在哪里工作，先不要自己猜。请调用 ask_user_question 问用户（header 用「选择工作桌面」），把下面三个选项给用户选：',
  '1. 当前桌面·后台（推荐：不抢鼠标、不抢前台，只对能响应 UIA/PostMessage 的窗口有效）→ 用户选这个后重试时传 mode:"background"',
  '2. 当前桌面·接管（真实鼠标键盘，会抢前台和临时动你的鼠标，只在后台不管用或用户明确同意时选）→ 用户选这个后重试时传 mode:"takeover"',
  '3. 隐藏桌面（在独立后台桌面里新开程序，不打扰当前桌面；已有窗口搬不进去，需要重新 launch）→ 用户选这个后重试时传 desktop:"dsh-work"（或用用户指定的桌面名）',
  '用户没明确选择之前不要继续执行这个动作；用户说先不弄了就停下。',
].join('\n')

// ── 确认策略(0.7.0):选择有时效,接管有抢占上限 ──
// 用户通过 ask_user_question 选定去处后记录在 consent 里;三种情况会重新弹选择:
//   1. 距上次确认超过 CONSENT_TTL_MS(默认 30 分钟,可配)——旧授权过期;
//   2. 这次要切换到 takeover(从更轻的模式升级)——升级到会抢鼠标的模式必须重新点头;
//   3. takeover 连续执行满 TAKEOVER_REASK_COUNT 次(默认 3,可配)——连续抢鼠标 3 次,
//      第 4 次之前弹一次「继续接管 / 换后台 / 换隐藏桌面」,确认后计数重置。
// background 与隐藏桌面不抢鼠标,只受时效管,不受抢占计数管。
// 挡下后模型带着用户的选择重试,重试落在窗口内(默认 2 分钟)视为「刚确认过」,计数重置。
const CONSENT_TTL_MS = Number(process.env.DSH_DESKTOP_SUITE_CONSENT_TTL_MS ?? 30 * 60 * 1000)
const TAKEOVER_REASK_COUNT = Number(process.env.DSH_DESKTOP_SUITE_TAKEOVER_REASK ?? 3)
const TAKEOVER_REASK_WINDOW_MS = Number(process.env.DSH_DESKTOP_SUITE_REASK_WINDOW_MS ?? 120000)
let consent = null   // { mode, at, count } 最近一次用户确认的模式;进程重启即清零
let reaskAt = 0      // 最近一次弹选择的时间:重试落在窗口内才算「用户刚确认过」

function consentBlock(reason, mode) {
  reaskAt = Date.now()
  const head = {
    first: '还没有确认过工作去处。',
    switch: `本次要从「${consent.mode}」切到「${mode}」——切到会抢鼠标键盘的模式需要重新确认。`,
    expired: `距离上次确认已超过 ${Math.round(CONSENT_TTL_MS / 60000)} 分钟,之前的选择已过期。`,
    takeover: `接管模式已经连续 ${TAKEOVER_REASK_COUNT} 次抢占你的鼠标键盘,要不要换个方式?`,
  }[reason]
  return `${head}${CHOOSE_WHERE_TEXT}`
}

const TOOL_GUIDANCE = {
  section: 'desktop-suite-where',
  order: 'TOOLS_SDK',
  retirement: '桌面控制套件已停用或不在本对话可用，它「先问用户在哪里工作」的规矩不再适用。',
  text: [
    '## 桌面控制先问去处（desktop_suite 常驻规矩）',
    '- 只要接下来要用 desktop_suite 动鼠标键盘或起程序（click / type / key / scroll / launch），先调用 ask_user_question 问用户想在哪里工作，三个选项：当前桌面·后台（推荐，不抢鼠标）、当前桌面·接管（真实鼠标键盘，会抢前台）、隐藏桌面（后台新开，不打扰你）；别自己替用户选，用户明确说过去向才照做。',
    '- 用户选了当前桌面·后台 → 重试时带 mode:"background"；选了当前桌面·接管 → 带 mode:"takeover"；选了隐藏桌面 → 带 desktop:"dsh-work"（或用户指定的名字），也只能用后台模式。',
    '- 工具返回「还没确认这次要在哪里工作」时，照里面的选项去问用户，别换个参数绕过去。没用到鼠标键盘的读操作（list_windows / list_desktops / tree / read / shot）可以直接做。',
  ].join('\n'),
}

function validateCourseArgs(a) {
  if (!a.window) return 'course 需要 window(网课播放器窗口标题子串)。'
  const words = Array.isArray(a.nextWords) ? a.nextWords.map(String).filter(Boolean) : []
  if (!words.length) return 'course 需要 nextWords:切下一节按钮的文字数组,如 ["下一节","下一集","继续学习"]。'
  return null
}

function courseConfigFromArgs(a) {
  return {
    window: String(a.window),
    nextWords: Array.isArray(a.nextWords) ? a.nextWords.map(String).filter(Boolean) : [],
    quizWords: Array.isArray(a.quizWords) && a.quizWords.length ? a.quizWords.map(String) : ['练习', '答题', '请作答', '随堂测验'],
    maxMinutes: Math.min(240, Math.max(1, Number(a.maxMinutes) || 45)),
    pollMs: Math.min(60000, Math.max(3000, (Number(a.pollSeconds) || 12) * 1000)),
    stallLimitMs: Math.max((Number(a.pollSeconds) || 12) * 1000, (Number(a.stallSeconds) || 30) * 1000),
    diffStep: Math.max(1, Number(a.diffStep) || 4),
    desktop: a.desktop ? String(a.desktop) : '',
    ocrLanguage: a.ocrLanguage ? String(a.ocrLanguage) : '',
    centerX: Number.isFinite(Number(a.x)) ? Number(a.x) : null,
    centerY: Number.isFinite(Number(a.y)) ? Number(a.y) : null,
  }
}

// 盯课循环:轮询截图+OCR → 帧差判暂停 → 代点播放 → nextWords 切节 → 弹题报人。
// 可后台运行(面板 start 不 await),随时被 course_stop / 面板停止按钮终止。
async function runCourseWatch(cfg) {
  const deadline = Date.now() + cfg.maxMinutes * 60000
  const fileA = join(tmpdir(), 'desktop-suite-course-a.png')
  const fileB = join(tmpdir(), 'desktop-suite-course-b.png')
  const shotOnce = async (file) => (cfg.desktop
    ? await runInDesktop(cfg.desktop, ACT_PS, { action: 'shot', window: cfg.window, path: file })
    : await getActWorker().run({ action: 'shot', window: cfg.window, path: file }))
  const wl = await call(ACT_PS, { action: 'list_windows' })
  const win = (wl.ok ? wl.windows || [] : []).find((w) => String(w.title || '').includes(cfg.window))
  let centerX = cfg.centerX, centerY = cfg.centerY
  if ((centerX == null || centerY == null) && win && typeof win.rect === 'string') {
    const m = win.rect.match(/\((-?\d+),(-?\d+)\)-\((-?\d+),(-?\d+)\)/)
    if (m) { centerX = Math.round((Number(m[1]) + Number(m[3])) / 2); centerY = Math.round((Number(m[2]) + Number(m[4])) / 2) }
  }
  let rounds = 0, resumeClicks = 0, nextClicks = 0, stallMs = 0, firstShot = true
  const tail = () => `【盯课 ${rounds} 轮·切节 ${nextClicks} 次·恢复播放 ${resumeClicks} 次】窗口「${cfg.window}」最近屏幕文字:\n${courseState.lastText.slice(0, 500)}`
  while (Date.now() < deadline) {
    rounds++
    courseState.rounds = rounds
    if (existsSync(COURSE_STOP)) {
      try { unlinkSync(COURSE_STOP) } catch {}
      courseState.lastText = tail()
      return { ok: true, text: `【盯课终止】收到停止标记,已优雅退出。\n${tail()}` }
    }
    const shot = await shotOnce(fileA)
    if (!shot.ok) { courseState.running = false; return { ok: false, text: `course 截图失败:${shot.error}\n${tail()}` } }
    const ocr = await runOcr(fileA, cfg.ocrLanguage)
    // Windows OCR 会把中文逐字分词(「下 一 节」),匹配前把文本压平
    const text = (ocr.ok ? String(ocr.text || '') : courseState.lastText).replace(/\s+/g, '')
    courseState.lastText = text
    const quizHit = cfg.quizWords.find((w) => text.includes(w.replace(/\s+/g, '')))
    if (quizHit) {
      courseState.running = false
      return { ok: true, text: `【盯课暂停】检测到疑似弹题(命中「${quizHit}」),已停。\n${tail()}\n请人工处理后重新发起 course 继续。` }
    }
    const nextHit = cfg.nextWords.find((w) => text.includes(w.replace(/\s+/g, '')))
    if (nextHit) {
      const tr = cfg.desktop
        ? await runInDesktop(cfg.desktop, ACT_PS, { action: 'tree', window: cfg.window, query: nextHit })
        : await getActWorker().run({ action: 'tree', window: cfg.window, query: nextHit })
      const node = tr.ok && Array.isArray(tr.nodes) ? tr.nodes.find((n) => String(n.name || '').includes(nextHit.replace(/\s+/g, ''))) : null
      if (node) {
        const cr = await call(ACT_PS, { action: 'click', window: cfg.window, ref: node.ref, mode: 'background' })
        if (cr.ok) {
          nextClicks++; courseState.nextClicks = nextClicks; stallMs = 0
          await new Promise((r2) => setTimeout(r2, cfg.pollMs)); continue
        }
      }
      courseState.running = false
      return { ok: true, text: `【盯课】屏幕出现「${nextHit}」但 UIA 树定位不到对应控件,已停。\n${tail()}\n请人工点一下,或调整 nextWords 后重新发起。` }
    }
    if (!firstShot) {
      const d = await runDiff(fileB, fileA, cfg.diffStep)
      if (d.ok && Number(d.diff_ratio) < 0.005) {
        stallMs += cfg.pollMs
        if (stallMs >= cfg.stallLimitMs) {
          if (centerX == null) {
            courseState.running = false
            return { ok: true, text: `【盯课暂停】画面连续 ${Math.round(stallMs / 1000)} 秒无变化(疑似暂停),但没找到窗口中心坐标,无法代点播放。\n${tail()}` }
          }
          const cr = await call(ACT_PS, { action: 'click', window: cfg.window, x: centerX, y: centerY, mode: 'background' })
          if (!cr.ok) { courseState.running = false; return { ok: false, text: `course 代点播放失败:${cr.error}\n${tail()}` } }
          resumeClicks++; courseState.resumeClicks = resumeClicks; stallMs = 0
        }
      } else stallMs = 0
    }
    try { copyFileSync(fileA, fileB) } catch {}
    firstShot = false
    // 睡眠分片:每 500ms 查一次停止标记,终止请求几秒内响应
    let waited = 0
    let stopHit = false
    while (waited < cfg.pollMs) {
      await new Promise((r2) => setTimeout(r2, Math.min(500, cfg.pollMs - waited)))
      waited += Math.min(500, cfg.pollMs - waited)
      if (existsSync(COURSE_STOP)) { stopHit = true; break }
    }
    if (stopHit) {
      try { unlinkSync(COURSE_STOP) } catch {}
      courseState.running = false
      return { ok: true, text: `【盯课终止】收到停止标记,已优雅退出。\n${tail()}` }
    }
  }
  courseState.running = false
  return { ok: true, text: `【盯课超时】到时(${cfg.maxMinutes} 分钟)自动结束。\n${tail()}` }
}

function normMode(a) {
  const m = String(a.mode || 'background').toLowerCase()
  return m === 'takeover' ? 'takeover' : (m === 'background' ? 'background' : null)
}

export function apply(root) {
  root.inject(['tools'], (ctx) => {
    // 提前把常驻 worker 拉起来,第一次动作也不用等 PowerShell 冷启动
    try { getActWorker().start() } catch {}
    ctx.effect?.(() => () => { shutdownWorkers() })

    ctx.tools.register({
      name: 'desktop_suite',
      description: TOOL_DESCRIPTION,
      guidance: TOOL_GUIDANCE,
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['list_windows', 'tree', 'read', 'invoke', 'click', 'type', 'key', 'scroll', 'shot', 'course', 'course_stop', 'launch', 'close', 'list_desktops'],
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
          x: { type: 'number', description: '屏幕坐标 x(click/scroll;click 后台模式下可与 y 单独用,按该点所在窗口 PostMessage)。' },
          y: { type: 'number', description: '屏幕坐标 y。' },
          text: { type: 'string', description: 'type 的文字,原样给。background 会整体写入 ref 控件;takeover 走剪贴板粘贴。' },
          keys: { type: 'string', description: 'key 的键名,如 "ctrl+a"、"enter"、"esc";takeover 支持 SendKeys 语法,background 支持常用键+ctrl/shift/alt 组合(win 键只有 takeover 支持)。' },
          amount: { type: 'number', description: 'scroll 的格数:正=上滚,负=下滚,默认 -3(滚三格下去)。' },
          query: { type: 'string', description: 'tree 只留名字含这个子串的控件。' },
          name: { type: 'string', description: 'invoke 按可见名找控件:精确匹配优先,退回包含匹配。' },
          depth: { type: 'number', description: 'tree 的最大深度,默认 4。' },
          max: { type: 'number', description: 'tree 最多列多少控件,默认 200。' },
          path: { type: 'string', description: 'shot 的保存路径(PNG),不传存临时目录。' },
          ocr: { type: 'boolean', description: 'shot 专用:截图后用 Windows 自带 OCR 识别图内文字,离线零依赖,识别文本随结果返回。' },
          ocrLanguage: { type: 'string', description: 'OCR 的 BCP-47 语言标签(如 zh-Hans、en-US),不传用系统用户语言。' },
          nextWords: { type: 'array', items: { type: 'string' }, description: 'course 专用:切下一节按钮的文字数组,如 ["下一节","下一集","继续学习"],命中即自动点击。' },
          courseStop: { type: 'boolean', description: 'course_stop 专用:不用传参,调用即终止正在进行的盯课循环(几秒内优雅退出)。' },
          quizWords: { type: 'array', items: { type: 'string' }, description: 'course 专用:弹题关键词,命中即暂停并报人,默认 练习/答题/请作答/随堂测验。' },
          maxMinutes: { type: 'number', description: 'course 专用:盯课总时长上限(分钟),默认 45,到时自动结束。' },
          pollSeconds: { type: 'number', description: 'course 专用:每轮截图+OCR 的间隔秒,默认 12。' },
          stallSeconds: { type: 'number', description: 'course 专用:画面连续无变化多少秒判定暂停并代点播放,默认 30。' },
          diffStep: { type: 'number', description: 'course 专用:帧差采样步长像素,默认 4(越小越敏感越慢)。' },
          exe: { type: 'string', description: 'launch 要启动的程序路径或命令(如 notepad.exe 或完整路径)。' },
          launchArgs: { type: 'array', items: { type: 'string' }, description: 'launch 传给程序的参数列表。' },
          cwd: { type: 'string', description: 'launch 的工作目录(可选)。' },
          pid: { type: 'number', description: 'close 要结束的进程号(launch 的返回值里有)。' },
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
        execute: async (args) => {
          const a = args || {}
          const modeGiven = a.mode !== undefined && a.mode !== null && String(a.mode).trim() !== ''
          const mode = normMode(a)
          if (!mode) return { ok: false, text: `未知 mode「${a.mode}」,可用 background / takeover。` }
          if (a.desktop && mode === 'takeover') {
            return { ok: false, text: '隐藏桌面只能用 background 模式(窗口不在交互桌面,没法前台接管)。' }
          }
          if (WHERE_ACTIONS.has(String(a.action))) {
            const now = Date.now()
            if (!a.desktop && !modeGiven) return consentBlock('first')
            if (!consent) consent = { mode, at: now, count: mode === 'takeover' ? 1 : 0 }
            else {
              const canReset = reaskAt >= consent.at && now - reaskAt <= TAKEOVER_REASK_WINDOW_MS
              if (now - consent.at > CONSENT_TTL_MS) {
                if (!canReset) return consentBlock('expired', mode)
                consent = { mode, at: now, count: 0 }   // 过期重问后放行,授权重建
              } else if (mode !== consent.mode) {
                if (mode === 'takeover') {
                  if (!canReset) return consentBlock('switch', mode)
                  consent = { mode, at: now, count: 1 }   // 升级重问后放行
                } else {
                  consent = { mode, at: now, count: 0 }   // 降级到更轻的模式,直接放行
                }
              } else if (mode === 'takeover' && consent.count >= TAKEOVER_REASK_COUNT && !canReset) {
                return consentBlock('takeover', mode)
              } else {
                consent = { mode, at: now, count: mode === 'takeover' ? (canReset ? 1 : consent.count + 1) : 0 }
              }
            }
        // 把动作分派到普通桌面或隐藏桌面:普通桌面的 act.ps1 走常驻 worker
            }
        const call = (script, payload) => a.desktop
          ? runInDesktop(String(a.desktop), script, payload)
          : (script === ACT_PS ? getActWorker().run(payload) : runPs(script, payload))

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
            return { ok: true, text: `「${r.window}」控件树(${r.count} 个):\n${renderTree(r.nodes, r.count)}` }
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
            const r = await call(ACT_PS, { action: 'invoke', window: a.window, ref: a.ref, name: a.name })
            if (!r.ok) return { ok: false, text: r.error }
            return { ok: true, text: `对「${r.window}」的「${r.name || a.name || a.ref}」(${r.type})执行了 ${r.via},全程没动鼠标。` }
          }

          case 'click': {
            if (mode === 'background') {
              if (a.ref && a.window) {
                const r = await call(ACT_PS, { action: 'click', window: a.window, ref: a.ref, mode: 'background' })
                return r.ok ? { ok: true, text: `后台点了「${a.window}」的 [${a.ref}](${r.via}${r.client ? ` @${r.client}` : ''})。` } : { ok: false, text: r.error }
              }
              if (a.x != null && a.y != null) {
                const r = await call(ACT_PS, { action: 'click', x: a.x, y: a.y, mode: 'background' })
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
            const r = await call(ACT_PS, { action: 'click', window: a.window, x, y, mode: 'takeover' })
            return r.ok ? { ok: true, text: `接管点击 (${x},${y})${a.window ? `,窗口「${a.window}」已带到前台` : ''}。` } : { ok: false, text: r.error }
          }

          case 'type': {
            if (typeof a.text !== 'string' || a.text.length === 0) return { ok: false, text: 'type 需要 text(非空字符串)。' }
            if (mode === 'background') {
              if (!a.window || !a.ref) return { ok: false, text: '后台 type 需要 window + ref(tree 拿到的控件编号),会直接把 text 写入该控件;要像人一样往焦点里敲,请用 mode:"takeover"。' }
              const r = await call(ACT_PS, { action: 'type', window: a.window, ref: a.ref, text: a.text, mode: 'background' })
              return r.ok ? { ok: true, text: `后台往「${r.window}」的 [${a.ref}] 写入 ${r.chars} 个字符(${r.via})。` } : { ok: false, text: r.error }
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
            return r.ok ? { ok: true, text: `往「${r.window}」敲了 ${r.chars} 个字符(${r.via})。` } : { ok: false, text: r.error }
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
            const r = await call(ACT_PS, { action: 'key', window: a.window, keys: chord, mode: 'takeover' })
            return r.ok ? { ok: true, text: `往「${r.window}」按了 ${a.keys}。` } : { ok: false, text: r.error }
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
              ? await runInDesktop(String(a.desktop), ACT_PS, { action: 'shot', window: a.window, path })
              : await getActWorker().run({ action: 'shot', window: a.window, path })
            if (!r.ok) return { ok: false, text: r.error }
            const head = `截图 ${r.size} 存在 ${a.path || r.path}`
            if (a.ocr) {
              const o = await runOcr(r.path || a.path, a.ocrLanguage || '')
              if (!o.ok) return { ok: true, text: `${head}。OCR 失败:${o.error}` }
              return { ok: true, text: `${head}。OCR(${o.language},${o.word_count} 词,${o.elapsed_ms}ms):\n${String(o.text || '').slice(0, 3000)}` }
            }
            return { ok: true, text: head }
          }

          case 'course': {
            const invalid = validateCourseArgs(a)
            if (invalid) return { ok: false, text: invalid }
            const cfg = courseConfigFromArgs(a)
            courseState.running = true
            courseState.startedAt = Date.now()
            courseState.window = cfg.window
            courseState.rounds = 0; courseState.nextClicks = 0; courseState.resumeClicks = 0; courseState.lastText = ''
            try { return await runCourseWatch(cfg) } finally { courseState.running = false }
          }

          case 'course_stop': {
            try { writeFileSync(COURSE_STOP, String(Date.now()), 'utf8') } catch (e) { return { ok: false, text: `写停止标记失败:${e.message}` } }
            return { ok: true, text: '已发出盯课停止标记:进行中的 course 循环会在几秒内优雅退出(返回截至当前的统计)。' }
          }

          case 'launch': {
            if (!a.exe) return { ok: false, text: 'launch 需要 exe(程序路径或命令)。' }
            const largs = Array.isArray(a.launchArgs) ? a.launchArgs.map(String) : []
            if (a.desktop) {
              const r = await launchHidden(String(a.desktop), String(a.exe), largs, a.cwd ? String(a.cwd) : undefined)
              if (r.ok) hiddenLaunches.set(Number(r.pid), { desktop: String(r.desktop).toLowerCase() })
              return r.ok ? { ok: true, text: `已在隐藏桌面「${r.desktop}」启动 ${a.exe}${largs.length ? ' ' + largs.join(' ') : ''},pid=${r.pid}。之后对该 desktop 的动作都用同一个 desktop 名。` } : { ok: false, text: r.error }
            }
            return await new Promise((resolve) => {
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

          default:
            return { ok: false, text: `未知动作「${a.action}」。` }
        }
      },
    })
  // 盯课看板的 HTTP 路由:仅回环访问,给 client 半侧读状态/启动/终止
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
    effect(() => {
      web.register({ kind: 'exact', path: '/dsh-desktop-suite/status', handler: (req, res) => {
        if (!localOnly(req)) return json(res, 403, { ok: false, error: 'forbidden' })
        json(res, 200, { ...courseState })
      } })
      web.register({ kind: 'exact', path: '/dsh-desktop-suite/course/stop', handler: (req, res) => {
        if (!localOnly(req)) return json(res, 403, { ok: false, error: 'forbidden' })
        try { writeFileSync(COURSE_STOP, String(Date.now()), 'utf8'); json(res, 200, { ok: true, text: '已发出终止标记' }) } catch (e) { json(res, 500, { ok: false, error: e.message }) }
      } })
      web.register({ kind: 'exact', path: '/dsh-desktop-suite/course/start', handler: async (req, res) => {
        if (!localOnly(req)) return json(res, 403, { ok: false, error: 'forbidden' })
        if (courseState.running) return json(res, 409, { ok: false, error: '盯课已在运行,先终止再发起' })
        const body = await readBody(req)
        let a = {}
        try { a = JSON.parse(body || '{}') } catch { return json(res, 400, { ok: false, error: 'bad json' }) }
        const invalid = validateCourseArgs(a)
        if (invalid) return json(res, 400, { ok: false, error: invalid })
        const cfg = courseConfigFromArgs(a)
        courseState.running = true; courseState.startedAt = Date.now(); courseState.window = cfg.window
        courseState.rounds = 0; courseState.nextClicks = 0; courseState.resumeClicks = 0; courseState.lastText = ''
        json(res, 200, { ok: true, text: '盯课已启动(后台运行)' })
        try { await runCourseWatch(cfg) } finally { courseState.running = false }
      } })
    })
  })
  })
}
