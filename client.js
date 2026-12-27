// dsh-desktop-suite - Web (client) half.
// 桌面控制概览:版本、能力清单、执行位置规则与 skill 指引。状态与操作以工具为主,面板只做总览。

window.__ModuleLoader__.load({
  id: 'dsh-desktop-suite',
  factory(require) {
    const ICON = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAUlSURBVHhe7ZrNb9xEFMDTQkElfEXlH6g4Ig4IceDAASFRIfWE6IkLnJA4VKISHEoV2nBAcOIPgANIkaDqgRtCrbQHpIDEHlZ8NGUTrz1je72e8dd6v5K02eE97zhsghv2wyE2mp/0NNnx+Pn5zbP93kwWFAqFQqFQKBQKhWIS1tbWTrt+91yTtd8zLO+jBmXHLmgH2HOJ+d3XfqjVFqWp+dMg7ELL79bDzl3RGQgRD4aFEbQn7N4VMDmaQfmb0uT80Kj7btwfCi8aCMPihRUeDkR3SwiNtC5J0+eHUv9ZCLGhw2OhmyzzwoURsA9shUjoCdLkz8tbmA/dYl91t8XezWPrt7cyQ/G4xG9v77OvA1Ggm/wbeQuzI4R4ABRq6NHUyzISbsIFVkCu6qZ77djExuvzlYbJvseZT21seV1h2JyC/Q/JW5kNXdefhJv1U+W2Gwli+13sl0MKQa3mLIJdbbQP7RzZy8LblnVGDpkNQqKlBnWD1AHYwiPh/0rIkhxSCDQteEKnzDtgZ5CLA8YjIDfFOXNkduapGJ7Hk4T4z8ifuVIWB5xoWOynFo++qFarp2R3LpTCAQikrhVwBOiJf97YcHKLhtI4AHTd8uNtEXXviSaPO9Ty3paH5qJUDgjAAdBCPtER7d4uflq/rFR+f1QOmYnSOQB1oRDbE5hlQjT8plH+ghw2NaV1AAr0iSDegeyts2063kU5dCpK7QAUdALqxhzeZu3r1eqdp+QpE1F6B6QC9bzYha8E1BstSGXPy9P+ldI6AN8BaQvHdqGcvQ2FzbrVCknL796BvOGCPPVQSucAaJPCiod9QZt+4gD4ezg26ycgEE5NWnSVygFYu7OgL0wnGBCTvwOz7qBefBE2aOtHOXQqyuSAmzvwkEN4dzaN1itJH3U/x2Usw/LkwgZ/ORk8BeVxgMV+CeN+b0O3XpRdC4bhnLXdED6BYZIhQvl9Sx6amFI4AJ7pkxDuq3/8SV6SXXs0THcVl7bwXYBRANdKomNSSuOA+nD4sPy5D90Kn8MV5x5khfEgWc/7WB6aiCN1wH+1IqRR91sWdr6mkBKjs2T3RASBOJoVIV0Ps9YEO67rzlW85M0QIovYPMp9TbBSqTyoW7yBGRoqHimPofW+Myhbhnb54FbVNAKhfi39Gwy+Au0s+pZhtm+MJmeUWEFdgRFg1ev1zEduKsCwVfxMQSQkyrHFmv7g2vxxCuYQ6QShfbhVRix+Q97CfOAOC+4LQJGyd5EiC0YCbtxYlr/3qZ2bTcN5H9/QmMFlXbQowoKe6O8IzCivSNPzQ7fct+DZoriKg2VrVihOInh++qymgr+xP2v8JJLsVvd3IcPs2JheS5PzB14qj7te73WbxZdxSypzu+owSbay2KfwYu1DLZDcPLZQAQ6g/7PR8YzzDhW+0mTRh2DXG0XbsbovGd9sXx76/+PUnEWY7X9kbet8/TE5pPxg/hBFYolE0RJmk+NiGOFZcMC+7BKTljpxnz44Fs9HPahPqi4+8MW4yIN+nTq+h6GNs52KYXLsC+DvId58Kvgb+5PjY+PxfNL0fOb3NjW9md9/fRwVWMuP/pVmK5nZ+8n4zaeSNS4VDoUSJmNQl5yTlyom8Fa+Orj3d9aYl6A+1Atp7yfyUsWkQdxXcaZY2IeMLHs2pxXMQNMERzMmXyk+NhqG+4Eb9Cht+kHyvM8pUOWFbtA3NdK6LC9RfCilp9vt4RksR+cV1FOt2o9I1QqFQqFQKBQKxdwsLPwF+B6l1eLwhYsAAAAASUVORK5CYII='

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
      h('rect', { x: 3, y: 6, width: 26, height: 17, rx: 2.5, fill: 'none', stroke: '#8ee7f5', 'stroke-width': 1.8 }),
      h('path', { d: 'M12 27h8', fill: 'none', stroke: '#8ee7f5', 'stroke-width': 1.8, 'stroke-linecap': 'round' }),
      h('path', { d: 'M16 23v4', fill: 'none', stroke: '#8ee7f5', 'stroke-width': 1.8, 'stroke-linecap': 'round' }),
      h('path', { d: 'M13 11l7.5 3.4-3.2 1.3-1.3 3.2z', fill: '#8ee7f5', stroke: 'none' }))

    const ACTIONS = [
      ['窗口与桌面', 'list_windows / list_desktops / launch / close / 隐藏桌面——整个 Windows 都是它的工位'],
      ['读与看', 'tree(UIA 控件树,ref 级定位) / read(读文字) / shot(截图,离线 OCR 识图内文字)——读屏不靠猜'],
      ['操作', 'click / type / key / scroll / invoke(触发控件默认动作)——点得准、写得快'],
      ['进阶', '后台(background)不抢焦点 / 接管(takeover)真鼠标键盘 / 隐藏桌面全程隔离——动键鼠前先问你'],
      ['批量与等变化', 'batch 一次决策连跑多步 / watch 盯控件文字(最长 1 小时) / ev 盯控件属性(最长 10 分钟)——等变化,不空转轮询'],
      ['状态光带', '屏幕四边呼吸光带:青=执行中、白=后台、绿=成了(闪 5 秒自灭)、琥珀=等你、红=出错;青/白闲置 3 分钟自动熄,红/琥珀常亮到处理'],
      ['授权', '去处一次确认,全任务有效;提交/支付类动作单独再问一次(submitOk),同任务内放行——闸门只开一次,不反复打断'],
    ]

    function Overview() {
      return h('div', { style: styles.wrap },
        h('h1', { style: styles.title }, h('img', { src: ICON, style: styles.icon, alt: '' }), '桌面控制套件',
          h('span', { style: styles.badge }, 'Windows')),
        h('p', { style: styles.subtitle }, '替 AI 拿下一双稳手:控件级定位(UIA ref,不靠猜坐标)、后台出手(不抢你的鼠标)、独立隐藏桌面(连窗口都不打扰你)。原生 C# 热路径,毫秒级响应,零依赖,一装即用。'),
        h('div', { style: styles.card },
          h('h3', { style: styles.cardTitle }, '能力'),
          ACTIONS.map(([k, v]) => h('div', { key: k, style: styles.li }, '• ', h('b', null, k), ' — ', v))),
        h('div', { style: styles.card },
          h('h3', { style: styles.cardTitle }, '长时间盯守怎么发起'),
          h('div', { style: styles.note }, '盯守由 agent 编排:shot+OCR 判断画面状态,按你的授权点击恢复或推进,方法见随包 skill「screen-watch」。每一步都经模型确认,你随时说「停」,它就停。')),
        h('div', { style: styles.card },
          h('h3', { style: styles.cardTitle }, '安全边界'),
          h('div', { style: styles.note }, '只做「看、记、提醒」:不抢购、不秒杀、不碰验证码、不自动下单。去处先问你、一次有效,不反复打断;提交/支付类动作再单独授权一次——真实世界的后果,闸门常在。')),
        h('p', { style: styles.note }, '开源:GitHub 搜 ', h('span', { style: styles.accent }, 'jiuchen2026/web-automation-kit'), '(命令行内核 MIT)——同一条命令行内核,面板版玖旋·网页自动值守台。'))
    }

    return {
      inject: ['slots'],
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
