// dsh-desktop-suite - Web (client) half.
// 盯课看板:状态轮询 / 一键启动 / 一键终止。样式随 DSH 暗色主题。

window.__ModuleLoader__.load({
  id: 'dsh-desktop-suite',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const useState = React.useState
    const useEffect = React.useEffect

    const NS = 'dsh-desktop-suite'
    const BASE = '/dsh-desktop-suite'
    const ACCENT = '#8ee7f5'
    const CARD = '#10141d'
    const CARD2 = '#0b0e14'
    const BORDER = '#232a36'

    const NavIcon = () => h('svg', { width: 18, height: 18, viewBox: '0 0 32 32' },
      h('circle', { cx: 16, cy: 16, r: 14, fill: '#0b0e14', stroke: '#8ee7f5', 'stroke-width': 1.5 }),
      h('ellipse', { cx: 16, cy: 13, rx: 7, ry: 4.5, fill: 'none', stroke: '#e8eef5', 'stroke-width': 1.6, transform: 'rotate(-12 16 13)' }),
      h('path', { d: 'M13 17 C 15 21, 17 24, 19 28', fill: 'none', stroke: '#e8eef5', 'stroke-width': 1.4, 'stroke-linecap': 'round' }))

    const styles = {
      wrap: { padding: 18, fontFamily: 'inherit', color: '#dbe4f0' },
      title: { fontSize: 20, fontWeight: 700, margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 10 },
      subtitle: { fontSize: 13, color: '#7d8a9c', margin: '0 0 18px' },
      badge: { fontSize: 12, padding: '3px 10px', borderRadius: 999, border: '1px solid ' + BORDER },
      badgeOn: { background: 'rgba(142,231,245,.12)', color: ACCENT, borderColor: 'rgba(142,231,245,.4)' },
      card: { background: CARD, border: '1px solid ' + BORDER, borderRadius: 12, padding: 16, marginBottom: 14 },
      cardTitle: { fontSize: 14, fontWeight: 700, margin: '0 0 10px', color: '#cfe0ee' },
      label: { display: 'block', fontSize: 12, color: '#8b98a8', margin: '10px 0 4px' },
      input: { width: '100%', boxSizing: 'border-box', background: CARD2, border: '1px solid ' + BORDER, borderRadius: 8, padding: '8px 10px', color: '#dbe4f0', fontSize: 13 },
      btn: { border: 'none', borderRadius: 8, padding: '9px 18px', fontSize: 13, fontWeight: 700, cursor: 'pointer', marginRight: 8 },
      btnStart: { background: ACCENT, color: '#06222a' },
      btnStop: { background: '#3a1420', color: '#ff7d92', border: '1px solid #5c2030' },
      stat: { display: 'flex', gap: 18, margin: '10px 0' },
      statItem: { fontSize: 12, color: '#8b98a8' },
      statVal: { fontSize: 20, fontWeight: 700, color: '#dbe4f0' },
      log: { background: CARD2, border: '1px solid ' + BORDER, borderRadius: 8, padding: 10, fontSize: 12, color: '#9fb0c2', whiteSpace: 'pre-wrap', maxHeight: 160, overflow: 'auto', margin: 0 },
      note: { fontSize: 12, color: '#66717f', lineHeight: 1.7 },
    }

    function App() {
      const [st, setSt] = useState({ running: false, rounds: 0, nextClicks: 0, resumeClicks: 0, lastText: '', window: '' })
      const [win, setWin] = useState('')
      const [words, setWords] = useState('下一节,下一集,继续学习')
      const [minutes, setMinutes] = useState('45')
      const [busy, setBusy] = useState(false)
      const [msg, setMsg] = useState('')

      const refresh = async () => {
        try {
          const r = await fetch(BASE + '/status')
          if (r.ok) setSt(await r.json())
        } catch (e) { /* 面板重开时会自动重试 */ }
      }
      useEffect(() => { refresh(); const t = setInterval(refresh, 2000); return () => clearInterval(t) }, [])

      const start = async () => {
        setBusy(true); setMsg('')
        try {
          const r = await fetch(BASE + '/course/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ window: win, nextWords: words.split(/[,，]/).map((s) => s.trim()).filter(Boolean), maxMinutes: Number(minutes) || 45 }) })
          const d = await r.json().catch(() => ({}))
          setMsg(d.text || (d.ok ? '盯课已启动' : d.error || '启动失败'))
          await refresh()
        } catch (e) { setMsg('启动失败:' + e.message) }
        setBusy(false)
      }
      const stop = async () => {
        setBusy(true); setMsg('')
        try {
          const r = await fetch(BASE + '/course/stop', { method: 'POST' })
          const d = await r.json().catch(() => ({}))
          setMsg(d.text || '已发出终止标记')
          await refresh()
        } catch (e) { setMsg('终止失败:' + e.message) }
        setBusy(false)
      }

      return h('div', { style: styles.wrap },
        h('h1', { style: styles.title }, '桌面控制 · 盯课看板',
          h('span', { style: Object.assign({}, styles.badge, st.running ? styles.badgeOn : {}) }, st.running ? '盯课运行中' : '空闲')),
        h('p', { style: styles.subtitle }, '轮询截图 + OCR 判断播放状态,自动恢复播放、按词表切下一节,弹题即停。'),

        h('div', { style: styles.card },
          h('h3', { style: styles.cardTitle }, '发起盯课'),
          h('label', { style: styles.label }, '网课播放器窗口标题(子串)'),
          h('input', { style: styles.input, value: win, onChange: (e) => setWin(e.target.value), placeholder: '如:继续教育学习平台' }),
          h('label', { style: styles.label }, '切下一节的按钮文字(逗号分隔)'),
          h('input', { style: styles.input, value: words, onChange: (e) => setWords(e.target.value) }),
          h('label', { style: styles.label }, '盯课时长上限(分钟)'),
          h('input', { style: styles.input, value: minutes, onChange: (e) => setMinutes(e.target.value) }),
          h('div', { style: { marginTop: 14 } },
            h('button', { style: Object.assign({}, styles.btn, styles.btnStart), disabled: busy || st.running, onClick: start }, st.running ? '盯课运行中' : '开始盯课'),
            h('button', { style: Object.assign({}, styles.btn, styles.btnStop), disabled: busy || !st.running, onClick: stop }, '终止盯课')),
          msg ? h('div', { style: { fontSize: 12, color: ACCENT, marginTop: 8 } }, msg) : null),

        h('div', { style: styles.card },
          h('h3', { style: styles.cardTitle }, '运行状态'),
          h('div', { style: styles.stat },
            h('div', null, h('div', { style: styles.statVal }, String(st.rounds || 0)), h('div', { style: styles.statItem }, '轮数')),
            h('div', null, h('div', { style: styles.statVal }, String(st.nextClicks || 0)), h('div', { style: styles.statItem }, '切节')),
            h('div', null, h('div', { style: styles.statVal }, String(st.resumeClicks || 0)), h('div', { style: styles.statItem }, '恢复播放'))),
          h('pre', { style: styles.log }, st.lastText || '暂无屏幕文字')),

        h('p', { style: styles.note },
          '盯课期间窗口最小化也能截到(PrintWindow)。安全边界:不提交、不下单、不答题,弹题即停交还给人。终止按钮写入停止标记,循环几秒内优雅退出。',
          h('br'), '开源:', h('a', { href: 'https://github.com/jiuchen2026/web-automation-kit', target: '_blank', rel: 'noopener', style: { color: ACCENT } }, 'web-automation-kit'), ' / 插件仓库见 npm 页。'))
    }

    return {
      apply(ctx) {
        ctx.slots.inject('sidebar.panellist', function () {
          return ctx.slots.register({ name: 'sidebar.panellist', id: 'desktop-suite-course', order: 40, label: '桌面控制' }, NavIcon)
        })
        ctx.slots.inject('main', function () {
          return ctx.slots.register({ name: 'main', key: 'desktop-suite-course' }, App)
        })
      },
    }
  },
})
