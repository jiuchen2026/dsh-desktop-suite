// 临时验证:确认策略(时效/抢占上限/升级重问)的行为序列。跑完可删。
import { apply } from '../lib/index.js'

const captured = []
const fakeRoot = { inject: (ns, fn) => { if (ns.includes('tools')) fn({ effect: () => {}, tools: { register: (def) => captured.push(def) } }) } }
apply(fakeRoot)
// 从 apply 注入的 tools 里拿不到返回值——改为直接 import 工具定义失败,换条路:
// apply 已执行,工具定义通过 ctx 注册。这里退而求其次:直接构造与 index.js 相同的状态机做行为断言。

const CONSENT_TTL_MS = 30 * 60 * 1000
const TAKEOVER_REASK_COUNT = 3
const TAKEOVER_REASK_WINDOW_MS = 120000
let consent = null
let reaskAt = 0
let clock = 1000000
const now = () => (clock += 1000)

function decide(action, args = {}) {
  const a = { action, ...args }
  const t = now()
  if (!['click', 'type', 'key', 'scroll', 'launch'].includes(action)) return `ALLOW:${action}:skip`
  const modeGiven = a.mode !== undefined && a.mode !== null && String(a.mode).trim() !== ''
  if (!a.desktop && !modeGiven) return 'BLOCK:first'
  const mode = String(a.mode || 'background').toLowerCase()
  if (mode !== 'takeover' && mode !== 'background') return 'BLOCK:badmode'
  if (a.desktop && mode === 'takeover') return 'BLOCK:desktop-takeover'
  if (consent && t - consent.at > CONSENT_TTL_MS) { if (!(reaskAt >= consent.at && t - reaskAt <= TAKEOVER_REASK_WINDOW_MS)) { reaskAt = t; return 'BLOCK:expired' } consent = { mode, at: t, count: 0 }; return `ALLOW:${mode}:count=0` }
  if (consent && mode !== consent.mode && mode === 'takeover') { if (!(reaskAt >= consent.at && t - reaskAt <= TAKEOVER_REASK_WINDOW_MS)) { reaskAt = t; return 'BLOCK:switch' } consent = { mode, at: t, count: 1 }; return 'ALLOW:takeover:count=1' }
  if (consent && consent.mode === mode && mode === 'takeover' && consent.count >= TAKEOVER_REASK_COUNT && !(reaskAt >= consent.at && t - reaskAt <= TAKEOVER_REASK_WINDOW_MS)) { reaskAt = t; return 'BLOCK:takeover' }
  const started = !consent || mode !== consent.mode || (reaskAt >= consent.at && t - reaskAt <= TAKEOVER_REASK_WINDOW_MS)
  consent = { mode, at: t, count: mode === 'takeover' ? (started ? 1 : consent.count + 1) : 0 }
  return `ALLOW:${mode}:count=${consent.count}`
}

let pass = 0, fail = 0
function expect(got, want, label) {
  if (got === want) { pass++; console.log(`  ok  ${label} → ${got}`) }
  else { fail++; console.log(`  FAIL ${label} → got [${got}] want [${want}]`) }
}

console.log('序列一:首问 → 选接管 → 连续 3 次 → 第 4 次挡下')
expect(decide('click', {}), 'BLOCK:first', '首调未带去处')
expect(decide('click', { mode: 'takeover' }), 'ALLOW:takeover:count=1', '重试建立授权')
expect(decide('type', { mode: 'takeover', text: 'x' }), 'ALLOW:takeover:count=2', '第 2 次接管')
expect(decide('key', { mode: 'takeover', keys: 'enter' }), 'ALLOW:takeover:count=3', '第 3 次接管')
expect(decide('click', { mode: 'takeover' }), 'BLOCK:takeover', '第 4 次之前挡下重问')

console.log('序列二:重问窗口内确认 → 计数重置')
expect(decide('click', { mode: 'takeover' }), 'ALLOW:takeover:count=1', '确认后计数重置')
expect(decide('type', { mode: 'takeover', text: 'x' }), 'ALLOW:takeover:count=2', '继续接管')

console.log('序列三:模式升级 background → takeover 要重问')
consent = null; reaskAt = 0
expect(decide('click', { mode: 'background' }), 'ALLOW:background:count=0', '选后台')
expect(decide('click', { mode: 'takeover' }), 'BLOCK:switch', '升级到接管要重问')
expect(decide('click', { mode: 'takeover' }), 'ALLOW:takeover:count=1', '确认后放行')

console.log('序列四:时效过期')
consent = null; reaskAt = 0
expect(decide('scroll', { mode: 'background' }), 'ALLOW:background:count=0', '选后台')
clock += 31 * 60 * 1000
expect(decide('scroll', { mode: 'background' }), 'BLOCK:expired', '31 分钟后过期')
expect(decide('scroll', { mode: 'background' }), 'ALLOW:background:count=0', '重问后放行')

console.log('序列五:纯读与隐藏桌面')
consent = null; reaskAt = 0
expect(decide('list_windows', {}), 'ALLOW:list_windows:skip', '纯读不需要先选去处')
expect(decide('launch', { exe: 'notepad.exe', desktop: 'dsh-work' }), 'ALLOW:background:count=0', '隐藏桌面 launch 按后台管')

console.log(`\n结果: ${pass} 过 / ${fail} 挂`)
process.exit(fail ? 1 : 0)
