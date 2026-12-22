// dsh-desktop-suite - Web (client) half.
// 桌面控制概览:版本、能力清单、执行位置规则与 skill 指引。状态与操作以工具为主,面板只做总览。

window.__ModuleLoader__.load({
  id: 'dsh-desktop-suite',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const styles = {
      wrap: { padding: 18, color: '#dbe4f0' },
      title: { fontSize: 20, fontWeight: 700, margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 10 },
      icon: { width: 26, height: 26, borderRadius: 7 },
      subtitle: { fontSize: 13, color: '#7d8a9c', margin: '0 0 18px' },
      card: { background: '#10141d', border: '1px solid #232a36', borderRadius: 12, padding: 16, marginBottom: 14 },
      cardTitle: { fontSize: 14, fontWeight: 700, margin: '0 0 10px', color: '#cfe0ee' },
      note: { fontSize: 12, color: '#8b98a8', lineHeight: 1.8 },
      li: { fontSize: 13, color: '#dbe4f0', lineHeight: 2 },
      accent: { color: '#8ee7f5' },
      badge: { fontSize: 12, padding: '3px 10px', borderRadius: 999, border: '1px solid rgba(142,231,245,.4)', background: 'rgba(142,231,245,.12)', color: '#8ee7f5' },
    }

    const NavIcon = () => h('svg', { width: 18, height: 18, viewBox: '0 0 32 32' },
      h('circle', { cx: 16, cy: 16, r: 14, fill: '#0b0e14', stroke: '#8ee7f5', 'stroke-width': 1.5 }),
      h('ellipse', { cx: 16, cy: 13, rx: 7, ry: 4.5, fill: 'none', stroke: '#e8eef5', 'stroke-width': 1.6, transform: 'rotate(-12 16 13)' }),
      h('path', { d: 'M13 17 C 15 21, 17 24, 19 28', fill: 'none', stroke: '#e8eef5', 'stroke-width': 1.4, 'stroke-linecap': 'round' }))

    const ACTIONS = [
      ['窗口与桌面', 'list_windows / list_desktops / launch / close / 隐藏桌面'],
      ['读与看', 'tree(UIA 控件树) / read(读文字) / shot(截图,可选 OCR 识别图内文字)'],
      ['操作', 'click / type / key / scroll / invoke(触发控件默认动作)'],
      ['进阶', '后台(background) / 接管(takeover) / 隐藏桌面三种执行位置,动鼠标键盘前先问你'],
      ['批量与等变化', 'batch 一次连跑多步 / watch 盯控件文字(最长 1 小时) / ev 盯控件属性(最长 10 分钟)'],
      ['状态光带', '屏幕四边呼吸光带:青=接管执行中、白=后台、绿=任务成功(闪 5 秒后熄)、琥珀=等你、红=失败;空闲 30 秒自动熄灯'],
      ['授权', '执行位置确认一次全任务有效;提交/支付类动作单独再问一次(submitOk),同任务内放行'],
    ]

    function Overview() {
      return h('div', { style: styles.wrap },
        h('h1', { style: styles.title }, h('img', { src: 'assets/icon.png', style: styles.icon, alt: '' }), '桌面控制套件',
          h('span', { style: styles.badge }, 'Windows')),
        h('p', { style: styles.subtitle }, '原生 C# 热路径 + 常驻 worker 的 UIA 桌面控制:控件级定位、后台不抢焦点、隐藏桌面隔离。零依赖。'),
        h('div', { style: styles.card },
          h('h3', { style: styles.cardTitle }, '能力'),
          ACTIONS.map(([k, v]) => h('div', { key: k, style: styles.li }, '• ', h('b', null, k), ' — ', v))),
        h('div', { style: styles.card },
          h('h3', { style: styles.cardTitle }, '长时间盯守怎么发起'),
          h('div', { style: styles.note }, '长时间盯守由 agent 编排:shot+OCR 判断画面状态、按你的授权点击恢复或推进,编排方法见随包 skill「screen-watch」。每一步都经模型确认,发起后可随时对 agent 说「停」中断。')),
        h('div', { style: styles.card },
          h('h3', { style: styles.cardTitle }, '安全边界'),
          h('div', { style: styles.note }, '只做「看、记、提醒」:不抢购、不秒杀、不碰验证码、不自动下单。执行位置(后台/接管/隐藏桌面)先问你,确认一次全任务有效,不反复打断;提交/支付类动作(下单文字、提交类按钮)单独再授权一次——真实世界后果的闸门,不因确认过去处而默认打开。')),
        h('p', { style: styles.note }, '开源:GitHub 搜 ', h('span', { style: styles.accent }, 'jiuchen2026/web-automation-kit'), '(命令行内核 MIT)。'))
    }

    return {
      apply(ctx) {
        ctx.slots.inject('sidebar.panellist', function () {
          return ctx.slots.register({ name: 'sidebar.panellist', id: 'desktop-suite-overview', order: 40, label: '桌面控制' }, NavIcon)
        })
        ctx.slots.inject('main', function () {
          return ctx.slots.register({ name: 'main', key: 'desktop-suite-overview' }, Overview)
        })
      },
    }
  },
})
