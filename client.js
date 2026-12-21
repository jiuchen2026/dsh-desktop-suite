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
          h('h3', { style: styles.cardTitle }, '盯课怎么发起'),
          h('div', { style: styles.note }, '盯课不是常驻按钮,是一套由 agent 编排的流程(shot+OCR → 判断播放 → 点击),编排方法见随包 skill「course-watch」:每一步都经模型确认,不设无人值守的自动循环。发起后可随时对 agent 说「停」中断。')),
        h('div', { style: styles.card },
          h('h3', { style: styles.cardTitle }, '安全边界'),
          h('div', { style: styles.note }, '只做「看、记、提醒」:不抢购、不秒杀、不碰验证码、不自动下单;提交/付款类动作内置拦截。执行位置(后台/接管/隐藏桌面)每次会话向你确认,不替你默认。')),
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
