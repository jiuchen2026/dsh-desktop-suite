# dsh-desktop-suite

<img src="assets/icon.png" width="96" align="right" alt="dsh-desktop-suite 图标:奇点漩涡">

![npm](https://img.shields.io/npm/v/dsh-desktop-suite) ![license](https://img.shields.io/npm/l/dsh-desktop-suite) ![platform](https://img.shields.io/badge/platform-Windows-blue) ![node](https://img.shields.io/node/v/dsh-desktop-suite) ![dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)

**给 AI 一双手——在 Windows 上，毫秒级、看得懂、不抢你的鼠标。**

- **快**：UIA 控件树 1–4 ms、窗口枚举 13–19 ms、截图 80–90 ms（330 控件窗口热态实测）
- **全**：一个 `desktop_suite` 工具、14 个动作——窗口枚举、控件树、读文字、触发控件、点击、输入、按键、滚轮、离线 OCR、截图、启停进程、状态灯
- **稳**：预编译 C# 热路径 + 常驻 PowerShell worker；1.0.0 全量回归 click×200、type×30、key×50、混合 300 次，零错误
- **不打扰**：后台操作不抢焦点、不碰剪贴板；完整自动化可整体迁入隐藏桌面，窗口从不进入你的交互屏幕
- **看得见**：屏幕四边一圈呼吸光带实时显示它在干什么——青=执行中、绿=任务成功（闪 5 秒后熄灭）、琥珀=等你确认/等你停手、红=失败、白=后台；空闲 30 秒或任务完成即熄
- **有边界**：动键鼠前先问你去处，提交/支付类动作二次确认，连续失败 6 次自动暂停
- **零依赖**：`dsh plugin add dsh-desktop-suite` 即装，无 npm 依赖、无原生编译

全部能力收束在单一工具 `desktop_suite` 之下。凡涉及鼠标键盘或进程创建的调用,插件坚持授权先于动作——当前桌面后台、当前桌面接管,或独立隐藏桌面,去处由用户裁决,不设默认。

全部能力收束在单一工具 `desktop_suite` 之下:窗口枚举、控件树、读文字、触发控件、点击、输入、按键、滚轮、OCR 读屏、截图、进程的创建与终结。凡涉及鼠标键盘或进程创建的调用,插件坚持授权先于动作——当前桌面后台、当前桌面接管,或独立隐藏桌面,去处由用户裁决,不设默认。

## 桌面控制面板（0.9.0 起）

侧栏新增「桌面控制」面板:插件能力总览、三种执行位置的规则说明与盯守编排 skill 的入口指引。面板每 2 秒轮询一次宿主状态,长时间盯守在后台运行,关面板不影响盯守。

## 定位:与同类方案的距离

| 方案 | 依赖 | 作用范围 | 控件级定位 | 后台不抢焦点 | 隐藏桌面 |
|---|---|---|---|---|---|
| Selenium / Playwright | 需要 webdriver | 仅浏览器 | ✓(浏览器内) | ✗ | ✗ |
| PyAutoGUI | Python + 依赖 | 全屏坐标 | ✗ | ✗ | ✗ |
| nut.js | 需原生编译 | 全屏坐标 | ✗ | ✗ | ✗ |
| **本工具** | **零依赖** | **全桌面** | **✓ UIA ref** | **✓ background** | **✓** |

## 实测性能 — 常驻 worker 热态

| 操作 | 延迟 |
|---|---|
| UIA 控件树(330 控件窗口) | 1–4 ms |
| list_windows 枚举 | 13–19 ms |
| 窗口截图(PrintWindow) | 80–90 ms |
| 冷启动(首次动作) | ~0.5 s |

## 安全模型:授权先于动作

设计立场只有一句:有真实世界后果的动作,默认答案是「不」。

`click` / `type` / `key` / `scroll` / `launch` 这五个动作,既没传 `mode` 也没传 `desktop` 时会被拦下,返回一段选项文本,由模型调 `ask_user_question` 询问。用户选完,带着明确选择重试:

| 用户选择 | 重试时传的参数 | 实际行为 |
|---|---|---|
| 当前桌面·后台(推荐) | `mode:"background"` | 不抢鼠标、不抢前台、不碰剪贴板 |
| 当前桌面·接管 | `mode:"takeover"` | 真实鼠标键盘,会抢前台;只在用户明确选了这个才用 |
| 隐藏桌面 | `desktop:"dsh-work"`(或用户指定的名字) | 在独立非输入桌面里后台新开/操作,不打扰当前桌面 |

确认一次,整个会话有效(0.11.1 起):不再 30 分钟过期、不设抢占重问——授权一次后,后续会动鼠标键盘的动作直接执行,不反复打断你;插件卸载或 DSH 重启后重新确认。从后台切到接管仍视为新的授权:更重的动作,要更明确的同意。

读操作 `list_windows` / `list_desktops` / `tree` / `shot` 不需要先选去处。插件另向 DSH 注册一条常驻 guidance(`section:"desktop-suite-where"`,`order:"TOOLS_SDK"`,随工具可用性进出 system prompt),让每个对话里的模型都记得这条规矩。

### 提交类动作的一次授权(0.11.3 起)

支付与下单拥有独立的第二道闸:确认过去处,不等于同意下单。

- **拦截范围**:`type` 写入明确的下单/支付文字(提交订单、立即购买、确认支付、去结算等),`click` / `invoke` 目标控件名是提交类按钮(提交、支付、付款、下单、结算、checkout、pay now、submit 等)。
- **流程**:首次命中即拦下,返回一段引导,由模型调 `ask_user_question` 问用户;用户同意后带 `submitOk:true` 重试,同窗口(或同隐藏桌面)的提交类动作整个任务不再拦。
- **边界**:用户拒绝或未应答就停,换参数绕过属违规;按控件名匹配,坐标点击无法判定,不拦。

两个常驻 PowerShell worker 各占约 80MB 内存换毫秒级响应;要自动回收可设 `DSH_DESKTOP_SUITE_IDLE_MS` 为正数毫秒。

**桌面控制可视化**：只要在用桌面控制，屏幕四边一圈呼吸光带就亮着（中央零遮挡——Windows.Graphics.Capture 黄框与 macOS 屏幕共享绿框的同类模式，不抢焦点、鼠标穿透）；不用、任务完成、空闲 30 秒后熄灭。

| 颜色 | 状态 | 呼吸 | 感觉 |
|---|---|---|---|
| 青 | 执行中（接管） | ±25 / 5 秒周期 | 余光级微呼吸，盯着看才察觉 |
| 绿 | 任务成功 | 快闪 5 秒后熄灭 | 靠「颜色变了+消失」抢注意 |
| 琥珀 | 等你确认 / 等你停手 | ±60 / 2 秒周期 | 明显但不刺眼，知道有人在等 |
| 红 | 警告 / 错误 | ±70 / 2 秒周期 | 最醒的一档 |
| 白 | 后台（background 与隐藏桌面） | ±20 / 5 秒周期 | 几乎静态，不打扰 |

常驻态（青/白）呼吸压到知觉阈值下，抢注意的活全交给「颜色切换」这个事件本身。动作成功保持底色不变；绿只属于「任务成功」——模型在任务完成时调 `lamp(color:"green")` 显式触发，绿闪 5 秒后熄灭（不回底色）。灯只在该亮时亮：青/白底色空闲 30 秒无新动作自动熄灭，插件停用/重载也会熄灯；琥珀（等你确认/等你停手）与红（错误未处理）不算闲置，仍常亮到被接管；`lamp(color:"off")` 可立即熄灯。光带随插件进程退出而灭。

## 三种执行位置

| 去处 | 怎么选 | 行为 | 适合 |
|---|---|---|---|
| background | 用户选定当前桌面前台后传 `mode:"background"` | click 先试 UIA Invoke/Toggle/Select/Expand/Legacy 默认动作,不行再 PostMessage;type 走 ValuePattern / WM_SETTEXT;key、scroll 走 PostMessage。不移动指针、不切前台、不碰剪贴板 | 后台悄悄干活;Win32/WinForms 控件响应最好 |
| takeover(显式接管) | `mode:"takeover"` | 窗口带到前台并校验成功,真实鼠标/键盘/剪贴板(SendKeys);click/scroll 完把指针放回原处 | background 不管用、或用户明确允许动鼠标键盘时 |
| 隐藏桌面 | `action:"launch"` 带 `desktop`,后续动作带同一个 `desktop` | 在独立非输入桌面创建/启动程序,窗口不进入交互桌面;只能用 background 动作 | 完全不想让窗口冒出来打扰;后台批处理 |

background 的边界在自绘界面:Chromium/Electron/游戏对 PostMessage 与 UIA 控件模式可能不响应,这类只能 takeover,或走浏览器/CDP 通道。takeover 会抢前台、临时动鼠标、覆盖剪贴板(type),该用再用。0.3.0 之前不传 `mode` 默认就是 background,现在不传会被拦下先问;`desktop` 隐藏桌面本身就算明确选择,不受影响。

## 动作一览

| 动作 | 干什么 |
|---|---|
| list_windows | 枚举可见顶层窗口(hwnd / 标题 / 位置 / pid / 进程 / 是否前台 / 是否最小化);带 `desktop` 则列隐藏桌面里的窗口 |
| read | 读窗口文字:带 `ref` 读单个控件(TextPattern → ValuePattern → Name 兜底),不带读整窗(聚合所有带文字的控件,`[类型] 文本` 每控件一行);纯读不碰鼠标键盘 |
| invoke | 按 `ref` 或可见名 `name` 触发控件默认动作(Invoke → Toggle → Select → ExpandCollapse → Legacy,Win32 Button 类再退 BM_CLICK 窗口消息);不动鼠标但对应用有真实效果 |
| list_desktops | 列当前 window station 的桌面名(隐藏桌面启动后会多出一个) |
| tree | 读窗口 UIA 控件树,每个节点带 `ref` 路径(如 `2.1`)和可用 patterns;可 `query`/`depth`/`max` 收窄 |
| click | background:`window+ref` 先走 UIA 控件模式,不行 PostMessage;或 `x,y` 屏幕坐标按落点窗口 PostMessage。takeover:`x,y` 或 `window+ref`(用最近 tree 缓存换算),真实鼠标点击 |
| type | background:`window+ref`,ValuePattern 优先、WM_SETTEXT 兜底,**整体替换**该控件内容。takeover:`window+text`,剪贴板粘贴到当前焦点(会先找 Edit/Document 控件 SetFocus) |
| key | background:`window`(可配 `ref`) + `keys`,支持 enter/esc/tab/方向键/F1-F12/单字符与 ctrl/shift/alt 组合,PostMessage。takeover:真实 SendKeys 语法(不支持 win 键) |
| scroll | `x,y` + `amount`(正=上滚,负=下滚,默认 -3);background 发 WM_MOUSEWHEEL,takeover 用真实滚轮 |
| shot | 窗口截图存 PNG(PrintWindow,遮挡无关);不带 `window` 时全屏。隐藏桌面里必须带 `window`。加 `ocr:true` 用 Windows 自带 OCR 识别图内文字(离线零依赖,返回全文+每词坐标),「看一眼页面写什么」不用开视觉模型;中文会被逐字分词,代码里匹配前请压平空格 |
| launch | 不带 `desktop` 在当前桌面起进程(detached);带 `desktop` 在隐藏桌面起,返回 pid |
| close | 按 pid 结束进程(launch 的返回值里有 pid) |
| batch | 批量动作:一次调用顺序执行多个动作(agent 决策一次本地连跑),每步结果逐条返回,失败即停 |
| watch | 盯值:阻塞等待某控件文字变化,变了立即返回新旧值(最长 1 小时,标记可终止) |
| lamp | 状态灯信号：`color`=green(任务成功，绿闪 5 秒后熄灭)/red(警告错误，常亮)/amber(等你确认)/cyan/white(执行/后台底色，30 秒无动作自动熄灭)/off(立即熄灯) |

## 长时间盯守:编排,而非守护

盯守刻意做成 agent 编排而非常驻守护进程:shot(ocr) 读屏 → 判断画面状态 → 点击恢复或推进 → 异常即停。编排方法随包附带(skills/screen-watch/SKILL.md),每个判断都由模型做出、每一步可打断——数小时的盯守可行,无人值守的自动循环不存在。窗口最小化也能盯(PrintWindow)。

## 隐藏桌面的工作流

1. `desktop_suite({action:"launch", exe:"powershell.exe", launchArgs:["-NoProfile","-STA","-File","C:\\path\\app.ps1"], desktop:"dsh-work"})` → 返回 `pid`、`desktop`。
2. 之后所有动作带上 `desktop:"dsh-work"`:`tree`/`click`/`type`/`key`/`scroll`/`shot`/`list_windows`。第一次动作时,插件经 `lib/ps/hidden.ps1 ... -JsonFile {action:"worker"}` 在该隐藏桌面里按需拉起一个常驻 `act.ps1 -Worker`,之后同一桌面的动作都走它的一行 JSON 收发(热态 `tree` 约 1–4ms、`shot` 约 80ms)。
3. `close` 掉该桌面最后一个由插件 `launch` 的进程后,插件会收掉对应的隐藏 worker,桌面随之销毁;插件停用/重载/DSH 退出也会收掉全部 worker。应用自己退出导致桌面消失时,下次 `launch`/动作会重建。`list_desktops` 可以查看现存桌面。

隐藏桌面里只能 `background`;已有窗口搬不进去,必须先在隐藏桌面重新 launch;没有屏幕像素,`shot` 必须带 `window`;需要交互桌面的应用(部分 Electron/WinUI/输入法依赖)在隐藏桌面可能起不来。WinForms 在隐藏桌面实测:launch、list_windows、tree(名字/坐标可读,ControlType 可能报 Pane、patterns 为空)、PostMessage click/type/scroll/key 都通过。首次动作要等该桌面的 worker 启动(约 0.75 秒),之后热态毫秒级。

## 实现架构

0.5.0 起,热路径(UIA、窗口枚举、隐藏桌面启动)编进预编译程序集 `lib/native/DesktopSuite.dll`(源码 `DesktopSuite.cs`,由 `lib/native/build.ps1` 用 .NET Framework 4.x 自带 `csc.exe /optimize+` 编译;只改 C# 才需重跑,运行中的 worker 会锁 DLL,重编前先停插件)。`act.ps1` / `hidden.ps1` 用 `[Reflection.Assembly]::Load([IO.File]::ReadAllBytes($dll))` 加载:`Add-Type -Path` 在部分盘符会被 CLR 当成网络位置程序集抛 0x80131515。DLL 缺失时自动退回从 `.cs` 现场编译,功能一样但慢。UIA 树遍历、窗口枚举(含进程名)、隐藏桌面 CreateProcess、桌面枚举都由 C# 完成,PowerShell 只剩动作编排和 JSON 收发。`act.ps1` 启动时预热一次 `AutomationElement.RootElement`,否则进程首次 `tree` 多花约 1 秒(实测 1.2s vs 0.1s)。

`act.ps1` 以常驻 worker 模式运行(`-Worker`):当前桌面在插件加载时预启动一个 Windows PowerShell 5.1 进程;隐藏桌面按需为每个桌面各起一个同款 worker(跑在隐藏桌面内,由 `hidden.ps1` 的 `worker` 动作拉起),之后每次动作(含 `list_windows`/`tree`/`click`/`type`/`key`/`scroll`/`shot`)都经 stdin/stdout 一行 JSON 收发。worker 默认常驻不回收(内存换速度,一个进程约 80MB);设环境变量 `DSH_DESKTOP_SUITE_IDLE_MS` 为正数毫秒可让它闲置后自动退出;插件卸载/重载/DSH 退出时随之清理,隐藏 worker 在该桌面最后一个已知 launch 进程被 close 后也收掉。`list_desktops` 仍是一次性进程。**零 npm 依赖**,Windows 自带什么就用什么。

排错时记住三点。一次性进程的参数写临时 JSON 文件传(`-JsonFile`),不走 stdin 管道;常驻 worker 走逐行 JSON;统一 UTF-8(PS5.1 读管道用 UTF-8 `StreamReader`,否则中文按 GBK 变乱码;`hidden.ps1` 给隐藏 worker 的参数每次写临时 JSON 文件、进程退出后删除)。
- `hidden.ps1 launch` 的目标进程比脚本活得久,Node 侧用 `stdio:"ignore"`,结果写 `resultFile` 再读,避免管道被孙进程继承卡住。
- 隐藏桌面里跑 PowerShell 用 STARTF_USESTDHANDLES + CREATE_NO_WINDOW + 重定向输出到临时文件,stdin 必须给有效 NUL 句柄;`launch` 则走原型验证过的 `flags=0`、不重定向、不继承句柄——CREATE_NO_WINDOW/DETACHED 或 STARTF_USESTDHANDLES 会让 `-STA` WinForms 启动即退。

## 安装

> **只装一家的桌面控制**。同类插件(桌面控制/自动化)同时启用会抢同一批系统资源和工具名,轻则重复注入拉长提示词,重则注册冲突加载失败;功能互补的除外(比如一家管 UIA 一家管截图)。装了新的先关旧的。

从 npm 装(推荐):

```
dsh plugin add dsh-desktop-suite
```

DSH 会把 `dsh-desktop-suite` 加进 profile 的依赖与 `dsh.profile.bundles`,重启 DSH 或重载插件后 `desktop_suite` 出现在工具表。刚发布的版本如果没被解析到,显式带上版本号就行:`dsh plugin add dsh-desktop-suite@0.7.1`。插件带 `os: ["win32"]`,只支持 Windows;零 npm 依赖。

### 手动接入(备选)

网络或镜像装不上时,或者要挂本地源码调试,可以手动接入:

1. 源码:`git clone https://github.com/jiuchen2026/dsh-desktop-suite.git`(放到任意不含中文与空格的路径)
2. profile `package.json` 的 dependencies 里加 `"dsh-desktop-suite": "link:<克隆路径>"`(UTF-8)
3. profile `package.json` 的 `dsh.profile.bundles` 数组里加 `"dsh-desktop-suite"`——依赖装上只算装了,进名单才装配
4. 建 junction:`node_modules\dsh-desktop-suite` → 源码目录
5. 重启 DSH 或重载插件,`desktop_suite` 出现在工具表

手动 `link:` 接入时,克隆路径含中文的旧版 pnpm 曾把 link 写成 GBK 乱码、把包搬进 `.ignored`(2026-12-18 事故的根源);从 npm 装的正常路径不走这一步。

### screen-watch 技能(可选,手动拷)

DSH 只扫描固定几个技能根(`~/.dsh/skills`、项目 `.dsh/skills` 等),**不会自动发现插件包里的 skills/ 目录**,所以包内的 `skills/screen-watch/SKILL.md` 装完插件也不会出现在技能表,要手动拷一份到用户技能根:

```
Windows PowerShell:
New-Item -ItemType Directory -Force "$env:USERPROFILE\.dsh\skills\screen-watch" | Out-Null
Copy-Item "<node_modules>\dsh-desktop-suite\skills\screen-watch\SKILL.md" "$env:USERPROFILE\.dsh\skills\screen-watch\SKILL.md" -Force
```

拷完不用重启:技能目录被 watch,下一个模型步骤就能看到 `screen-watch`。这是一个编排指引(轮询 shot+ocr 盯画面、停滞点击恢复、按词表进下一阶段),不新增工具,只教模型怎么把 `desktop_suite` 的原语串成长时间盯守流程。

## 已知限制

- **环境前提**:Windows 10/11(插件声明 `os: ["win32"]`)。运行依赖 PowerShell 5.1 与 UIA 框架,两者均为系统内置组件(Win10 1607 起 PowerShell 5.1 出厂自带,UIAutomationClient 自 .NET Framework 3.0/Win7 起),正常电脑零安装;极端精简系统(部分 IoT/LTSC N)砍掉 PowerShell 的属罕见例外。「UIA 退化」不是环境问题:部分应用对 UIA provider 实现得烂(控件不暴露 pattern、事件不转发),任何机器都会碰到,`ev` 的 win-event 双通道已兼容这类应用。
- **win 键不支持**(SendKeys 无 Win 键语法,background 也拒绝);takeover 键名用原生 SendKeys。
- ps1 必须**带 UTF-8 BOM**:Windows PowerShell 5.1 对无 BOM 文件按 GBK 解析,中文串直接劈语法;**每次用 edit/apply_patch 改 ps1 后必须补 BOM**。
- `click`/`key` 的 background ref 由 act.ps1 自己按路径重新定位 UIA 控件(界面变了会报 ref 过期,重新 tree);takeover 的 ref→坐标依赖内存缓存(最近 16 个窗口)。
- tree 默认深度 4、上限 200 控件,防大树爆炸。
- 当前桌面首个动作需等 worker 启动(约 0.5 秒);之后同一 worker 内实测 `list_windows` 约 20–30ms、`tree` 约 16–17ms、`shot` 约 90ms(0.4.x 每次起独立进程约 475ms 以上)。隐藏桌面首个动作要拉起该桌面的 worker(约 0.75 秒,旧版每动作约 1 秒),热态 `tree` 约 1–4ms、`shot` 约 80ms。330 个控件的压力窗口实测 `tree`:旧版 PowerShell 递归 218–245ms,新版 C# 110–156ms,输出节点与旧版一致。worker 崩溃或单次超时会自动重置,下一次调用重新拉起。
- `type` background 的 WM_SETTEXT 是整段替换,不是追加;要模拟逐字输入用 takeover。
- `close` 用 `process.kill`(TerminateProcess);不会替应用保存文档。
- **Chromium / WebView2 / Electron 窗口**:网页内容不在 UIA 树里(tree 只给壳级控件,稀疏时返回会提示);`takeover` 的 `type`/`key` 在页内输入框可能**假成功**——返回已发送但值没变,返回文案已标「是否生效未校验」,Chromium 窗口(类名 Chrome_WidgetWin*)还会提示键盘通道可能无效。值没变就用 CDP `Input.insertText` 写值,鼠标点击照旧用插件。别把「已发送」当「已生效」。
- **0.12.x 起 `click` 不再返回 hit/snapped/覆盖报告**(旧拆分版 desktop_click 在 DPI 150% 下的 UIA hit 误报已随重写移除)。三套坐标:截图 PNG=物理像素 1:1;UIA rect=逻辑像素;`click` 的 x/y=屏幕物理像素(DPI 150% 时逻辑坐标 ×1.5)。
- **OCR 只做辅助读屏**:低清晰度或缩放 150% 下中文会认错(任务链→任务涟、流程挂机→窜自动化),关键判断以 UIA/CDP 为准。

## type 的剪贴板通道

- 中文一律走剪贴板 ^v:SendKeys 直发中文会被 IME 拦——丢字、`<` 变 `《`。
- 主通道:`lib/index.js` 用 electron `clipboard.writeText`(同步完整提交),ps1 只管前台化+粘贴(`clipReady=true`);electron 不可用时兜底 ps1 内 P/Invoke HGLOBAL 写 NUL 文本。
- 焦点处理:窗口从最小化恢复/后台切回时焦点可能落在菜单栏,`Focus-Content` 找 Edit/Document/ClassName='Edit' SetFocus 容错。
- 最小化窗口:Focus-Window 里 IsIconic → ShowWindow(SW_RESTORE) 自动恢复。
- 前台切换后必须验证 `GetForegroundWindow()==目标`,3 次重试失败就取消动作:键盘剪贴板落到错误窗口是事故,宁可报错。
- `shot` 用 PrintWindow(PW_RENDERFULLCONTENT=2)直接画窗口内容,遮挡无关。

## 变更记录

- 1.0.7(2026-12-23):灯只在该亮时亮——绿(任务成功)闪 5 秒后熄灭,不回底色;青/白底色空闲 30 秒自动熄灭(每次动作重新计时,环境变量 DSH_DESKTOP_SUITE_LAMP_MS 可调);红/琥珀(等你确认/等你停手/错误)不算闲置,仍常亮到被接管;lamp 新增 color:"off" 手动熄灯;插件停用/重载时清理灯进程;模块加载不再把状态文件置成青色。
- 1.0.6(2026-12-23):灯语义定稿(按档位表)——青(执行中,接管)/白(后台,background 与隐藏桌面)为常驻底色,动作成功保持底色不变;绿只属于任务成功(新增 lamp 动作显式触发,快闪 1.2 秒回底色);琥珀=等你确认(确认闸/提交闸拦截时亮)+礼貌让路等你停手;红=警告/错误,常亮不自动回退(不处理就不变色);插件重载时清理上一实例遗留的灯进程。
- 1.0.5(2026-12-23):灯语义收敛——青=常态(待命/执行中),绿/红只在动作成功/失败时闪 1.5s/2.5s 随即回青;琥珀只属于「等你停手」的礼貌让路,停手后回青;不再出现「青色没了、一直绿」的困惑。
- 1.0.4(2026-12-23):光带切换平滑——状态条进程常驻、切色只写状态文件(%TEMP%\dsh-desktop-suite-lamp.txt),脚本每 50ms 轮询,颜色/透明度/呼吸参数用 260ms ease-out 插值过渡;不再 kill 旧灯再 spawn 新灯(那会闪断)。
- 1.0.0(2026-12-23):连续性优化 + 循环保护。① takeover 提速:前台切换从固定 sleep 改成轮询 GetForegroundWindow(8ms 一探,最多 120ms,已在前台零等待)、最小化恢复轮询替代死等 200ms、Focus-Content 按 hwnd 缓存 UIA 元素(同一窗口只做一次子树查找,后面直接 SetFocus,失效自动重查)、type takeover 的 600ms 前置等待缩到 100ms(剪贴板写入同步提交)、click/scroll 间隔压到 20-30ms;② 礼貌让路的空闲检测(GetLastInputInfo)搬进常驻 worker 的 idle 动作,热态 2-3ms,不再每次 takeover 起一个 pwsh(300-500ms);③ 循环保护:连续失败 6 次暂停一轮并提示检查窗口/ref/参数,只防错误雪球滚成无限循环,不替模型判断该不该停;④ 状态条常亮(绿=完成·快呼吸 / 青=执行中·微呼吸 / 黄=等你 / 红=失败 / 白=后台)。
- 0.13.3(2026-12-23):底边光带加厚——新增 -GlowBottom 参数(默认 42px,顶/左/右仍 22px),底边渐变向上延伸更厚实;同色同呼吸,只是几何更厚。
- 0.13.2(2026-12-23):绿色改为快呼吸——玖尘明确绿色档要快呼吸(和青色执行中的微呼吸、琥珀/红的快呼吸区分靠颜色和亮度,不靠降速);颜色仍为深绿 (22,163,74) 常亮。
- 0.13.1(2026-12-23):状态灯改为常亮+分色呼吸。① 光带不再按动作定时熄灭(-Ms 0 常亮)，随插件进程退出(OwnerPid 2s 轮询)或下一次动作切色才变；② 绿色改深一调 (22,163,74) 且转为慢微呼吸——只表示「一次操作完成」，不宣称任务结束，与执行青 (34,211,238) 明确区分；③ 呼吸分档保留：执行青=余光级微呼吸，绿=慢呼吸常亮，琥珀/红=快呼吸；④ index.js 退出时清灯，旧灯被新灯互斥杀掉，进程崩了 2 秒内自灭。
- 0.13.0(2026-12-23):按实测报告(Edge+WebView2 面板 UI 测试)加固反馈可信度——(1) type/key takeover 返回改为「已发送粘贴/已按下,是否生效未校验」,Chromium/WebView2 窗口(类名 Chrome_WidgetWin*)附提示键盘通道可能无效、改用 CDP Input.insertText;(2) tree 结果稀疏(≤8 控件且未过滤)提示自绘窗口,建议 shot+takeover click + CDP;(3) invoke 支持 nth 选第 N 个匹配、命中多个返回总数、匹配失败给候选名;(4) README 已知限制补 Chromium/WebView2 键盘通道、hit 报告已移除、三套坐标口径、OCR 辅助定位;(5) 去重 README 重复行与 0.12.3 重复条目。
- 0.12.10(2026-12-23):修正 takeover 超时行为——55 秒还不停手不再继续执行,而是停下、黄灯保持、返回提示让 agent 调用 ask_user_question 请用户重选控制方案(后台/接管/隐藏桌面);礼貌让路本身不变(忙则亮灯等,停手 10 秒执行)。
- 0.12.9(2026-12-23):takeover 礼貌让路——接管动作执行前查 GetLastInputInfo(零挂钩),用户 10 秒内动过鼠标键盘就亮等待光带(amber=AI 在等你)让路,停手满 10 秒再执行;一直不停手 55 秒后放弃等待(授权在先);用户空闲时零等待直接过。lib/polite.js 新增。
- 0.12.8(2026-12-23):安全审查修四处。① **batch 能绕过确认与提交拦截**——确认机制只查顶层动作,batch 不在检查范围,子动作带 takeover 抢鼠标、写提交类文字直接进 worker;现在 batch 含写动作时同样要过「先问去处」,子步骤命中提交类短语同样先拦(submitOk 一次放行),子步骤自带 mode 与顶层不一致直接拒(要切模式拆出来单独跑)。② **webServer 注入里裸调 effect() 未定义**——运行即 ReferenceError,面板的 status 路由从来没注册上过(0.9.0 面板半侧的 status 卡一直拿不到数据),改 webCtx.effect?()。③ **watch 期间绿光带常亮**——watch 每秒的 read 也走 call,call 出口见到状态条活着就刷新绿窗,把上一个写动作的绿光带无限续期;切色改为只对本次动作自己亮过青的调用生效。④ launch 补状态条反馈(青→绿/红,之前 launch 不走 call,写动作里唯独它没有光带)。
- 0.12.7(2026-12-23):**真机修好状态条不显示**——spawn 的 detached:true(DETACHED_PROCESS)会让 powershell.exe 秒退 code=0(参数矩阵实测:三组 detached 全在 94-183ms 秒退,无 detached 组合正常跑满 -Ms),去掉 detached 保留 windowsHide(只压 console 黑窗),补 -STA;真实链路验证:f12 动作青亮→call 出口切绿→4.5s 正常淡出,互斥杀旧窗生效(旧窗 exit=null,新窗跑满)。
- 0.12.6(2026-12-23):状态条切色判定落地——写动作执行中亮青色光带,动作完成在 call 出口切绿(成功,4.5s)或红(失败,4s);拒绝路径(consent 未给/ref 过期/参数缺失)不再亮条(青的 spawn 延迟到 call 首次真正执行,懒亮);同窗口互斥(新状态条先杀旧的,避免青绿两窗叠加);顺带修掉旧 spawn 传 -Text 的 bug(新版 param 无 Text,进程直接死,真实链路状态条早就没在工作);绿档时长按语义定 4.5s。
- 0.12.5(2026-12-22):**阻断修复**——package.json 的 exports 缺 "." 入口,Node 规定有 exports 时 "." 未定义则整个包不可 import(ERR_PACKAGE_PATH_NOT_EXPORTED),DSH 严格校验下插件加载直接失败;0.9.0 加 ./client 时埋的雷。现 exports 补 ".": "./lib/index.js"。

- 0.12.4(2026-12-22):真实环境实测(GitHub 开星标页)坐实的三个修复。① **DPI awareness**——非 aware 进程的 SetCursorPos/mouse_event/GetWindowRect 坐标被系统按缩放系数虚拟化,1.5x 屏上 click 坐标点偏 1.5 倍、shot 窗口矩形也缩水;DesktopSuite.cs 新增 SetDpiAware()(SetProcessDpiAwarenessContext Per-Monitor V2,失败退 SetProcessDPIAware),act.ps1 启动即声明,worker 常驻进程一次全程有效。实测:记事本菜单项点击命中目标,shot 尺寸从虚拟化 1295x695 变物理 1946x1106。② **takeover key 统一加号语法**——takeover 分支原样 SendWait(keys),加号写法 ctrl+l 会被 SendKeys 当字面文本打出(实测地址栏打进 "ctrlLenter");现在 SendWait 前把 ctrl+l / enter / f5 / shift+tab 转成 ^l {ENTER} {F5} +{TAB},与 background 的 PostMessage 语法一致,返回加 sent 字段。③ TOOL_DESCRIPTION 写明 keys 语法与「连续多步务必 batch」(单次 takeover 动作各起独立进程,焦点不连续;batch 在常驻 worker 内连续执行)。

- 0.12.3(2026-12-22):README 安装节补 screen-watch 技能手动拷贝说明——DSH 只扫描固定技能根(~/.dsh/skills 等),不会自动发现插件包内的 skills/ 目录,SKILL.md 随包发布但装完不出现,需拷到用户技能根(watch 机制即时生效,无需重启);dsh-plugin.json 版本号跟上 0.12.2。
- 0.12.2(2026-12-22):ev 全面检查的四个修复。① sequence/batch 拦截 ev/watch——README 一直承诺「batch/sequence 不含 ev」但代码没拦,ev 混进 batch 会阻塞 worker 直到超时;现在 sequence 步骤表与 index.js batch 预检都拒绝并提示单独调用(实测拦截立即返回,不阻塞后续步骤)。② act.ps1 侧 ev timeoutMs 补 600000 上限(index.js 层 0.12.0 就有,补齐第二道防线)。③ win-event 通道加 `_weTargetHwnd != IntPtr.Zero` 防护——订阅无 HWND 控件(WPF/网页内部元素)时目标 hwnd 为 0,原代码任何 hwnd=0 的系统事件都会误命中;防护后无 HWND 控件走纯 UIA 路。④ 退化 UIA 下 GetSupportedProperties 报空的控件不再被一刀切拒绝(patterns 空时全订阅,读不到的由 C# 回读报"(不可读)");部分支持的控件仍按能力精确过滤。**已知限制**:win-event 命中回读的 k=v 序列以分号分隔,控件值本身含分号时 to 的报告值会被截断(命中判定不受影响,对比在两侧同源快照间进行)。
- 0.12.1(2026-12-22):ev 补 win-event 双通道——UIA PropertyChanged 在退化 provider(本机)上不转发,同类机器上 ev 只能干等超时;现在 EvWait 同时挂一层 Win32 SetWinEventHook(NAMECHANGE/STATECHANGE/VALUECHANGE,按 hwnd 过滤,该通道不依赖 UIA provider 健康度),命中后回读全部订阅属性现值、与订阅前快照对比找出变化的那个。UIA 事件正常的机器走原路(精确属性+新值),退化的机器走 win-event 路(多一次回读),两端都能等来命中。**注意**:回调需要线程泵消息,等待循环改为 Sleep+PeekMessage 泵;idObj 不过滤(退化 UIA 下 EDIT 的 VALUECHANGE 带 idObj=-4,过滤会全滤掉)。全链路实测命中:from=订阅前现值,to=宿主写入的新值。
- 0.12.0(2026-12-22):① **修发布包编码事故**——仓库(npm 包)里的 act.ps1 与 statusbar.ps1 一直是 UTF-8 无 BOM,PowerShell 5.1 在 ANSI(936) 机器上按 GBK 读必乱码、解析失败,worker 启动即死;本地一直能跑全靠运行目录里带 BOM 的旧副本,发布版实际不可用(0.11.3 起的发布都是坏的)。现仓库内含中文的 .ps1 统一写回 UTF-8 BOM(hidden.ps1 原本就有;ocr.ps1 纯 ASCII 不受影响)。② 新增 `ev` 盯属性:订阅 UIA PropertyChanged(系统推送,非轮询),盯单控件 `props`(Value / Name / ToggleState / RangeValue / IsOffscreen,按控件支持自动过滤),命中/停止标记(同 watch 机制)/超时三态返回,订阅前先读现值入 from;`timeoutSeconds` 默认 300 上限 600(ev 阻塞占住 worker,比 watch 的 3600 收紧);仅当前桌面,batch/sequence 不含 ev。**实测注记**:本机 UIA default provider 对 Win32 HWND 控件既不暴露 ValuePattern 也不转发 PropertyChanged(与 0.6.0 记录的「Button 退化成 Pane」同源),此类环境下 ev 会一直等到超时,文案已提示退回 watch(轮询,实测可用);订阅/超时/停止标记/worker 协议路径全部实测通过,测试脚本 scripts/test-ev.mjs。
- 0.11.6(2026-12-22):插件列表显示——补 `locale/zh.json` 与 `locale/en.json`(`meta.title` / `meta.description`),DSH 面板的插件列表读 locale 的 `meta` 而非 `dsh-plugin.json` 的 `x-display`(后者从未生效,保留不删);列表从此显示中文名「桌面控制套件」与一句话描述。无代码改动。
- 0.11.5(2026-12-22):修拦截返回值——执行位置确认与提交授权的拦截从裸字符串改为 `{ok:false, text}`;补回模式升级重问(后台→接管视为新的授权,0.11.1 简化时误删);确认选项文案改为两种场景通用。
- 0.11.4(2026-12-22):文档重构——README 语言全面升级,变更记录合并(0.8.0–0.11.3 并入下一条)。无代码改动。
- 0.11.3(2026-12-22):安全模型的集中升级,并收束此前数个迭代。**提交类动作一次授权**:`type` 下单/支付文字(提交订单、立即购买、确认支付、去结算等)、`click`/`invoke` 提交类按钮(提交、支付、付款、下单、结算、checkout、pay now、submit)首次执行即拦截,`ask_user_question` 问过用户后带 `submitOk:true` 重试,同窗口(或同隐藏桌面)任务内放行——与执行位置确认相互独立的两道闸。**执行位置确认简化**(0.11.1):确认一次全任务有效,删除 30 分钟时效与抢占重问(`CONSENT_TTL_MS` / `TAKEOVER_REASK_COUNT` / `TAKEOVER_REASK_WINDOW_MS` 及对应环境变量),提交类拦截与「后台不碰剪贴板」两条硬规则不变。**性能与架构**(0.10.0):batch 序列下沉 worker 内循环(消逐步管道往返)、watch 盯值、ListWindows 系统壳窗口过滤、遮挡检测、UIA CacheRequest 树遍历加速。**读屏与面板**(0.8.0 / 0.9.0):shot `ocr:true` 离线识别(Windows.Media.Ocr,零 token,全文+词坐标)、桌面控制面板与 `/dsh-desktop-suite/status` 状态路由。**安全取舍**(0.9.2):移除无人值守的自动盯课,改为 agent 编排 skill(skills/screen-watch/SKILL.md)。**工程质量**:修 `watch` 的 `existsSync` 未导入,清理确认机制简化后的死分支引用,状态路由版本号改读 package.json,TOOL_DESCRIPTION 压缩 63%(估算 token 900–1159 → 330–423),纯读操作不再闪状态条(0.11.2)。
- 0.7.3(2026-12-21):`assets/icon.png`(512)改用高清源重出——`_vortex_enlarge_samples/大漩涡放大-预览512.png` 加 20% 圆角遮罩(4x 超采样),不再由 256 帧放大;`assets/icon.ico` 不变(暗核版 7 帧)。无功能改动。
- 0.7.2(2026-12-21):图标换成工具在用的圆角漩涡(暗核版):`assets/icon.ico` 为该 7 帧 ico(16/24/32/48/64/128/256),`assets/icon.png`(512)由同一帧放大;npm 包同步。无功能改动。
- 0.7.1(2026-12-21):`package.json` 补 `repository` 字段指向 GitHub 仓库(目录可关联 npm 映射);`assets/icon.png` 随 npm 包发布,修 npmjs 页 README 头图;README 安装段改为 `dsh plugin add` 优先、手动接入降为备选。无功能改动。
- 0.7.0(2026-12-20):确认策略加时效与抢占上限——距上次确认超 30 分钟重新询问(`DSH_DESKTOP_SUITE_CONSENT_TTL_MS`),接管模式连续 3 次抢鼠标键盘后重问(`DSH_DESKTOP_SUITE_TAKEOVER_REASK`),环境变量可调;补验证脚本与文档。
- 0.6.0(2026-12-19):新增 `read`(读窗口/控件文字,provider 退化时 Name 兜底,实测 winver 与经典 MessageBox 可读)与 `invoke`(按 ref/可见名触发默认动作;托管 UIA 的 client-side provider 在本环境不可用——注册抛 NRE、Button 全退化成 Pane patterns 恒空——所以 pattern 链失败后对 Button 类走 BM_CLICK 窗口消息兜底,实测关掉 MessageBox)。顺带修聚合 read 漏掉目标控件自身文字的问题。
- 0.5.0(2026-12-18):三项提速。① 预编译程序集 `lib/native/DesktopSuite.dll`(`DesktopSuite.cs` + `build.ps1`),UIA `tree`、窗口枚举、隐藏桌面 `CreateProcess`、桌面枚举搬进 C#;② 隐藏桌面改为每桌面按需常驻 worker(`hidden.ps1` 的 `worker` 动作),热态 `tree` 由约 1 秒降到 1–4ms、`shot` 约 80ms,首个动作约 0.75 秒;③ 修 CLR 网络位置程序集加载失败导致回退现场编译的问题(改为字节加载,0x80131515),修 UIA 首次 C# 遍历约 1.2 秒的冷启动(启动时 PowerShell 预热 RootElement);顺带修 `list_desktops` 桌面名只显示首字母(`EnumDeskProc` Unicode 封送)与 worker stdin UTF-8 读中文乱码;版本号、清单与 README 同步。
- 0.4.0(2026-12-18):`act.ps1` 新增 `-Worker` 常驻模式(逐行 JSON 协议、异常统一转 `{ok:false,error}` 不退出);Node 侧加 `ActWorker`(预启动、串行队列、超时重置、闲置回收、崩溃自动重启);当前桌面 list_windows/tree/click/type/key/scroll 从每次约 475ms 降到 worker 内 15–26ms;顺带修 tree 的 `count` 在嵌套函数里恒为 0;版本号、清单与 README 同步。
- 0.4.1(2026-12-18):内存换速度——worker 默认常驻不回收(`DSH_DESKTOP_SUITE_IDLE_MS` 默认 0);`shot` 并入 act worker(当前桌面约 90ms,隐藏桌面仍走 `shot.ps1`);`list_windows` 取进程名改用 `Process.GetProcessById`。
- 0.4.2(2026-12-18):清理冗余——删除已被 `act.ps1 shot` 取代的 `shot.ps1`(隐藏桌面截图改走隐藏桌面里的 `act.ps1`);移除从未用过的 `config.enabled` 分支;`list_windows` 枚举搬到 C# `DS.Dsk.ListWindows()`(实测 warm 13–19ms);修正注释中「截图仍是一次性进程」的过期说法。
- 0.3.0(2026-12-18):动鼠标键盘/起程序前先询问用户去哪个桌面;`click`/`type`/`key`/`scroll`/`launch` 未传 `mode` 也未传 `desktop` 时返回询问选项;新增常驻 guidance 注入 system prompt;工具描述与 README 同步。
- 0.2.0(2026-12-18):新增统一 `mode`(background 默认 / takeover)、`desktop` 隐藏桌面、`launch`/`close`/`list_desktops`;act.ps1 重写;实测零鼠标抢占后台点击/输入/滚轮/按键与隐藏桌面启动。
- 0.1.0:初版 list_windows / tree / click / type / key / scroll / shot。

## 发布脚本

`scripts/publish.ps1`(配 `scripts/publish.cmd` 包装器)不走 git push,用 REST API 建仓、传文件,内容未变的文件自动跳过。本仓库即由此脚本发布。

```
publish.cmd -Repo 用户名/仓库名 -Dir 本地目录 [-Message 说明]
```

凭据走 `GH_TOKEN` 环境变量或 git credential(与 git push 同源)。
