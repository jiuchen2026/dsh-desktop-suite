# dsh-desktop-suite

<img src="assets/icon.png" width="96" align="right" alt="dsh-desktop-suite 图标:奇点漩涡">

![npm](https://img.shields.io/npm/v/dsh-desktop-suite) ![license](https://img.shields.io/npm/l/dsh-desktop-suite) ![platform](https://img.shields.io/badge/platform-Windows-blue) ![node](https://img.shields.io/node/v/dsh-desktop-suite) ![dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)

**给 AI 一双手——在 Windows 上，毫秒级、看得懂、不抢你的鼠标。**

**综合水平目前较高，token 花费市面较低**——执行快、稳得住、决策连着跑：能力全收在一个工具里，读屏先走本地离线 OCR，一次决策连着跑多步；干同样的活，步数更少、token 更少、速度还更快。

- **快**：UIA 控件树 1–4 ms、窗口枚举 13–19 ms、截图 80–90 ms（330 控件窗口热态实测）
- **全**：一个 `desktop_suite` 工具、16 个动作——窗口枚举、控件树、读文字、触发控件、点击、输入、按键、滚轮、离线 OCR、截图、批量、等值、盯属性、启停进程、列桌面、状态灯
- **稳**：预编译 C# 热路径 + 常驻 PowerShell worker；1.0.0 全量回归 click×200、type×30、key×50、混合 300 次，零错误
- **不打扰**：后台操作不抢焦点、不碰剪贴板；完整自动化可整体迁入隐藏桌面，窗口从不进入你的交互屏幕
- **省**：只注入一个 `desktop_suite` 工具（描述 471 字符，约 330–423 token，压缩前 900–1159 token，少约六成）；读屏走本地离线 OCR，返回文字加词坐标，单次约 50–200 token 级；batch 一次决策连跑多步，watch / ev 在插件内等变化，少截屏、少轮询
- **看得见**：屏幕四边一圈呼吸光带实时显示它在干什么——青=执行中、绿=任务成功（闪 5 秒后熄灭）、琥珀=等你确认/等你停手、红=失败、白=后台；青/白底色闲置 3 分钟没有新动作就自动熄（动作一多自动续期），红/琥珀常亮到被处理，也可用 lamp 的 color:"off" 随手熄
- **有边界**：动键鼠前先问你去处，提交/支付类动作二次确认，连续失败 6 次自动暂停——该有的闸门一个不少，多余的打断一次没有
- **零依赖**：`dsh plugin add dsh-desktop-suite` 即装，无 npm 依赖、无原生编译


全部能力收束在单一工具 `desktop_suite` 之下:窗口枚举、控件树、读文字、触发控件、点击、输入、按键、滚轮、OCR 读屏、截图、进程的创建与终结。凡涉及鼠标键盘或进程创建的调用,插件坚持授权先于动作——当前桌面后台、当前桌面接管,或独立隐藏桌面,去处由用户裁决,不设默认。

## 桌面控制面板（0.9.0 起）

侧栏新增「桌面控制」面板:插件能力总览、三种执行位置的规则说明、授权边界与盯守编排 skill 的入口指引。面板只做静态总览,不轮询宿主状态;盯守由 agent 编排,关面板不影响。

## 定位:与同类方案的距离

| 方案 | 依赖 | 作用范围 | 控件级定位 | 后台不抢焦点 | 隐藏桌面 |
|---|---|---|---|---|---|
| Selenium / Playwright | 需要 webdriver | 仅浏览器 | ✓(浏览器内) | ✗ | ✗ |
| PyAutoGUI | Python + 依赖 | 全屏坐标 | ✗ | ✗ | ✗ |
| nut.js | 需原生编译 | 全屏坐标 | ✗ | ✗ | ✗ |
| **本工具** | **零依赖** | **全桌面** | **✓ UIA ref** | **✓ background** | **✓** |

一句话：执行、稳定、决策三段全打满——单工具、单进程、零依赖。

## 实测性能 — 常驻 worker 热态

| 操作 | 延迟 |
|---|---|
| UIA 控件树(330 控件窗口) | 1–4 ms |
| list_windows 枚举 | 13–19 ms |
| 窗口截图(PrintWindow) | 80–90 ms |
| 冷启动(首次动作) | ~0.5 s |

## 优化实测（本家数据，优化前后对比）

| 指标 | 优化前 | 优化后 |
|---|---|---|
| takeover type（剪贴板粘贴） | 平均 1481 ms | 平均 379 ms（p50 341，最大 498） |
| 空闲检测 idle | 每步另起一个 pwsh 进程（300–500 ms 级） | 常驻 worker 热态 2–3 ms |
| 工具描述 | 1288 字符（约 900–1159 token） | 471 字符（约 330–423 token，-63%） |
| 读屏文字 | 截图交给模型看（约 1000–3000 token/帧） | 本地 OCR 返回文字+坐标（约 50–200 token/次） |

回归测试：click×200、type×30、key×50、混合 300 次，零错误。

## 安全模型:授权先于动作

设计立场只有一句:有真实世界后果的动作,默认答案是「不」。

`click` / `type` / `key` / `scroll` / `launch` 这五个动作,既没传 `mode` 也没传 `desktop` 时会被拦下,返回一段选项文本,由模型调 `ask_user_question` 询问。用户选完,带着明确选择重试:

| 用户选择 | 重试时传的参数 | 实际行为 |
|---|---|---|
| 当前桌面·后台(推荐) | `mode:"background"` | 不抢鼠标、不抢前台、不碰剪贴板 |
| 当前桌面·接管 | `mode:"takeover"` | 真实鼠标键盘,会抢前台;只在用户明确选了这个才用 |
| 隐藏桌面 | `desktop:"dsh-work"`(或用户指定的名字) | 在独立非输入桌面里后台新开/操作,不打扰当前桌面 |

确认一次,整个会话有效(0.11.1 起):不再 30 分钟过期、不设抢占重问——授权一次后,后续会动鼠标键盘的动作直接执行,不反复打断你;插件卸载或 DSH 重启后重新确认。从后台切到接管仍视为新的授权:更重的动作,要更明确的同意。

读操作 `list_windows` / `list_desktops` / `tree` / `read` / `shot` 不需要先选去处。插件另向 DSH 注册一条常驻 guidance(`section:"desktop-suite-where"`,`order:"TOOLS_SDK"`,随工具可用性进出 system prompt),让每个对话里的模型都记得这条规矩。

### 提交类动作的一次授权(0.11.3 起)

支付与下单拥有独立的第二道闸:确认过去处,不等于同意下单。

- **拦截范围**:`type` 写入明确的下单/支付文字(提交订单、立即购买、确认支付、去结算等),`click` / `invoke` 目标控件名是提交类按钮(提交、支付、付款、下单、结算、checkout、pay now、submit 等)。
- **流程**:首次命中即拦下,返回一段引导,由模型调 `ask_user_question` 问用户;用户同意后带 `submitOk:true` 重试,同窗口(或同隐藏桌面)的提交类动作整个任务不再拦。
- **边界**:用户拒绝或未应答就停,换参数绕过属违规;按控件名匹配,坐标点击无法判定,不拦。

两个常驻 PowerShell worker 各占约 80MB 内存换毫秒级响应;要自动回收可设 `DSH_DESKTOP_SUITE_IDLE_MS` 为正数毫秒。

**桌面控制可视化**：只要在用桌面控制，屏幕四边一圈呼吸光带就亮着（中央零遮挡——Windows.Graphics.Capture 黄框与 macOS 屏幕共享绿框的同类模式，不抢焦点、鼠标穿透）；青/白底色常亮，插件停用/重载或手动熄灯才灭。

| 颜色 | 状态 | 呼吸 | 感觉 |
|---|---|---|---|
| 青 | 执行中（接管） | ±25 / 5 秒周期 | 余光级微呼吸，盯着看才察觉 |
| 绿 | 任务成功 | 快闪 5 秒后熄灭 | 靠「颜色变了+消失」抢注意 |
| 琥珀 | 等你确认 / 等你停手 | ±60 / 2 秒周期 | 明显但不刺眼，知道有人在等 |
| 红 | 警告 / 错误 | ±70 / 2 秒周期 | 最醒的一档 |
| 白 | 后台（background 与隐藏桌面） | ±20 / 5 秒周期 | 几乎静态，不打扰 |

常驻态（青/白）呼吸压到知觉阈值下，抢注意的活全交给「颜色切换」这个事件本身。动作成功保持底色不变；绿只属于「任务成功」——模型在任务完成时调 `lamp(color:"green")` 显式触发，绿闪 5 秒后熄灭（不回底色）。青/白底色闲置 3 分钟没有新动作自动熄灭（每个动作都会续期，正在跑 watch/ev 这类长活不会中途灭掉；1.2.6 起，治「任务做完忘了熄灯、光带亮一晚上」），插件停用/重载也会熄灯；琥珀（等你确认/等你停手）与红（错误未处理）常亮到被接管——它们是要人注意的信号，不参与自动熄；`lamp(color:"off")` 可立即熄灯。光带随插件进程退出而灭。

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
| click | background:`window+ref` 先走 UIA 控件模式,不行 PostMessage;或 `x,y` 屏幕坐标按落点窗口 PostMessage。takeover:`x,y` 或 `window+ref`(用最近 tree 缓存换算),真实鼠标点击。`relative:true` 时 `x,y` 是窗口内千分比(0-999,500,500=正中),执行时实时换算,窗口挪过也不点偏,两模式通用 |
| type | background:`window+ref`,ValuePattern 优先、WM_SETTEXT 兜底,**整体替换**该控件内容。takeover:`window+text`,剪贴板粘贴到当前焦点(会先找 Edit/Document 控件 SetFocus) |
| key | background:`window`(可配 `ref`) + `keys`,支持 enter/esc/tab/方向键/F1-F12/单字符与 ctrl/shift/alt 组合,PostMessage。takeover:两模式同用加号组合语法(ctrl+l / enter / f5 / shift+tab;内部转 SendKeys),不支持 win 键 |
| scroll | `x,y` + `amount`(正=上滚,负=下滚,默认 -3);background 发 WM_MOUSEWHEEL,takeover 用真实滚轮 |
| shot | 窗口截图存 PNG(PrintWindow,遮挡无关);不带 `window` 时全屏。隐藏桌面里必须带 `window`。加 `ocr:true` 用 Windows 自带 OCR 识别图内文字(离线零依赖,返回全文+每词坐标),「看一眼页面写什么」不用开视觉模型;中文会被逐字分词,代码里匹配前请压平空格 |
| launch | 不带 `desktop` 在当前桌面起进程(detached);带 `desktop` 在隐藏桌面起,返回 pid |
| close | 按 pid 结束进程(launch 的返回值里有 pid) |
| batch | 批量动作:一次调用顺序执行多个动作(agent 决策一次本地连跑),每步结果逐条返回,失败即停;省略 mode 的子步骤继承顶层 mode,takeover 序列执行前礼貌让路(用户停手 10 秒继续,55 秒等不到暂停亮琥珀) |
| watch | 盯值:阻塞等待某控件文字变化,变了立即返回新旧值(最长 1 小时,标记可终止) |
| ev | 盯属性:订阅控件 UIA 属性变化(PropertyChanged + win-event 双通道),属性值变了返回新旧值;timeoutSeconds 最长 600 秒;阻塞等待,不能进 batch |
| lamp | 状态灯信号：`color`=green(任务成功，绿闪 5 秒后熄灭)/red(警告错误，常亮)/amber(等你确认)/cyan/white(执行/后台底色，闲置 3 分钟自动熄)/off(立即熄灯) |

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

DSH 会把 `dsh-desktop-suite` 加进 profile 的依赖与 `dsh.profile.bundles`,重启 DSH 或重载插件后 `desktop_suite` 出现在工具表。刚发布的版本如果没被解析到,显式带上版本号就行:`dsh plugin add dsh-desktop-suite@1.1.0`。要求 DSH >= 0.2.0(`engines.dsh`);插件带 `os: ["win32"]`,只支持 Windows;零 npm 依赖。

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
- **win 键不支持**(SendKeys 无 Win 键语法,background 也拒绝);key 两种模式统一加号组合语法(ctrl+l / enter / f5),takeover 内部转成 SendKeys。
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

- 1.2.18(2026-12-28):**CI 自动发布**——接入 npm Trusted Publishing(OIDC 免 token):推 v* 标签自动跑 GitHub Actions 发布到 npm(workflow 见 .github/workflows/publish.yml),本机 npm publish 的认证限制不再阻塞发版。

- 1.2.17(2026-12-27):**收尾修**——1.2.15 的「画面没变」返回对象带了 changed 属性,工具输出 schema 不收(additionalProperties:false),盯守第二次 shot 直接报 invalid output——删掉该属性,只留文字说明。onlyChanges 全链路实测通过。

## - 1.2.16(2026-12-27):**四处审查修复**——授权与计数按会话隔离(consent / submitConsent / 连续失败计数从模块级全局改为按会话 id 的 Map,同进程多个对话不再互相串授权、串暂停);click takeover 的 verify 去掉自动补点(只在点后 250ms 比对画面指纹并回报 verified,样式没变不再重点一次,避免重复触发有副作用的按钮);click takeover 改为先切前台窗口再 Get-PointHit 吸附(被遮挡窗口的控件不再把点击带偏);stop 动作一次写全三份停止标记(batch / watch / ev),且停止标记文件名带进程号,多个 DSH 实例互不踩。

- 1.2.15(2026-12-27):**审查后的接线修复**——把 1.2.x 新能力里传到 worker 却半路掉线的参数接通:key 加号组合改发 SendKeys 记号并带 keysIsSendKeys 标志(不再二次解析,shift+tab / ctrl+shift+a 不再丢 Shift);click 的 relative / verify 与 shot 的 onlyChanges 下沉到 worker(takeover click 文案带命中与点后校验);wait 与 batch 内 wait 把 Node 端 worker 超时放宽(此前 20 秒就被杀,等 timeoutSeconds 是空话);batch 提交拦截改为逐步骤检查全部命中步骤(submitOk 一次放行会记账每个窗口);TOOL_DESCRIPTION 去重(actionability 段重复了一行)。mock 26 项全过。

- 1.2.14(2026-12-27):**shot 变化检测**——shot 新增 onlyChanges 参数:截图后算 SHA256 与同窗口上一次比对,没变只回「画面没变」不 OCR 不读图,变了才返回完整结果;画面盯守循环(轮询 shot+ocr)里,页面不动时每轮省掉一次读图与 OCR。实现放在 act.ps1(worker 常驻内存记每窗口哈希),act.ps1 的 shot 输出补 hash/changed 字段,index.js 只做文案收尾。顺带修:apply_patch 重写 act.ps1 时弄丢了 UTF-8 BOM,PowerShell 5.1 按 GBK 读中文注释导致整个脚本解析失败(list_windows 都起不来)——补回 BOM(教训:改 ps1 文件后必须确认 BOM 还在)。

- 1.2.12(2026-12-27):**窗口与 ref 元素跨调用缓存**(借鉴玖旋面板 listTabsCached 的「缓存值+活性校验+失效重建」思路)——worker 常驻进程里,窗口查找与 ref 下钻先试上次找到的 UIA 元素引用:引用活着就直接用(UIA 引用是运行时对象引用,界面改版后读到的 Name/位置自动是新值),死了(ElementNotAvailable)才剔除重找;上限 32/64 条,满了重建;tree/FindElByRef 共用窗口缓存。热态 bench(同一受控 Edge 三轮):后台点击 26-150ms 抖动 → 16ms 恒定,tree 22-28 → 15ms,invoke 25-33 → 16-19ms,shot 29-32 → 16-17ms;连续操作同一控件的盯守/翻页场景收益最大。

- 1.2.11(2026-12-27):**actionability 三件套 + 修深 ref 点不到的老毛病**(借鉴 Playwright)——click/type/invoke 的后台模式支持 waitMs(元素没出现(ref 过期/界面加载中)时最长等多少毫秒,每 200ms 重试再报错)与 name 精确重找(ref 失效自动按可见名找一遍,结果带 refound 提示);waitStable 默认开,动手前确认元素位置框连续两轮不动,动画或加载中的元素报「一直在动,没敢动手」而不乱点。根因修复:ref 下钻与 tree 此前是两套读法(PS 侧无缓存 FindAll vs C# 缓存 CacheRequest),深层孩子数不一致导致 tree 给的深 ref 从第 4 段起必断;现在 Get-TargetElement 改走 C# FindElByRef(与 tree 同一套缓存读法),实测 tree 深层 ref 直接点得中。DesktopSuite.dll 重编(csc,23552 B)。

- 1.2.10(2026-12-27):**面板文案改版**——侧栏「桌面控制」总览整个换新:副标题定为「让 AI 的手指够到整张桌面」,点出三件核心(控件级定位、后台出手、隐藏桌面隔离);七条能力逐条打磨,保留必要的状态说明(光带青/白闲置 3 分钟自熄、授权一次放行),删掉多余的解释括注;盯守与安全边界两段重写成人话,盯守收在「每一步都经模型确认,随时说『停』」;开源行顺手带上面板版玖旋·网页自动值守台。同日历经加解释又按反馈瘦身,最终收敛成这版。纯文案,逻辑未动。
- 1.2.7(2026-12-27):**修 issue #3 takeover 确认死循环**——从 background 切 takeover 被拦后,模型问过用户、重试仍被拦(consent.mode 停在 background,确认结果无处落地,永远过不去)。新增 `consentOk:true` 参数:拦截消息/守则/工具描述都指明「用户确认选接管后重试带 consentOk:true」,插件接住后更新授权放行,同会话后续接管动作不再拦;对齐 submitOk 的「一次放行」语义。
- 1.2.6(2026-12-26):**常驻底色闲置自熄**——青/白停 3 分钟没有新动作自动熄灯(每个动作自动续期,watch/ev 长跑中靠 busy 标记不误灭;红/琥珀保持常亮,绿本来 5 秒自灭)。治「任务做完模型忘了 lamp off,光带亮一晚上」的实况(用户实测:汇报完忘熄灯,白灯常亮 8 小时)。README/工具描述/守则文本同步。
- 1.2.5(2026-12-25):状态灯两处自愈 + 侧栏入口图标补漏。**ULW 静默失败自愈**:`UpdateLayeredWindow` 返回值此前从未检查——实测熄灯后重亮会出现「窗已 Show 但内容透明」的瞬态故障(光带不画,黑屏上以为灯没亮,直到下一次颜色切换重建 memDc 才恢复,期间持续数分钟);现在类内记录 LastOk,失败帧立即用当前 bitmap 重建 memDc 重画,失败写 `$env:TEMP\dsh-desktop-suite-lamp.log` 留证。**可见性自愈**:tick 每帧校验窗 Visible 与 isOff 是否脱节,Hide/Show 丢失 50ms 内拉回。**侧栏入口图标**:client.js NavIcon 补成 1.2.4 的线性风格(显示器+光标)——1.2.4 只改了概览页 data URL 与 assets/icon.png,侧栏「桌面控制」入口还是旧漩涡图。
- 1.2.4(2026-12-25):概览页与插件管理器图标改为线性风格(显示器+光标,圆角描边),与侧栏其他插件图标风格统一;README 特性行的状态光带文案同步 1.2.2 语义(「空闲 30 秒熄灯」为 1.2.2 前行为);功能不变。
- 1.2.3(2026-12-25):修两处 Web 面板图标不显示(感谢 wang123789ab 在 issue #1/#2 的完整分析)。**client.js 补 `inject: ['slots']`**——Cordis 4.x 要求先声明服务注入,否则读取 ctx.slots 抛 `cannot get property "slots" without inject`,侧栏「桌面控制」面板无法出现。**概览页图标改 data URL 内嵌**(64×64 PNG base64)——原相对路径 `assets/icon.png` 在页面地址下解析成 404。**插件管理器图标修复**:`exports` 增加 `"./icon": "./assets/icon.png"`(此前 require.resolve 被 exports 拦下,读不到顶层 icon 字段);`assets/icon.png` 512×512/369 KB 超 DSH 256 KiB 图标上限,重采样为 256×256/113 KB。概览页「状态光带」文案同步 1.2.2 语义(30 秒自动熄灯已删)。
- 1.2.2(2026-12-25):白灯可见性 + 状态灯不再自动熄。**白灯提亮**:后台底色 white 的边缘 alpha 95→165、呼吸基线 150→165 幅度 20→30——此前后台光带淡到肉眼几乎不可见(用户实测「白灯在后台也不亮」);白色仍比青灯稍透明,后台动作看得到但不抢注意力。**取消 30 秒闲置熄灯**:删 armLampIdle 整套机制——青/白底色常亮,直到换色或 lamp(color:"off") 手动熄;琥珀/红/绿各自语义不变(琥珀等确认、红等处理、绿闪 5 秒自灭)。
- 1.2.1(2026-12-24):复查修两处 1.2.0 引入的边界问题。**指纹负坐标**:Get-RegionFingerprint 此前把抓取区左上角钳在 0——多屏副屏(X 为负)时指纹区域和点击点对不上,verify 可能漏检界面变化;现在直接用虚拟屏坐标(CopyFromScreen 原生支持负值),指纹区域始终以点击点为中心。**verify 时序**:before 指纹此前在 Focus-Window 之前抓——目标窗口被遮挡时,「切到前台」本身就会改画面,激活效果会被算成点击效果(误报 verified);现在 before 在焦点切换之后抓,指纹比对只反映点击本身。
- 1.2.0(2026-12-24):条件等待 + 点击吸附双校验 + 安全桌面拒绝 + batch 可中止(设计部分参考 dsh-desktop-sidecar)。**wait 条件等待**:新增 wait 动作(waitFor:windowOpen / windowClose / text / still / idle)——等窗口出现/关闭、等控件文字含指定子串(TextPattern→ValuePattern→Name 三连读)、等画面安静(点位周边 96x96 指纹连续两次一致)、等用户空闲;250ms 轮询,timeoutSeconds 默认 30 上限 120,batch 内自动钳到 30 秒,别再用固定 sleep 猜。**点前吸附**:takeover click 执行前 UIA FromPoint 问系统「这一点是谁」,落在面积小于 25% 屏的真控件上就吸附到控件中心再点(大容器不吸,防止吸到窗口客户区),命中控件名随结果 hit 字段返回;点「大概位置」不再碰运气。**verify 双校验**:click(takeover) 加 verify:true,点后 250ms 抓同点位指纹,界面没变自动补点一次,仍没变在结果 verified 字段明说(不谎报成功)。**锁屏/UAC 拒绝**:每次 takeover 的 click/type/key/scroll 执行前 OpenInputDesktop 查当前输入桌面名,不是 "Default"(=锁屏 Winlogon / UAC 安全桌面)一律拒绝并说明,不对安全桌面乱按。**batch 可中止**:sequence 支持 stopFile,每步前检查;新增 stop 动作写停止标记,正在跑的 batch 下一步前停下(stopped:true),batch 开始时自动清旧标记;sequence 返回加 total。
- 1.1.3(2026-12-24):batch 补礼貌让路 + click 窗口千分比。**让路补漏**:单步 takeover 有 politeWait(用户动鼠标键盘就亮琥珀,停手 10 秒继续,55 秒等不到暂停转问),但 batch 序列下沉 worker 后循环里没有同款检查——连跑期间用户动鼠标键盘没人让;现在 sequence 循环里 takeover 步骤执行前查 GetLastInputInfo,忙就写状态文件亮琥珀等让路,55 秒等不到把该步标 fail 暂停序列、琥珀保持(由调用方转 ask_user_question 重选控制方案),等到了切回青继续执行。**顺手修一个静默降级**:此前 batch 的 steps 原样发 ps1,Invoke-Action 对省略 mode 的子步骤一律按 background 执行——顶层 mode:"takeover" 的 batch 子步骤没显式写 mode 时,确认闸收了接管授权、ps1 却按后台跑;现在 JS 下沉前把顶层 mode 补进省略的子步骤。**click 相对坐标**:新增 relative:true——x,y 按 window 窗口宽高千分比(0-999,500,500=正中)执行时实时换算成屏幕坐标,窗口被挪动/滚动过、换台分辨率都不点偏,不依赖 tree 缓存;background 走原 PostMessage 路径(自绘窗口不用 takeover 也能点),takeover 用真实鼠标,返回的 at 里带 rel= 原始千分比。politeMs/politeWaitMs 为 sequence 内部测试注入口,不传用默认值。
- 1.1.2(2026-12-23):灯逻辑补漏——batch 子步骤失败现在会亮红常亮(此前 sequence 返回 ok 恒 true,子步骤失败只进文本不亮灯);ev 阻塞等待期间不再被闲置计时熄灯(ev 不走 call,此前等 30 秒会灭),命中/超时返回后重新开始闲置计时;状态灯进程 exit/error 只清自己的引用(旧进程迟到事件不再把新进程引用置空);keys 参数说明与现行两模式统一加号组合语法对齐。
- 1.1.1(2026-12-23):清单元数据收尾——`package.json` 声明 `engines.dsh >= 0.2.0`(修市场「未声明宿主要求」标签);README/面板/工具描述同步现状(16 个动作、补 ev 行、key 两模式统一加号组合语法、安装例版本、面板静态总览说明、描述补 batch/watch/ev/lamp、keywords、skill 补 watch/ev 提示)。
- 1.1.0(2026-12-23):「又快又准又稳」终版,收束 0.12.0–1.1.0 全部改动。**连续性优化**(1.0.0):takeover 前台切换从固定 sleep 改轮询(已在前台零等待、最小化恢复不再死等),Focus-Content 按 hwnd 缓存 UIA 元素,type 前置等待 600→100ms,click/scroll 间隔压到 20-30ms;GetLastInputInfo 空闲检测进常驻 worker(热态 2-3ms,不再每步起 pwsh);循环保护(连续失败 6 次暂停一轮并提示,只防错误雪球)。**礼貌让路**(0.12.9/0.12.10):接管前查输入空闲,用户 10 秒内动过鼠标键盘就亮等待光带让路,停手满 10 秒再执行,55 秒仍不停手则转 ask_user_question 让用户重新选去处。**安全与修复**:修掉 batch 绕过确认与提交拦截的漏洞(子步骤写动作同过去处确认、提交类短语先拦、mode 不一致直接拒,0.12.8);webServer 注入裸调 effect() ReferenceError 修复;watch 期间绿光带被每秒 read 无限续期修复;launch 补状态条;exports 缺 "." 导致 DSH 下 import 失败修复(0.12.5);发布包编码事故(仓库内带中文的 act.ps1/statusbar.ps1 统一 UTF-8 BOM,0.11.3 起发布版曾全部乱码,0.12.0);状态条 spawn 的 detached 秒退修复(0.12.7);DPI 感知(SetProcessDpiAwarenessContext,1.5x 屏点击与截图不再偏移);key takeover 统一加号语法(ctrl+l 不再被当字面打出);type/key 返回如实报告「已发送未校验」、Chromium/WebView2 提示改走 CDP、tree 结果稀疏提示自绘窗口、invoke 支持 nth(0.13.0)。**ev 盯属性**(0.12.0–0.12.2):订阅 UIA PropertyChanged + win-event 双通道(退化 provider 机器也能命中,回调泵消息、idObj 不过滤),timeoutSeconds 上限 600s,sequence/batch 拦截,无 HWND 防护,退化 UIA 不禁订阅。**状态光带**(0.12.6–1.0.7):切色判定落地(执行中亮青,完成切绿/红,拒绝路径不亮条);灯语义定稿——青(执行中)/白(后台)为常驻底色,任务成功由 lamp 触发绿灯快闪 5 秒后熄灭,青/白底色闲置 30 秒自动熄灯(DSH_DESKTOP_SUITE_LAMP_MS 可调),红/琥珀(错误/等你确认)不算闲置、常亮到被接管,lamp 新增 color:"off";切色不再 kill/spawn——灯进程常驻读状态文件,颜色/透明度/呼吸参数 260ms ease-out 过渡;底边光带加厚到 42px;插件停用/重载清理灯进程,模块加载不再点亮。**图标与列表**:package.json 补 icon 字段指向大漩涡 assets/icon.png(1.1.0 发布版已随包带上);插件列表中文名与描述补 locale(0.11.6)。**文档**:README 安装节补 screen-watch 技能手动拷贝(DSH 只扫固定技能根);已知限制补 Chromium/WebView2 键盘通道、坐标口径、OCR 定位。 **收尾自检**(1.0.8):修 batch 子步骤省略 mode 时按默认 background 误判「mode 不一致」而拒(没写就继承顶层);子步骤显式 desktop 必须与顶层一致;子步骤省略 mode 时参数预检按顶层 mode 判;旧 worker 迟到的 exit/error 不再清空新进程 pending;提交拦截文案补子步骤窗口名与未指定窗口兜底。 **文案与数据**(1.1.0):README 补 token 节省与优化前后实测(只列本家数据)——单工具描述 471 字符(约 330–423 token)、本地 OCR 读屏约 50–200 token/次、takeover type 1481→379 ms、idle 2–3 ms;措辞放低为「综合水平目前较高、token 花费市面较低」。package.json 声明 `engines.dsh >=0.2.0`(修市场「未声明宿主要求」标签)。
- 0.11.6(2026-12-22):拦截返回值改为 {ok:false, text}(0.11.5),补回后台→接管视为新授权、文案改为两场景通用;文档重构(0.11.4);插件列表补 locale/zh.json 与 locale/en.json 的 meta.title / meta.description,列表显示中文名「桌面控制套件」与描述。
- 0.11.3(2026-12-22):安全模型的集中升级,并收束此前数个迭代。**提交类动作一次授权**:type 下单/支付文字(提交订单、立即购买、确认支付、去结算等)、click/invoke 提交类按钮(提交、支付、付款、下单、结算、checkout、pay now、submit)首次执行即拦截,ask_user_question 问过用户后带 submitOk:true 重试,同窗口(或同隐藏桌面)任务内放行——与执行位置确认相互独立的两道闸。**执行位置确认简化**(0.11.1):确认一次全任务有效,删除 30 分钟时效与抢占重问及对应环境变量,提交类拦截与「后台不碰剪贴板」两条硬规则不变。**性能与架构**(0.10.0):batch 序列下沉 worker 内循环(消逐步管道往返)、watch 盯值、ListWindows 系统壳窗口过滤、遮挡检测、UIA CacheRequest 树遍历加速。**读屏与面板**(0.8.0 / 0.9.0):shot ocr:true 离线识别(Windows.Media.Ocr,零 token,全文+词坐标)、桌面控制面板与 /dsh-desktop-suite/status 状态路由。**安全取舍**(0.9.2):移除无人值守的自动盯课,改为 agent 编排 skill(skills/screen-watch/SKILL.md)。**工程质量**:修 watch 的 existsSync 未导入,清理确认机制简化后的死分支引用,状态路由版本号改读 package.json,TOOL_DESCRIPTION 压缩 63%(估算 token 900–1159 → 330–423),纯读操作不再闪状态条(0.11.2)。
- 0.7.3(2026-12-21):图标与包装收束——assets/icon.ico 为暗核版 7 帧(16/24/32/48/64/128/256),assets/icon.png(512)由高清源 4x 超采样加 20% 圆角重出(不再由 256 帧放大);package.json 补 repository 指向 GitHub 仓库(目录可关联 npm 映射),npm 页 README 头图修复;README 安装段改为 dsh plugin add 优先、手动接入降为备选;确认策略曾加时效(30 分钟重问)/抢占上限(接管连续 3 次重问,0.7.0,后 0.11.1 简化删除)。
- 0.6.0(2026-12-19):read/invoke 上线 + 预编译程序集。read 读窗口/控件文字(provider 退化时 Name 兜底,实测 winver 与经典 MessageBox 可读);invoke 按 ref/可见名触发默认动作——托管 UIA 的 client-side provider 在本环境不可用(注册抛 NRE、Button 退化成 Pane patterns 恒空),所以 pattern 链失败后对 Button 类走 BM_CLICK 窗口消息兜底,实测关掉 MessageBox;顺带修聚合 read 漏掉目标控件自身文字的问题。**预编译**(0.5.0):程序集 lib/native/DesktopSuite.dll(DesktopSuite.cs + build.ps1),UIA tree、窗口枚举、隐藏桌面 CreateProcess、桌面枚举搬进 C#,隐藏桌面按需常驻 worker(热态 tree 由约 1 秒降到 1-4ms,shot 约 80ms,首个动作约 0.75 秒);修 CLR 网络位置程序集加载失败(改为字节加载,0x80131515)、UIA 首次 C# 遍历约 1.2 秒冷启动(启动预热 RootElement)、list_desktops 桌面名只显示首字母(Unicode 封送)与 worker stdin UTF-8 读中文乱码。
- 0.4.2(2026-12-18):常驻 worker 三连——act.ps1 新增 -Worker 常驻模式(逐行 JSON 协议、异常统一转 {ok:false,error} 不退出),Node 侧 ActWorker(预启动、串行队列、超时重置、崩溃自动重启),list_windows/tree/click/type/key/scroll 从每次约 475ms 降到 worker 内 15-26ms;worker 默认常驻不回收(DSH_DESKTOP_SUITE_IDLE_MS 默认 0),shot 并入 act worker(当前桌面约 90ms,隐藏桌面仍走 shot.ps1),list_windows 枚举搬 C# DS.Dsk.ListWindows()(warm 13-19ms);删已被取代的 shot.ps1 与从未用过的 config.enabled 分支;修 tree 的 count 在嵌套函数里恒为 0、修正注释中「截图仍是一次性进程」的过期说法。
- 0.3.0(2026-12-18):统一 mode(background 默认 / takeover)与 desktop 隐藏桌面、launch/close/list_desktops 动作;动鼠标键盘/起程序前先询问用户去哪个桌面——click/type/key/scroll/launch 未传 mode 也未传 desktop 时返回询问选项,新增常驻 guidance 注入 system prompt;act.ps1 重写;实测零鼠标抢占后台点击/输入/滚轮/按键与隐藏桌面启动。
- 0.1.0:初版 list_windows / tree / click / type / key / scroll / shot。

## 发布脚本

`scripts/publish.ps1`(配 `scripts/publish.cmd` 包装器)不走 git push,用 REST API 建仓、传文件,内容未变的文件自动跳过。本仓库即由此脚本发布。

```
publish.cmd -Repo 用户名/仓库名 -Dir 本地目录 [-Message 说明]
```

凭据走 `GH_TOKEN` 环境变量或 git credential(与 git push 同源)。

## npm 自动发布（Trusted Publishing）

`.github/workflows/publish.yml` 接入了 npm Trusted Publishing（OIDC）：推 `v*` 标签即自动发布到 npm，不需要任何 npm token。发版流程：

```
# 改好 package.json 的版本号（或 npm version patch --no-git-tag-version）
git add -A && git commit -m "vX.Y.Z"
git tag vX.Y.Z
git push origin HEAD:main --tags
```

工作流先校验标签与 package.json 版本号一致，再 `npm publish --access public`；结果看仓库 Actions。npm 包设置 → Trusted publishing 里配的 GitHub 字段要与本仓库一致（user=jiuchen2026、repo=dsh-desktop-suite、workflow filename=publish.yml），并勾选允许直接 `npm publish`；配置后 2 天内要完成第一次成功发布验证。


## 反馈 / Feedback

如果这个工具帮你省了时间，欢迎顺手点个 ⭐ —— 星标是独立开发者唯一能看到的回响。

遇到 bug、想要新功能、或者想晒你用它干了什么，请开 [Issue](https://github.com/jiuchen2026/dsh-desktop-suite/issues) 或 [Discussion](https://github.com/jiuchen2026/dsh-desktop-suite/discussions)，都欢迎。
