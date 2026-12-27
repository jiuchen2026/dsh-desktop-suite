# dsh-desktop-suite · act.ps1
# 统一动作引擎:list_windows / tree / click / type / key / scroll / shot
# 输入分两种模式:
#   background(默认): UIA 控件模式 / PostMessage,不抢前台、不移动鼠标、不碰剪贴板
#   takeover:         显式接管——窗口带到前台、真实鼠标/键盘(动作完尽量把指针放回原处)
# 零第三方依赖:Windows 自带 UIAutomation + user32 P/Invoke
# 非 worker 参数走 -JsonFile(UTF-8 JSON 文件),由调用方写临时文件——绕开 stdin 管道编码的坑
param([string]$JsonFile, [switch]$Worker)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# 原生热路径:优先加载预编译的 DesktopSuite.dll(加载只需几十毫秒);
# 没有 DLL(比如只拷了脚本)时用 Add-Type 从 DesktopSuite.cs 现场编译兜底,功能一样。
$nativeDir = Join-Path (Split-Path -Parent $PSScriptRoot) 'native'
$nativeDll = Join-Path $nativeDir 'DesktopSuite.dll'
$nativeSrc = Join-Path $nativeDir 'DesktopSuite.cs'
Add-Type -AssemblyName WindowsBase
$nativeOk = $false
if (Test-Path -LiteralPath $nativeDll) {
  # 用字节加载绕过 CLR 的「网络位置程序集」CAS 拦截(Add-Type -Path 在部分机器/盘符上会抛 0x80131515)
  try { [void][Reflection.Assembly]::Load([IO.File]::ReadAllBytes($nativeDll)); $nativeOk = $true } catch { }
}
if (-not $nativeOk) {
  if (-not (Test-Path -LiteralPath $nativeSrc)) { throw "缺少原生程序集:$nativeDll(也没有源码 $nativeSrc)" }
  $nativeRefs = @(
    [System.Windows.Automation.AutomationElement].Assembly.Location,
    [System.Windows.Automation.ControlType].Assembly.Location,
    [System.Windows.Rect].Assembly.Location
  ) | Select-Object -Unique
  Add-Type -Path $nativeSrc -ReferencedAssemblies $nativeRefs
}
# 预热 UIA 客户端:先在 PowerShell 里触碰一次 RootElement,UIA 会走系统自带的快速桥;
# 若把首次调用留给 C# 遍历,进程首次树遍历要多花约 1 秒(实测 1.2s vs 0.1s)
[void][System.Windows.Automation.AutomationElement]::RootElement
# DPI awareness(0.12.3):进程声明 Per-Monitor V2 后,SetCursorPos / mouse_event / GetWindowRect
# 全部走物理坐标——否则 1.5x 缩放屏上点击被虚拟化偏 1.5 倍、shot 矩形也偏。worker 常驻进程一次声明全程有效。
[void][DS.Dsk]::SetDpiAware()
# 1.0.0:用户空闲检测(GetLastInputInfo)——礼貌让路直接问常驻 worker,不再每步起 pwsh
if (-not ([System.Management.Automation.PSTypeName]'DSIdle').Type) {
  $idleSrc = @'
using System;
using System.Runtime.InteropServices;
public static class DSIdle {
  [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO p);
  public static int IdleMs() {
    LASTINPUTINFO i = new LASTINPUTINFO();
    i.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
    if (!GetLastInputInfo(ref i)) return int.MaxValue;
    unchecked { uint now = (uint)Environment.TickCount; if (i.dwTime > now) return int.MaxValue; return (int)(now - i.dwTime); }
  }
}
'@
  Add-Type -TypeDefinition $idleSrc
}
# 1.2.0 输入桌面检查:锁屏 / UAC 提权确认时,当前输入桌面不是 "Default"——
# 写动作一律拒绝,不对安全桌面乱按(设计借自 dsh-desktop-sidecar)
if (-not ([System.Management.Automation.PSTypeName]'DSSecure').Type) {
  $secSrc = @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class DSSecure {
  [DllImport("user32.dll", SetLastError = true)] public static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
  [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool GetUserObjectInformation(IntPtr h, int idx, StringBuilder buf, uint size, out uint needed);
  public static string InputDesktopName() {
    IntPtr h = OpenInputDesktop(0, false, 0x0001);  // DESKTOP_READOBJECTS
    if (h == IntPtr.Zero) return "";
    try {
      var sb = new StringBuilder(256); uint need;
      if (!GetUserObjectInformation(h, 2, sb, 256, out need)) return "";  // UOI_NAME
      return sb.ToString();
    } finally { CloseDesktop(h); }
  }
}
'@
  Add-Type -TypeDefinition $secSrc
}
function Out-Err([string]$msg) {
  throw $msg
}

function Make-XY([int]$x, [int]$y) {
  return [IntPtr]([int64]((([int64]$y) -band 0xFFFF) * 65536) -bor (([int64]$x) -band 0xFFFF))
}

# 1.1.3:窗口内千分比坐标换算(relative:true 时 x,y 是窗口宽高的 0-999,999=右/下缘)。
# 执行时实时拿窗口矩形,不依赖 tree 缓存——窗口被挪动/滚动过、换台分辨率也不点偏
function Resolve-Relative([object]$A) {
  if (-not $A.window) { Out-Err 'relative:true 需要 window——千分比坐标按窗口宽高换算' }
  $ws = Find-WindowHwnd ([string]$A.window)
  if ($ws.Count -eq 0) { Out-Err "没找到标题含「$($A.window)」的窗口,relative 千分比没法换算" }
  $r = New-Object DS.RECT
  if (-not [DS.Dsk]::GetWindowRect([IntPtr]$ws[0].hwnd, [ref]$r)) { Out-Err "拿不到窗口「$($ws[0].title)」的位置" }
  $w = [int]($r.R - $r.L); $hh = [int]($r.B - $r.T)
  if ($w -le 0 -or $hh -le 0) { Out-Err '窗口尺寸为 0,relative 千分比没法换算' }
  $ax = [int]([Math]::Round($r.L + ($w - 1) * ([double]$A.x) / 999.0))
  $ay = [int]([Math]::Round($r.T + ($hh - 1) * ([double]$A.y) / 999.0))
  return @{ x = $ax; y = $ay; rel = "$([int]$A.x),$([int]$A.y)" }
}

# 在可见顶层窗口里按标题子串找 hwnd;返回数组(多个时第一个是 Z 序最高的)
function Find-WindowHwnd([string]$substr) {
  $found = New-Object System.Collections.ArrayList
  $cb = [DS.EnumProc]{ param($h, $l)
    if ([DS.Dsk]::IsWindowVisible($h)) {
      $sb = New-Object System.Text.StringBuilder 512
      [DS.Dsk]::GetWindowText($h, $sb, 512) | Out-Null
      $t = $sb.ToString()
      if ($t -and $t.ToLower().Contains($substr.ToLower())) { [void]$found.Add(@{ hwnd = $h.ToInt64(); title = $t }) }
    }
    return $true
  }
  [DS.Dsk]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null
  return ,$found   # 逗号防拆包:单元素时保持数组,$ws[0] 才拿得到哈希表
}

# 按 tree 的 ref 路径重新找到 UIA 元素(界面变了路径越界就报错,让调用方重新 tree)
function Get-TargetElement([string]$substr, [string]$ref) {
  # 1.2.11:下钻改走 C# FindElByRef(与 tree 同一套缓存读法,孩子数一致,深 ref 不断——
  # 旧 PS 侧无缓存 FindAll 在深层孩子数变少,tree 给的深 ref 必断,这是 tree 深了点不到的老毛病)
  $err = ''
  $el = [DS.Uia]::FindElByRef([string]$substr, [string]$ref, [ref]$err)
  if ($err) { throw $err }
  if (-not $el) { throw "没找到「$substr」的控件(ref「$ref」)" }
  return $el
}

# 1.2.11 actionability(借鉴 Playwright):动手前等元素出现并「停下来」
function Test-ElementStable($el) {
  $last = ''
  for ($i = 0; $i -lt 2; $i++) {
    if ($i -gt 0) { Start-Sleep -Milliseconds 120 }
    try { $r = $el.Current.BoundingRectangle } catch { return $false }
    if (-not $r -or $r.IsEmpty -or $r.Width -le 0 -or $r.Height -le 0) { return $false }
    $sig = "$([int]$r.X),$([int]$r.Y),$([int]$r.Width),$([int]$r.Height)"
    if ($i -gt 0 -and $sig -cne $last) { return $false }
    $last = $sig
  }
  return $true
}
# Get-ElementReady:waitMs 内每 200ms 重试拿元素(ref 过期/界面没加载完时等一等);
# ref 失败且给了 name 时按名字精确匹配重找一次(名字比索引稳,不会点错行);
# wantStable=true 时还要位置框连续两轮不动才算拿到。返回 @{el;refound;moving} 或 $null
function Get-ElementReady([string]$substr, [string]$ref, [string]$name, [int]$waitMs, [bool]$wantStable) {
  $deadline = [DateTime]::Now.AddMilliseconds([Math]::Max(0, $waitMs))
  $triedRefind = $false; $sawEl = $false
  while ($true) {
    $el = $null
    try { $el = Get-TargetElement $substr $ref } catch { }
    if ($el) {
      if (-not $wantStable -or (Test-ElementStable $el)) { return @{ el = $el; refound = $false; moving = $false } }
      $sawEl = $true
    }
    if (-not $el -and $name -and -not $triedRefind) {
      $triedRefind = $true
      try {
        $auto = [System.Windows.Automation.AutomationElement]
        $cond = New-Object System.Windows.Automation.PropertyCondition($auto::ControlTypeProperty, [System.Windows.Automation.ControlType]::Window)
        $wins = $auto::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)
        foreach ($w in $wins) {
          if ($w.Current.Name -and $w.Current.Name.ToLower().Contains($substr.ToLower())) {
            $hit = $w.FindFirst([System.Windows.Automation.TreeScope]::Descendants, (New-Object System.Windows.Automation.PropertyCondition($auto::NameProperty, [string]$name)))
            if ($hit -and (-not $wantStable -or (Test-ElementStable $hit))) { return @{ el = $hit; refound = $true; moving = $false } }
            break
          }
        }
      } catch { }
    }
    if ([DateTime]::Now -ge $deadline) { if ($sawEl) { return @{ el = $null; refound = $false; moving = $true } } else { return $null } }
    Start-Sleep -Milliseconds 200
  }
}

# 同步写 CF_UNICODETEXT 到全局剪贴板——PS5.1 的 Set-Clipboard 是 OLE 延迟渲染,
# 同进程内立即 ^v 粘贴会拿到空数据;这里真实 HGLOBAL 一次提交,无渲染回调
function Set-ClipboardText([string]$s) {
  [void][DS.Dsk]::OpenClipboard([IntPtr]::Zero)
  [void][DS.Dsk]::EmptyClipboard()
  $bytes = [System.Text.Encoding]::Unicode.GetBytes($s + "`0")
  $hg = [DS.Dsk]::GlobalAlloc([DS.Dsk]::GMEM_MOVEABLE, [UIntPtr]([UInt64]$bytes.Length))
  $p = [DS.Dsk]::GlobalLock($hg)
  [System.Runtime.InteropServices.Marshal]::Copy($bytes, 0, $p, $bytes.Length)
  [void][DS.Dsk]::GlobalUnlock($hg)
  [void][DS.Dsk]::SetClipboardData([DS.Dsk]::CF_UNICODETEXT, $hg)
  [void][DS.Dsk]::CloseClipboard()
}

# 把键盘焦点钉进内容区:窗口从最小化恢复/后台切回时,焦点默认落在菜单栏(查看(V)高亮),
# ^v 会被菜单吃掉——找第一个 Edit/Document 控件 UIA SetFocus
$script:focusCache = @{}
function Focus-Content([string]$substr, [Int64]$hwnd = 0) {
  # 1.0.0 连续性:同一窗口(按 hwnd)只做一次 UIA 子树查找,后面直接对缓存的元素 SetFocus;
  # 元素失效(捕获到异常)就清掉缓存重走完整查找
  $key = "$substr|$hwnd"
  $hit = $script:focusCache[$key]
  if ($hit) { try { $hit.SetFocus(); Start-Sleep -Milliseconds 30; return } catch { $script:focusCache.Remove($key) } }
  $auto = [System.Windows.Automation.AutomationElement]
  $cond = New-Object System.Windows.Automation.PropertyCondition($auto::ControlTypeProperty, [System.Windows.Automation.ControlType]::Window)
  $wins = $auto::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)
  foreach ($w in $wins) {
    if (-not $w.Current.Name -or -not $w.Current.Name.ToLower().Contains($substr.ToLower())) { continue }
    $editC = New-Object System.Windows.Automation.PropertyCondition($auto::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit)
    $docC = New-Object System.Windows.Automation.PropertyCondition($auto::ControlTypeProperty, [System.Windows.Automation.ControlType]::Document)
    $clsC = New-Object System.Windows.Automation.PropertyCondition($auto::ClassNameProperty, 'Edit')
    $or = New-Object System.Windows.Automation.OrCondition([System.Windows.Automation.Condition[]]@($editC, $docC, $clsC))
    $el = $w.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $or)
    if ($el) { try { $el.SetFocus(); $script:focusCache[$key] = $el } catch { }; Start-Sleep -Milliseconds 30 }
    break
  }
}

# 把窗口带到前台并验证(ALT 抖一下解前台锁;重试 3 次,失败返回 $false)——只在 takeover 模式用
function Focus-Window([Int64]$hwnd) {
  # 1.0.0 连续性:从固定 sleep 改成轮询 GetForegroundWindow(8ms 一探,最多等 120ms),
  # 已经是前台就零等待;最小化恢复后也轮询而非死等 200ms
  $h = [IntPtr]$hwnd
  if ([DS.Dsk]::GetForegroundWindow() -eq $h) { return $true }
  if ([DS.Dsk]::IsIconic($h)) {
    [void][DS.Dsk]::ShowWindow($h, [DS.Dsk]::SW_RESTORE)
    $t0 = [DateTime]::UtcNow
    while ([DateTime]::UtcNow -lt $t0.AddMilliseconds(500)) {
      if ([DS.Dsk]::GetForegroundWindow() -eq $h -and -not [DS.Dsk]::IsIconic($h)) { return $true }
      Start-Sleep -Milliseconds 8
    }
  }
  foreach ($i in 1..3) {
    [DS.Dsk]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
    [void][DS.Dsk]::SetForegroundWindow($h)
    [DS.Dsk]::keybd_event(0x12, 0, [DS.Dsk]::KEYUP, [UIntPtr]::Zero)
    $t0 = [DateTime]::UtcNow
    while ([DateTime]::UtcNow -lt $t0.AddMilliseconds(120)) {
      if ([DS.Dsk]::GetForegroundWindow() -eq $h) { return $true }
      Start-Sleep -Milliseconds 8
    }
  }
  return $false
}

# 后台按键:把简单键名/组合翻译成 VK 码
function Get-Vk([string]$k) {
  $n = $k.ToLower()
  switch ($n) {
    'enter' { return 0x0D } 'return' { return 0x0D }
    'esc' { return 0x1B } 'escape' { return 0x1B }
    'tab' { return 0x09 } 'space' { return 0x20 }
    'backspace' { return 0x08 } 'bs' { return 0x08 }
    'delete' { return 0x2E } 'del' { return 0x2E }
    'up' { return 0x26 } 'down' { return 0x28 } 'left' { return 0x25 } 'right' { return 0x27 }
    'home' { return 0x24 } 'end' { return 0x23 } 'pageup' { return 0x21 } 'pagedown' { return 0x22 }
    'f1' { return 0x70 } 'f2' { return 0x71 } 'f3' { return 0x72 } 'f4' { return 0x73 }
    'f5' { return 0x74 } 'f6' { return 0x75 } 'f7' { return 0x76 } 'f8' { return 0x77 }
    'f9' { return 0x78 } 'f10' { return 0x79 } 'f11' { return 0x7A } 'f12' { return 0x7B }
    default {
      if ($n.Length -eq 1) { return [int][char]($n.ToUpper()[0]) }
      throw "后台 key 不认识键名「$k」"
    }
  }
}

# 1.2.0 点前问系统「这一点是谁」(设计借自 sidecar):UIA FromPoint 拿落点控件。
# 面积 ≥ 25% 屏的大容器不算真控件,不吸附——只把落在小控件上的坐标吸到控件中心。
function Get-PointHit([int]$x, [int]$y) {
  try {
    $el = [System.Windows.Automation.AutomationElement]::FromPoint((New-Object System.Windows.Point $x, $y))
    $r = $el.Current.BoundingRectangle
    if ($r.IsEmpty -or $r.Width -le 0 -or $r.Height -le 0) { return $null }
    $vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $area = [double]$r.Width * $r.Height; $sArea = [double]$vs.Width * $vs.Height
    $ty = ''; try { $ty = $el.Current.ControlType.ProgrammaticName -replace 'ControlType\.','' } catch { }
    $nm = ''; try { $nm = [string]$el.Current.Name } catch { }
    return @{ name = $nm; type = $ty; cx = [int]($r.X + $r.Width / 2); cy = [int]($r.Y + $r.Height / 2);
      inRect = ($x -ge [int]$r.X -and $x -lt [int]($r.X + $r.Width) -and $y -ge [int]$r.Y -and $y -lt [int]($r.Y + $r.Height))
      small = ($area -lt $sArea * 0.25) }
  } catch { return $null }
}

# 1.2.0 点位周边指纹(96x96 抽样 144 点的 MD5)——click verify 双校验与 wait still 用
function Get-RegionFingerprint([int]$cx, [int]$cy) {
  try {
    $x0 = $cx - 48; $y0 = $cy - 48  # 不钳 0:副屏坐标是负的,指纹区域必须跟点击点对齐(CopyFromScreen 收虚拟屏坐标);区域超出虚拟屏的部分抓到黑,前后比对同区域仍自洽
    $bmp = New-Object System.Drawing.Bitmap 96, 96
    try {
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      try { $g.CopyFromScreen($x0, $y0, 0, 0, $bmp.Size) } finally { $g.Dispose() }
      $sb = New-Object System.Text.StringBuilder
      for ($yy = 0; $yy -lt 96; $yy += 8) { for ($xx = 0; $xx -lt 96; $xx += 8) {
        $c = $bmp.GetPixel($xx, $yy); [void]$sb.Append($c.R).Append(',').Append($c.G).Append(',').Append($c.B).Append(';') } }
      $md5 = [System.Security.Cryptography.MD5]::Create()
      return ([BitConverter]::ToString($md5.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($sb.ToString()))) -replace '-','')
    } finally { $bmp.Dispose() }
  } catch { return $null }
}

# 1.2.0 锁屏 / UAC 时拒绝写动作:当前输入桌面不是 "Default" 一律不上
if (-not $script:shotHashes) { $script:shotHashes = @{} }  # 1.2.13 shot 变化检测:worker 常驻内存里记每窗口上次截图哈希
function Assert-InputDesktop([string]$forAction) {
  $name = ''
  try { $name = [string][DSSecure]::InputDesktopName() } catch { }
  if ($name -cne 'Default') {
    $seen = if ($name) { "桌面「$name」" } else { '安全桌面(拿不到输入桌面名)' }
    Out-Err "系统当前不在交互桌面($seen)——$forAction 已拒绝,解锁或关掉 UAC 确认窗后再试"
  }
}

function Invoke-Action([object]$A) {
$mode = 'background'
if ($A.mode) { $mode = ([string]$A.mode).ToLower() }
if ($mode -ne 'background' -and $mode -ne 'takeover') { Out-Err "未知 mode「$($A.mode)」,可用 background / takeover" }

switch ($A.action) {

  'idle' {
    # 用户空闲毫秒数(GetLastInputInfo,零挂钩) —— 礼貌让路在常驻 worker 里查,不再每步起 pwsh 进程
    $ms = 0
    try { $ms = [int][DSIdle]::IdleMs() } catch { }
    @{ ok = $true; action = 'idle'; idleMs = $ms } | ConvertTo-Json -Compress
    return
  }

  'list_windows' {
    $list = [DS.Dsk]::ListWindows()
    @{ ok = $true; action = 'list_windows'; windows = @($list) } | ConvertTo-Json -Depth 4 -Compress
  }

  'tree' {
    $substr = [string]$A.window
    if (-not $substr) { Out-Err 'tree 需要 window 参数(标题子串)' }
    $maxDepth = if ($A.depth) { [int]$A.depth } else { 4 }
    $maxNodes = if ($A.max) { [int]$A.max } else { 200 }
    $q = if ($A.query) { [string]$A.query } else { '' }
    # 整棵控件树在 C#(DS.Uia.Tree)里遍历;PowerShell 只负责把结果转成 JSON
    $r = [DS.Uia]::Tree($substr, $maxDepth, $maxNodes, $q)
    if (-not $r.ok) { Out-Err $r.error }
    @{ ok = $true; action = 'tree'; window = $r.window; hwnd = $r.hwnd; count = $r.count; nodes = @($r.nodes) } | ConvertTo-Json -Depth 5 -Compress
  }

  'ev' {
    # 元素属性变化事件:订阅 UIA PropertyChanged(系统推送),阻塞等第一个命中。
    # 订阅前先读一遍现值当 from;C# EvWait 里等命中/停标/超时,返回用 \x1f 分隔的串。
    if (-not $A.window -or -not $A.ref) { Out-Err 'ev 需要 window + ref(先 tree 拿控件编号)' }
    $el = Get-TargetElement ([string]$A.window) ([string]$A.ref)
    $auto = [System.Windows.Automation.AutomationElement]
    $map = @{
      Value       = [System.Windows.Automation.ValuePattern]::ValueProperty
      Name        = $auto::NameProperty
      ToggleState = [System.Windows.Automation.TogglePattern]::ToggleStateProperty
      RangeValue  = [System.Windows.Automation.RangeValuePattern]::RangeValueProperty
      IsOffscreen = $auto::IsOffscreenProperty
    }
    $want = @('Value','Name')
    if ($A.props) { $w2 = @([string[]]@($A.props)); if ($w2.Count -gt 0) { $want = $w2 } }
    $propList = New-Object 'System.Collections.Generic.List[System.Windows.Automation.AutomationProperty]'
    $nameList = New-Object 'System.Collections.Generic.List[string]'
    $supported = $el.GetSupportedProperties()
    if (@($supported).Count -eq 0) { $supported = $null }  # 退化 UIA:patterns 报空时不过滤(全订阅,读不到的由 C# 回读报"(不可读)")
    foreach ($p in $want) {
      if (-not $map.ContainsKey($p)) { Out-Err "不支持的属性「$p」(可用:Value / Name / ToggleState / RangeValue / IsOffscreen)" }
      if ($supported -and $supported -notcontains $map[$p]) { continue }
      $propList.Add($map[$p]); $nameList.Add($p)
    }
    if ($propList.Count -eq 0) { Out-Err "该控件不支持所选属性($($want -join ' / ')),换个 ref 或换属性" }
    $from = @{}
    foreach ($p in $nameList) {
      $v = '(不可读)'
      try {
        switch ($p) {
          'Value'       { $v = [string]$el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value }
          'Name'        { $v = [string]$el.Current.Name }
          'ToggleState' { $v = [string]$el.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Current.ToggleState }
          'RangeValue'  { $v = [string]$el.GetCurrentPattern([System.Windows.Automation.RangeValuePattern]::Pattern).Current.RangeValue }
          'IsOffscreen' { $v = [string]$el.Current.IsOffscreen }
        }
      } catch { }
      $from[$p] = $v
    }
    $timeoutMs = 300000
    if ($A.timeoutMs) { $timeoutMs = [Math]::Min(600000, [Math]::Max(5000, [int]$A.timeoutMs)) }
    $stopFile = ''
    if ($A.stopFile) { $stopFile = [string]$A.stopFile }
    $r = [DS.Uia]::EvWait($el, $propList.ToArray(), $nameList.ToArray(), $timeoutMs, $stopFile)
    $parts = ([string]$r) -split ([string][char]31)
    if ($parts[0] -eq 'hit') {
      $propName = [string]$parts[1]; $to = [string]$parts[2]; $ctl = [string]$parts[3]
      if ($propName -eq '*') {
        # win-event 通道命中:事件不带值,C# 回读了全部订阅属性现值(k=v;…),与订阅前快照对比
        $now = @{}
        foreach ($kv in ([string]$parts[2] -split ';')) {
          if ($kv -match '^([^=]+)=(.*)$') { $now[$Matches[1]] = $Matches[2] }
        }
        $propName = ''; $to = ''
        foreach ($k in $nameList) {
          if ($now.ContainsKey($k) -and $now[$k] -ne $from[$k]) { $propName = $k; $to = $now[$k]; break }
        }
        if (-not $propName) {
          $propName = '(事件触发,值未变)'
          $to = (($nameList | ForEach-Object { "$_=$($now[$_])" }) -join '; ')
        }
      }
      $f = '(不可读)'; if ($from.ContainsKey($propName)) { $f = $from[$propName] }
      @{ ok = $true; action = 'ev'; hit = $true; prop = $propName; from = $f; to = $to; control = $ctl } | ConvertTo-Json -Compress
    } elseif ($parts[0] -eq 'stopped') {
      @{ ok = $true; action = 'ev'; stopped = $true; from = $from } | ConvertTo-Json -Depth 3 -Compress
    } else {
      @{ ok = $true; action = 'ev'; hit = $false; timedOut = $true; from = $from } | ConvertTo-Json -Depth 3 -Compress
    }
  }

  'click' {
    # 1.1.3:relative:true → x,y 按 window 窗口内千分比(0-999)换算成屏幕绝对坐标,两模式通用
    $relDesc = ''
    if ($A.relative) {
      $rp = Resolve-Relative $A
      $relDesc = " rel=$($rp.rel)"
      $A.x = $rp.x; $A.y = $rp.y
    }
    if ($mode -eq 'background') {
      $used = $null; $el = $null; $h = [IntPtr]::Zero; $cx = 0; $cy = 0; $atDesc = ''
      if ($A.ref -and $A.window) {
        $wms = 0; if ($null -ne $A.waitMs) { $wms = [Math]::Max(0, [int]$A.waitMs) }
        $wst = $true; if ($A.waitStable -eq $false) { $wst = $false }
        $gr = Get-ElementReady ([string]$A.window) ([string]$A.ref) ([string]$A.name) $wms $wst
        if (-not $gr) { Out-Err "等了 $wms ms 没等到元素(ref 过期就用 tree 重拿,或给 name 让我按名字精确重找)" }
        if ($gr.moving) { Out-Err '元素一直在动(动画或加载中),没敢点——稍等重试,或传 waitStable:false 关闭稳定检测' }
        $el = $gr.el
        # 1) UIA 控件模式:不移动鼠标、不抢焦点,对按钮/菜单项/复选框最稳
        try { $p = $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern); $p.Invoke(); $used = 'uia.Invoke' } catch { }
        if (-not $used) { try { $p = $el.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern); $p.Toggle(); $used = 'uia.Toggle' } catch { } }
        if (-not $used) { try { $p = $el.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern); $p.Select(); $used = 'uia.Select' } catch { } }
        if (-not $used) {
          try {
            $p = $el.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
            if ($p.Current.ExpandCollapseState -eq [System.Windows.Automation.ExpandCollapseState]::Expanded) { $p.Collapse() } else { $p.Expand() }
            $used = 'uia.ExpandCollapse'
          } catch { }
        }
        if (-not $used) { try { $p = $el.GetCurrentPattern([System.Windows.Automation.LegacyIAccessiblePattern]::Pattern); $p.DoDefaultAction(); $used = 'uia.LegacyDefault' } catch { } }
        if ($used) {
          @{ ok = $true; action = 'click'; via = $used; window = [string]$A.window; ref = [string]$A.ref; refound = [bool]$gr.refound } | ConvertTo-Json -Compress
          return
        }
        # 2) PostMessage:给控件或顶层窗口发 WM_LBUTTONDOWN/UP(client 坐标)
        $r = $el.Current.BoundingRectangle
        if ($r.IsEmpty -or $r.Width -le 0 -or $r.Height -le 0) { Out-Err "控件 $($A.ref) 没有可点击区域(离屏或尺寸为 0)" }
        $h = [IntPtr]$el.Current.NativeWindowHandle
        if ($h -eq [IntPtr]::Zero -or -not [DS.Dsk]::IsWindow($h)) {
          $ws = Find-WindowHwnd ([string]$A.window)
          if ($ws.Count -eq 0) { Out-Err "没找到窗口「$($A.window)」" }
          $h = [IntPtr]$ws[0].hwnd
        }
        $pt = New-Object DS.POINT
        $pt.X = [int]($r.X + $r.Width / 2); $pt.Y = [int]($r.Y + $r.Height / 2)
        [void][DS.Dsk]::ScreenToClient($h, [ref]$pt)
        $cx = $pt.X; $cy = $pt.Y
        $atDesc = "ref=$($A.ref)"
      } elseif ($null -ne $A.x -and $null -ne $A.y) {
        $sp = New-Object DS.POINT
        $sp.X = [int]$A.x; $sp.Y = [int]$A.y
        $h = [DS.Dsk]::WindowFromPoint($sp)
        if ($h -eq [IntPtr]::Zero) { Out-Err "坐标($($A.x),$($A.y))上没有窗口" }
        [void][DS.Dsk]::ScreenToClient($h, [ref]$sp)
        $cx = $sp.X; $cy = $sp.Y
        $atDesc = "($($A.x),$($A.y))"
      } else { Out-Err '后台 click 需要 ref(配 window)或 x,y 屏幕坐标' }
      $lp = Make-XY $cx $cy
      $okDown = [DS.Dsk]::PostMessage($h, 0x0201, [IntPtr]1, $lp)
      Start-Sleep -Milliseconds 30
      $okUp = [DS.Dsk]::PostMessage($h, 0x0202, [IntPtr]::Zero, $lp)
      if (-not $okDown -or -not $okUp) { Out-Err ("PostMessage 点击失败(错误 " + [Runtime.InteropServices.Marshal]::GetLastWin32Error() + ")") }
      @{ ok = $true; action = 'click'; via = 'postmessage'; hwnd = $h.ToInt64(); at = $atDesc; client = "$cx,$cy" } | ConvertTo-Json -Compress
      return
    }

    # takeover:真实鼠标点击;点完把指针放回原位
    if ($null -eq $A.x -or $null -eq $A.y) { Out-Err 'click 需要 x,y(屏幕坐标)' }
    Assert-InputDesktop 'takeover click'
    # 1.2.0:点前问系统这一点是谁——落在真控件(面积 < 25% 屏)上就吸附到控件中心再点,
    # 命中信息随结果返回,点「大概位置」不再碰运气
    $hitDesc = ''
    $hit = Get-PointHit ([int]$A.x) ([int]$A.y)
    if ($hit -and $hit.inRect -and $hit.small) {
      $A.x = $hit.cx; $A.y = $hit.cy
      $hitDesc = " $($hit.name)($($hit.type))"
    }
    if ($A.window) {
      $ws = Find-WindowHwnd ([string]$A.window)
      if ($ws.Count -gt 0 -and -not (Focus-Window $ws[0].hwnd)) { Out-Err "前台切换失败:「$($ws[0].title)」没到前台,点击已取消" }
    }
    # 1.2.0 verify:before 指纹在焦点切换之后抓——切换本身会改画面,别把激活算成点击效果
    $verifyOn = $false; if ($A.verify) { $verifyOn = $true }
    $before = $null; if ($verifyOn) { $before = Get-RegionFingerprint ([int]$A.x) ([int]$A.y) }
    $orig = New-Object DS.POINT
    $hasOrig = [DS.Dsk]::GetCursorPos([ref]$orig)
    [void][DS.Dsk]::SetCursorPos([int]$A.x, [int]$A.y)
    Start-Sleep -Milliseconds 20
    [DS.Dsk]::mouse_event([DS.Dsk]::LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 20
    [DS.Dsk]::mouse_event([DS.Dsk]::LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 20
    if ($hasOrig) { [void][DS.Dsk]::SetCursorPos($orig.X, $orig.Y) }
    # 1.2.0 verify 双校验:点后 250ms 抓同点位指纹,界面没变自动补点一次,再没变就明说
    $verified = $null
    if ($verifyOn) {
      Start-Sleep -Milliseconds 250
      $after = Get-RegionFingerprint ([int]$A.x) ([int]$A.y)
      if ($before -and $after) {
        $verified = ($after -cne $before)
        if (-not $verified) {
          [void][DS.Dsk]::SetCursorPos([int]$A.x, [int]$A.y); Start-Sleep -Milliseconds 20
          [DS.Dsk]::mouse_event([DS.Dsk]::LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
          Start-Sleep -Milliseconds 20
          [DS.Dsk]::mouse_event([DS.Dsk]::LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
          Start-Sleep -Milliseconds 250
          if ($hasOrig) { [void][DS.Dsk]::SetCursorPos($orig.X, $orig.Y) }
          $after2 = Get-RegionFingerprint ([int]$A.x) ([int]$A.y)
          if ($after2) { $verified = ($after2 -cne $before) }
        }
      }
    }
    @{ ok = $true; action = 'click'; via = 'mouse'; at = "$($A.x),$($A.y)$relDesc"; hit = $hitDesc; verified = $verified } | ConvertTo-Json -Compress
  }

  'type' {
    $textValue = [string]$A.text
    if ($mode -eq 'background') {
      if (-not $A.window -or -not $A.ref) { Out-Err '后台 type 需要 window + ref(tree 拿到的控件编号),会把该控件内容设为 text;要像人一样敲键盘(不改原内容)请用 mode=takeover' }
      $wms = 0; if ($null -ne $A.waitMs) { $wms = [Math]::Max(0, [int]$A.waitMs) }
      $wst = $true; if ($A.waitStable -eq $false) { $wst = $false }
      $gr = Get-ElementReady ([string]$A.window) ([string]$A.ref) ([string]$A.name) $wms $wst
      if (-not $gr) { Out-Err "等了 $wms ms 没等到元素(ref 过期就用 tree 重拿,或给 name 让我按名字精确重找)" }
      if ($gr.moving) { Out-Err '控件一直在动(动画或加载中),没敢写——稍等重试,或传 waitStable:false 关闭稳定检测' }
      $el = $gr.el
      $used = $null
      try {
        $vp = $el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
        if (-not $vp.Current.IsReadOnly) { $vp.SetValue($textValue); $used = 'uia.ValuePattern' }
      } catch { }
      if (-not $used) {
        $h = [IntPtr]$el.Current.NativeWindowHandle
        if ($h -ne [IntPtr]::Zero -and [DS.Dsk]::IsWindow($h)) {
          $res = [IntPtr]::Zero
          $sent = [DS.Dsk]::SendMessageTimeout($h, 0x000C, [IntPtr]::Zero, $textValue, 2, 1500, [ref]$res)
          if ($sent -ne [IntPtr]::Zero) { $used = 'wm_settext' }
        }
      }
      if (-not $used) { Out-Err "控件 $($A.ref) 不支持后台填字(ValuePattern/WM_SETTEXT 都不可用)——改用 mode=takeover,或该应用改走浏览器/CDP 通道" }
      @{ ok = $true; action = 'type'; window = [string]$A.window; ref = [string]$A.ref; chars = $textValue.Length; via = $used; refound = [bool]$gr.refound } | ConvertTo-Json -Compress
      return
    }

    # takeover:剪贴板粘贴
    if (-not $A.window) { Out-Err 'type 需要 window 参数' }
    Assert-InputDesktop 'takeover type'
    $ws = Find-WindowHwnd ([string]$A.window)
    if ($ws.Count -eq 0) { Out-Err "没找到窗口「$($A.window)」" }
    if (-not (Focus-Window $ws[0].hwnd)) { Out-Err "前台切换失败:「$($ws[0].title)」没到前台,动作已取消" }
    Focus-Content ([string]$A.window) $ws[0].hwnd
    if (-not $A.clipReady) { Set-ClipboardText $textValue }
    Start-Sleep -Milliseconds 100
    [System.Windows.Forms.SendKeys]::SendWait('^v')
    Start-Sleep -Milliseconds 100
    $via = if ($A.clipReady) { 'clipboard(host)' } else { 'clipboard(ps)' }
      $chromium = $false; try { $chromium = ([System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$ws[0].hwnd).Current.ClassName -like 'Chrome_WidgetWin*') } catch { }
    @{ ok = $true; action = 'type'; window = $ws[0].title; chars = $textValue.Length; via = $via; chromium = $chromium } | ConvertTo-Json -Compress
  }

  'key' {
    if ($mode -eq 'background') {
      if (-not $A.window) { Out-Err '后台 key 需要 window(可配 ref 指定控件)' }
      $h = [IntPtr]::Zero
      if ($A.ref) {
        try { $el = Get-TargetElement ([string]$A.window) ([string]$A.ref) } catch { Out-Err $_.Exception.Message }
        $h = [IntPtr]$el.Current.NativeWindowHandle
      }
      if ($h -eq [IntPtr]::Zero -or -not [DS.Dsk]::IsWindow($h)) {
        $ws = Find-WindowHwnd ([string]$A.window)
        if ($ws.Count -eq 0) { Out-Err "没找到窗口「$($A.window)」" }
        $h = [IntPtr]$ws[0].hwnd
      }
      $raw = [string]$A.keysRaw
      if (-not $raw) { $raw = [string]$A.keys }
      $parts = @($raw.Split('+') | ForEach-Object { $_.Trim() } | Where-Object { $_ })
      $mods = New-Object System.Collections.ArrayList
      $main = $null
      foreach ($p in $parts) {
        $pl = $p.ToLower()
        if ($pl -eq 'ctrl' -or $pl -eq 'control') { [void]$mods.Add(0x11) }
        elseif ($pl -eq 'shift') { [void]$mods.Add(0x10) }
        elseif ($pl -eq 'alt') { [void]$mods.Add(0x12) }
        elseif ($pl -eq 'win' -or $pl -eq 'meta') { Out-Err '后台 key 不支持 win 键——用 mode=takeover' }
        else { $main = $p }
      }
      if (-not $main) { Out-Err 'key 需要一个主键,如 enter / esc / ctrl+a' }
      try { $vk = Get-Vk $main } catch { Out-Err $_.Exception.Message }
      foreach ($m in $mods) { [void][DS.Dsk]::PostMessage($h, 0x0100, [IntPtr]$m, [IntPtr]1) }
      [void][DS.Dsk]::PostMessage($h, 0x0100, [IntPtr]$vk, [IntPtr]1)
      [void][DS.Dsk]::PostMessage($h, 0x0101, [IntPtr]$vk, [IntPtr]0xC0000001)
      if ($mods.Count -eq 0 -and $main.Length -eq 1) {
        [void][DS.Dsk]::PostMessage($h, 0x0102, [IntPtr]([int][char]$main), [IntPtr]1)
      }
      for ($i = $mods.Count - 1; $i -ge 0; $i--) { [void][DS.Dsk]::PostMessage($h, 0x0101, [IntPtr]$mods[$i], [IntPtr]0xC0000001) }
      @{ ok = $true; action = 'key'; via = 'postmessage'; window = [string]$A.window; keys = $raw; hwnd = $h.ToInt64() } | ConvertTo-Json -Compress
      return
    }

    if (-not $A.window) { Out-Err 'key 需要 window 参数' }
    Assert-InputDesktop 'takeover key'
    $ws = Find-WindowHwnd ([string]$A.window)
    if ($ws.Count -eq 0) { Out-Err "没找到窗口「$($A.window)」" }
    if (-not (Focus-Window $ws[0].hwnd)) { Out-Err "前台切换失败:「$($ws[0].title)」没到前台,按键已取消" }
    Focus-Content ([string]$A.window) $ws[0].hwnd
    # 0.12.3:keys 统一加号语法(ctrl+l / enter / f5 / shift+tab),SendWait 前转成 SendKeys 记法(^l {ENTER} {F5} +{TAB})
    $sk = [string]$A.keys
    if (-not $A.keysIsSendKeys) {
    $parts = @($sk.Split('+') | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    $prefix = ''; $mainTk = $null
    foreach ($p in $parts) {
      $pl = $p.ToLower()
      if ($pl -eq 'ctrl' -or $pl -eq 'control') { $prefix += '^' }
      elseif ($pl -eq 'shift') { $prefix += '+' }
      elseif ($pl -eq 'alt') { $prefix += '%' }
      else { $mainTk = $p }
    }
    if ($mainTk) {
      $vkMap = @{ enter='{ENTER}'; return='{ENTER}'; space=' '; esc='{ESC}'; escape='{ESC}'; tab='{TAB}'; backspace='{BS}'; bs='{BS}'; del='{DEL}'; delete='{DEL}'; f1='{F1}'; f2='{F2}'; f3='{F3}'; f4='{F4}'; f5='{F5}'; f6='{F6}'; f7='{F7}'; f8='{F8}'; f9='{F9}'; f10='{F10}'; f11='{F11}'; f12='{F12}'; home='{HOME}'; end='{END}'; pgup='{PGUP}'; pgdn='{PGDN}'; pageup='{PGUP}'; pagedown='{PGDN}'; left='{LEFT}'; right='{RIGHT}'; up='{UP}'; down='{DOWN}' }
      $tk = $vkMap[$mainTk.ToLower()]
      if (-not $tk) { $tk = $mainTk }
      $sk = $prefix + $tk
    }
    }
    [System.Windows.Forms.SendKeys]::SendWait($sk)
      $chromium = $false; try { $chromium = ([System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$ws[0].hwnd).Current.ClassName -like 'Chrome_WidgetWin*') } catch { }
    @{ ok = $true; action = 'key'; window = $ws[0].title; keys = $A.keys; sent = $sk; chromium = $chromium } | ConvertTo-Json -Compress
  }

  'scroll' {
    $amount = if ($null -ne $A.amount) { [int]$A.amount } else { -3 }
    if ($null -eq $A.x -or $null -eq $A.y) { Out-Err 'scroll 需要 x,y(滚轮落点屏幕坐标)' }
    if ($mode -eq 'background') {
      $pt = New-Object DS.POINT
      $pt.X = [int]$A.x; $pt.Y = [int]$A.y
      $h = [IntPtr]::Zero
      if ($A.window) {
        $ws = Find-WindowHwnd ([string]$A.window)
        if ($ws.Count -eq 0) { Out-Err "没找到窗口「$($A.window)」" }
        $h = [IntPtr]$ws[0].hwnd
      } else {
        $h = [DS.Dsk]::WindowFromPoint($pt)
      }
      if ($h -eq [IntPtr]::Zero) { Out-Err "坐标($($A.x),$($A.y))上没有窗口" }
      $wp = [IntPtr]([int64]$amount * 120 * 65536)
      $lp = Make-XY ([int]$A.x) ([int]$A.y)
      $okMsg = [DS.Dsk]::PostMessage($h, 0x020A, $wp, $lp)
      if (-not $okMsg) { Out-Err ("PostMessage 滚轮失败(错误 " + [Runtime.InteropServices.Marshal]::GetLastWin32Error() + ")") }
      @{ ok = $true; action = 'scroll'; via = 'postmessage'; window = if ($A.window) { [string]$A.window } else { $null }; at = "$($A.x),$($A.y)"; amount = $amount } | ConvertTo-Json -Compress
      return
    }

    Assert-InputDesktop 'takeover scroll'
    $orig = New-Object DS.POINT
    $hasOrig = [DS.Dsk]::GetCursorPos([ref]$orig)
    [void][DS.Dsk]::SetCursorPos([int]$A.x, [int]$A.y)
    Start-Sleep -Milliseconds 30
    [DS.Dsk]::mouse_event([DS.Dsk]::WHEEL, 0, 0, [BitConverter]::ToUInt32([BitConverter]::GetBytes([int]($amount * 120)), 0), [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 20
    if ($hasOrig) { [void][DS.Dsk]::SetCursorPos($orig.X, $orig.Y) }
    @{ ok = $true; action = 'scroll'; via = 'wheel'; at = "$($A.x),$($A.y)"; amount = $amount } | ConvertTo-Json -Compress
  }

  'shot' {
    $targetPath = [string]$A.path
    if (-not $targetPath) { Out-Err 'shot 需要 path' }
    $sx = 0; $sy = 0; $sw = 0; $sh = 0; $hwnd = [IntPtr]::Zero
    if ($A.window) {
      $substr = [string]$A.window
      $found = New-Object System.Collections.ArrayList
      $cb = [DS.EnumProc]{ param($hh, $l)
        if ([DS.Dsk]::IsWindowVisible($hh)) {
          $sb = New-Object System.Text.StringBuilder 512
          [DS.Dsk]::GetWindowText($hh, $sb, 512) | Out-Null
          if ($sb.ToString().ToLower().Contains($substr.ToLower())) { [void]$found.Add($hh) }
        }
        return $true
      }
      [DS.Dsk]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null
      if ($found.Count -eq 0) { Out-Err "没找到窗口「$($A.window)」" }
      if ([DS.Dsk]::IsIconic($found[0])) { Out-Err "「$($A.window)」已最小化,截不到画面——先恢复窗口再截" }
      $hwnd = [IntPtr]$found[0]
      $r = New-Object DS.RECT
      [void][DS.Dsk]::GetWindowRect($hwnd, [ref]$r)
      $sx = $r.L; $sy = $r.T; $sw = $r.R - $r.L; $sh = $r.B - $r.T
    } else {
      $vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
      $sx = $vs.X; $sy = $vs.Y; $sw = $vs.Width; $sh = $vs.Height
    }
    if ($sw -le 0 -or $sh -le 0) { Out-Err '截图区域无效(宽高<=0,窗口可能最小化)' }
    $bmp = New-Object System.Drawing.Bitmap $sw, $sh
    try {
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      try {
        if ($A.window) {
          $hdc = $g.GetHdc()
          try { [void][DS.Dsk]::PrintWindow($hwnd, $hdc, 2) } finally { $g.ReleaseHdc($hdc) }
        } else {
          $g.CopyFromScreen($sx, $sy, 0, 0, $bmp.Size)
        }
      } finally { $g.Dispose() }
      $bmp.Save($targetPath, [System.Drawing.Imaging.ImageFormat]::Png)
      $shaHex = [System.BitConverter]::ToString([System.Security.Cryptography.SHA256]::Create().ComputeHash([IO.File]::ReadAllBytes($targetPath))).Replace('-','')
    } finally { $bmp.Dispose() }
    if ($A.onlyChanges) {
      $skey = if ($A.window) { [string]$A.window } else { '_fullscreen_' }
      $lastHash = $script:shotHashes[$skey]
      if ($lastHash -and $lastHash -eq $shaHex) {
        @{ ok = $true; action = 'shot'; path = $targetPath; size = "${sw}x${sh}"; hash = $shaHex; changed = $false } | ConvertTo-Json -Compress
        return
      }
      $script:shotHashes[$skey] = $shaHex
    }
    @{ ok = $true; action = 'shot'; path = $targetPath; size = "${sw}x${sh}"; hash = $shaHex } | ConvertTo-Json -Compress
  }

  'read' {
    $substr = [string]$A.window
    if (-not $substr) { Out-Err 'read 需要 window 参数(标题子串)' }
    try { $el = Get-TargetElement $substr ([string]$A.ref) } catch { Out-Err $_.Exception.Message }
    $maxLen = if ($A.max) { [int]$A.max } else { 4000 }
    $via = $null; $text = $null
    if ($A.ref) {
      # 指定了控件:先试 TextPattern(文档),再试 ValuePattern(输入框),
      # 都没有就退 Name——provider 退化(如 winver/MessageBox 的 Pane 化控件)时 Name 是唯一可读的
      try { $tp = $el.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern); $text = $tp.DocumentRange.GetText($maxLen); $via = 'uia.TextPattern' } catch { }
      if ([string]::IsNullOrEmpty($text)) { try { $vp = $el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern); $text = $vp.Current.Value; $via = 'uia.ValuePattern' } catch { } }
      if ([string]::IsNullOrEmpty($text)) { try { $text = $el.Current.Name; if (-not [string]::IsNullOrWhiteSpace($text)) { $via = 'uia.Name' } else { $text = $null } } catch { } }
    }
    if ([string]::IsNullOrEmpty($text)) {
      # 没有指定控件或指定控件不可读:聚合窗口里所有带文字的控件。
      # 先全量拉 Descendants(一次 FindAll),每个控件优先 TextPattern/ValuePattern 的正文,
      # 都没有再退 Name——不少对话框(如 winver)的 provider 元数据是退化的(type 全是 Pane、
      # patterns 列表为空),只有 Name 可读,所以不能按 pattern 可用性预筛。
      $lines = New-Object System.Collections.ArrayList
      $kids = $el.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
      foreach ($k in $kids) {
        $t = $null
        try { $tp2 = $k.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern); $t = $tp2.DocumentRange.GetText($maxLen) } catch { }
        if ([string]::IsNullOrEmpty($t)) { try { $vp2 = $k.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern); if (-not $vp2.Current.IsReadOnly) { $t = $vp2.Current.Value } } catch { } }
        if ([string]::IsNullOrWhiteSpace($t)) { $t = $null; try { $t = $k.Current.Name } catch { } }
        if ([string]::IsNullOrWhiteSpace($t)) { continue }
        if ($t.Length -gt $maxLen) { $t = $t.Substring(0, $maxLen) + '…' }
        $ty = ''; try { $ty = $k.Current.ControlType.ProgrammaticName -replace 'ControlType\.','' } catch { }
        [void]$lines.Add("[$ty] " + ($t -replace "`r`n"," / "))
        if ($lines.Count -ge 200) { [void]$lines.Add('…(控件太多,截断——用 ref 读单个控件)'); break }
      }
      if ($lines.Count -eq 0) { Out-Err '窗口里没有可读的文字控件(TextPattern/ValuePattern 都没有)——改用 shot 截图看' }
      $text = $lines -join "`n"
      $via = 'uia.aggregate'
    }
    if ($text.Length -gt $maxLen) { $text = $text.Substring(0, $maxLen) + '…' }
    $wn = ''; try { $wn = $el.Current.Name } catch { }
    @{ ok = $true; action = 'read'; window = $wn; ref = [string]$A.ref; via = $via; chars = $text.Length; text = $text } | ConvertTo-Json -Depth 3 -Compress
  }

  'sequence' {
    # 序列执行:整批动作在 worker 内循环跑完再回一次 JSON——消掉逐步的管道往返
    $steps = @($A.steps)
    $lampFile = Join-Path $env:TEMP 'dsh-desktop-suite-lamp.txt'
    $out = @()
    $i = 0
    # 1.2.0 可中止:stopFile 存在就在每步前停下(stop 动作 / 用户喊停都写这个文件)
    $stopFile = [string]$A.stopFile
    foreach ($s in $steps) {
      $i++
      if ($stopFile -and (Test-Path -LiteralPath $stopFile)) { $out += @{ step = $i; action = [string]$s.action; ok = $false; stopped = $true; error = '收到停止标记,本步及之后未执行' }; break }
      if (-not $s -or -not $s.action) { $out += @{ step = $i; action = ''; ok = $false; error = '空动作' }; break }
      if ($s.delayMs) {
        Start-Sleep -Milliseconds ([Math]::Max(1, [int]$s.delayMs))
        $out += @{ step = $i; action = 'delay'; ok = $true }
        continue
      }
      if ($s.action -in @('sequence', 'batch', 'course', 'ev', 'watch')) { $out += @{ step = $i; action = $s.action; ok = $false; error = 'sequence 内不允许嵌套,也不含 ev/watch(阻塞占住 worker,请单独调用)' }; break }
      # 1.1.3 礼貌让路(batch 版):takeover 步骤执行前查输入空闲——单步路径有 politeWait,
      # 序列下沉 worker 后在这里补上:用户在动鼠标键盘就亮琥珀灯让路,停手满 10 秒继续,
      # 55 秒等不到就标 fail 暂停序列(不是放弃任务),由调用方转 ask_user_question 重选控制方案。
      # politeMs/politeWaitMs 是测试注入口,不传用默认值
      $smode = 'background'; if ($s.mode) { $smode = ([string]$s.mode).ToLower() }
      if ($smode -eq 'takeover') {
        $polite = 10000; if ($null -ne $A.politeMs) { $polite = [Math]::Max(0, [int]$A.politeMs) }
        $pWait = 55000; if ($null -ne $A.politeWaitMs) { $pWait = [Math]::Max(0, [int]$A.politeWaitMs) }
        $t0 = [DateTime]::UtcNow; $lit = $false; $gave = $true
        while ($true) {
          $idle = [int]::MaxValue
          try { $idle = [DSIdle]::IdleMs() } catch { }
          if ($idle -ge $polite) { break }
          if (-not $lit) { $lit = $true; try { [IO.File]::WriteAllText($lampFile, 'amber') } catch { } }
          if (([DateTime]::UtcNow - $t0).TotalMilliseconds -gt $pWait) { $gave = $false; break }
          Start-Sleep -Milliseconds 250
        }
        if (-not $gave) {
          $out += @{ step = $i; action = $s.action; ok = $false; error = "第 $i 步等不到让路:用户 ${pWait}ms 内一直在操作鼠标键盘,序列在此暂停(琥珀灯保持)。请 ask_user_question 让用户重选控制方案后重试" }
          break
        }
        if ($lit) { try { [IO.File]::WriteAllText($lampFile, 'cyan') } catch { } }
      }
      # 子动作走 Invoke-Action(返回对象不写 stdout),避免污染 worker 的逐行协议
      try {
        $subOut = @(Invoke-Action $s)
        $subJson = if ($subOut.Count -gt 0) { [string]$subOut[$subOut.Count - 1] } else { '{"ok":false,"error":"子动作没有输出"}' }
        try { $sub = $subJson | ConvertFrom-Json } catch { $sub = @{ ok = $false; error = '子动作输出不是 JSON' } }
        $ok = $false
        try { $ok = [bool]$sub.ok } catch { }
        $out += @{ step = $i; action = $s.action; ok = $ok; text = ("" + $sub.text); error = ("" + $sub.error) }
        if (-not $ok) { break }
      } catch {
        $out += @{ step = $i; action = $s.action; ok = $false; error = ("" + $_.Exception.Message) }
        break
      }
    }
    @{ ok = $true; action = 'sequence'; total = $steps.Count; steps = $out } | ConvertTo-Json -Depth 5 -Compress
  }

  'invoke' {
    $substr = [string]$A.window
    if (-not $substr) { Out-Err 'invoke 需要 window 参数(标题子串)' }
    $el = $null; $matched = 0; $refound = $false
    if ($A.ref) {
      $wms = 0; if ($null -ne $A.waitMs) { $wms = [Math]::Max(0, [int]$A.waitMs) }
      $gr = Get-ElementReady $substr ([string]$A.ref) ([string]$A.name) $wms $false
      if (-not $gr) { Out-Err "等了 $wms ms 没等到元素(ref 过期就用 tree 重拿,或给 name 让我按名字精确重找)" }
      $el = $gr.el; $refound = [bool]$gr.refound
    } elseif ($A.name) {
      # 按可见名找控件:精确匹配优先,退回包含匹配;nth(1 起)选第几个匹配
      try { $root = Get-TargetElement $substr '' } catch { Out-Err $_.Exception.Message }
      $nmL = ([string]$A.name).ToLower()
      $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
      $exact = New-Object System.Collections.ArrayList
      $loose = New-Object System.Collections.ArrayList
      foreach ($k in $all) {
        $kn = $null; try { $kn = $k.Current.Name } catch { }
        if (-not $kn) { continue }
        $kl = $kn.ToLower()
        if ($kl -eq $nmL) { [void]$exact.Add($k) }
        elseif ($kl.Contains($nmL)) { [void]$loose.Add($k) }
      }
      $pool = if ($exact.Count -gt 0) { $exact } else { $loose }
      $nth = 1; if ($null -ne $A.nth -and [int]$A.nth -ge 1) { $nth = [int]$A.nth }
      if ($pool.Count -eq 0) {
        $candNames = @()
        foreach ($k in $all) { $kn2 = $null; try { $kn2 = $k.Current.Name } catch { }; if ($kn2) { $candNames += $kn2; if ($candNames.Count -ge 12) { break } } }
        $candText = if ($candNames.Count -gt 0) { '候选: ' + ($candNames -join ' | ') } else { '树里没有可命名的控件,用 tree 拿 ref 试试' }
        Out-Err "窗口里没找到名字含「$($A.name)」的控件。$candText"
      }
      if ($nth -gt $pool.Count) { Out-Err "名字含「$($A.name)」的控件命中 $($pool.Count) 个,nth=$nth 超了(精确匹配优先;可用 tree 拿 ref)" }
      $el = $pool[$nth - 1]
      $matched = $pool.Count
    } else { Out-Err 'invoke 需要 ref(tree 的控件编号)或 name(控件可见名)' }
    # 纯 UIA 调用,不回退鼠标:没有可自动化模式就明说
    $used = $null
    try { $p = $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern); $p.Invoke(); $used = 'uia.Invoke' } catch { }
    if (-not $used) { try { $p = $el.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern); $p.Toggle(); $used = 'uia.Toggle' } catch { } }
    if (-not $used) { try { $p = $el.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern); $p.Select(); $used = 'uia.Select' } catch { } }
    if (-not $used) {
      try {
        $p = $el.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
        if ($p.Current.ExpandCollapseState -eq [System.Windows.Automation.ExpandCollapseState]::Expanded) { $p.Collapse() } else { $p.Expand() }
        $used = 'uia.ExpandCollapse'
      } catch { }
    }
    if (-not $used) { try { $p = $el.GetCurrentPattern([System.Windows.Automation.LegacyIAccessiblePattern]::Pattern); $p.DoDefaultAction(); $used = 'uia.LegacyDefault' } catch { } }
    if (-not $used) {
      # 经典 Win32 控件兜底:托管 UIA 的 client-side provider 在本环境不可用(注册 NRE,Button 退化成 Pane、patterns 恒空),
      # 但控件自己有 HWND——Button 类直接 BM_CLICK(0x00F5),由控件自己完成按下/抬起的全部语义。
      $h = 0; try { $h = [int]$el.Current.NativeWindowHandle } catch { }
      if ($h) {
        $cn = ''; try { $cn = [string]$el.Current.ClassName } catch { }
        if ($cn -match '^(Button|WindowsForms10\.BUTTON)') {
          [void][DS.Dsk]::PostMessage($h, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero)
          $used = 'win32.BM_CLICK'
        }
      }
    }
    if (-not $used) { Out-Err '该控件不支持可自动化的调用模式(Invoke/Toggle/Select/ExpandCollapse/Legacy 全没有)——用 click 点它' }
    if (-not ($A.waitStable -eq $false)) { if (-not (Test-ElementStable $el)) { Out-Err '控件一直在动(动画或加载中),没敢调用——稍等重试,或传 waitStable:false 关闭稳定检测' } }
    $nm = ''; try { $nm = $el.Current.Name } catch { }
    $ty = ''; try { $ty = $el.Current.ControlType.ProgrammaticName -replace 'ControlType\.','' } catch { }
    @{ ok = $true; action = 'invoke'; window = [string]$A.window; name = $nm; type = $ty; via = $used; matched = $matched; refound = $refound } | ConvertTo-Json -Compress
  }

  'wait' {
    # 1.2.0 条件等待(设计借自 sidecar 的「把等做进工具里」):不再让调用方自己 sleep 猜
    $what = [string]$A.waitFor
    if (-not $what) { Out-Err 'wait 需要 waitFor:windowOpen / windowClose / text / still / idle' }
    $timeout = 30000
    if ($null -ne $A.timeoutMs) { $timeout = [Math]::Min(120000, [Math]::Max(250, [int]$A.timeoutMs)) }
    $t0 = [DateTime]::UtcNow; $hit = $false; $detail = ''
    while (-not $hit) {
      if ($what -eq 'windowOpen') {
        if (-not $A.window) { Out-Err 'wait waitFor=windowOpen 需要 window' }
        if ((Find-WindowHwnd ([string]$A.window)).Count -gt 0) { $hit = $true; $detail = "窗口「$($A.window)」已出现" }
      } elseif ($what -eq 'windowClose') {
        if (-not $A.window) { Out-Err 'wait waitFor=windowClose 需要 window' }
        if ((Find-WindowHwnd ([string]$A.window)).Count -eq 0) { $hit = $true; $detail = "窗口「$($A.window)」已关闭" }
      } elseif ($what -eq 'text') {
        if (-not $A.window -or -not $A.ref) { Out-Err 'wait waitFor=text 需要 window + ref' }
        try {
          $el = Get-TargetElement ([string]$A.window) ([string]$A.ref)
          $txt = ''
          try { $tp = $el.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern); $txt = $tp.DocumentRange.GetText(4000) } catch { }
          if ([string]::IsNullOrEmpty($txt)) { try { $vp = $el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern); $txt = $vp.Current.Value } catch { } }
          if ([string]::IsNullOrEmpty($txt)) { try { $txt = [string]$el.Current.Name } catch { } }
          if (-not [string]::IsNullOrEmpty($txt) -and (-not $A.contains -or $txt.Contains([string]$A.contains))) { $hit = $true; $detail = "控件文字:$txt" }
        } catch { }  # 元素这轮失效,下轮重找
      } elseif ($what -eq 'still') {
        $vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
        $cx = if ($null -ne $A.x) { [int]$A.x } else { [int]($vs.X + $vs.Width / 2) }
        $cy = if ($null -ne $A.y) { [int]$A.y } else { [int]($vs.Y + $vs.Height / 2) }
        $f1 = Get-RegionFingerprint $cx $cy
        Start-Sleep -Milliseconds 400
        $f2 = Get-RegionFingerprint $cx $cy
        if ($f1 -and $f2 -and ($f1 -ceq $f2)) { $hit = $true; $detail = "画面已安静($cx,$cy 周边)" }
      } elseif ($what -eq 'idle') {
        $need = 5000; if ($null -ne $A.thresholdMs) { $need = [Math]::Max(250, [int]$A.thresholdMs) }
        $idle = [int]::MaxValue
        try { $idle = [DSIdle]::IdleMs() } catch { }
        if ($idle -ge $need) { $hit = $true; $detail = "用户已空闲 $idle ms(阈值 $need)" }
      } else {
        Out-Err "wait 不认识 waitFor「$what」(可用 windowOpen / windowClose / text / still / idle)"
      }
      if ($hit) { break }
      if (([DateTime]::UtcNow - $t0).TotalMilliseconds -gt $timeout) { break }
      Start-Sleep -Milliseconds 250
    }
    @{ ok = $true; action = 'wait'; waitFor = $what; hit = $hit; waitedMs = [int]([DateTime]::UtcNow - $t0).TotalMilliseconds; detail = $detail } | ConvertTo-Json -Compress
    return
  }

  default {
    Out-Err "未知动作「$($A.action)」。可用:list_windows / tree / read / invoke / click / type / key / scroll / shot / launch / close / list_desktops"
  }
}
}

function Invoke-Safe([object]$A) {
  $json = $null
  try {
    $out = @(Invoke-Action $A)
    if ($out.Count -gt 0) { $json = [string]$out[$out.Count - 1] }
    else { $json = '{"ok":false,"error":"动作没有返回结果"}' }
  } catch {
    $json = @{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress
  }
  [Console]::Out.WriteLine($json)
  [Console]::Out.Flush()
}

if ($Worker) {
  # 常驻模式:一行请求 JSON,一行响应 JSON;stdin 关闭即退出
  # Node 写进来的是 UTF-8 字节,不能走 [Console]::In(PS5.1 会按控制台 OEM 代码页解码,中文变乱码);
  # 直接包一层 UTF-8 StreamReader 读标准输入。
  $stdinReader = [System.IO.StreamReader]::new([Console]::OpenStandardInput(), [System.Text.Encoding]::UTF8)
  while ($true) {
    $line = $stdinReader.ReadLine()
    if ($null -eq $line) { break }
    if (-not $line.Trim()) { continue }
    try { $req = $line | ConvertFrom-Json } catch {
      [Console]::Out.WriteLine((@{ ok = $false; error = "请求不是合法 JSON: $($_.Exception.Message)" } | ConvertTo-Json -Compress))
      [Console]::Out.Flush()
      continue
    }
    if ($null -eq $req) {
      [Console]::Out.WriteLine('{"ok":false,"error":"请求是空的"}')
      [Console]::Out.Flush()
      continue
    }
    Invoke-Safe $req
  }
  exit 0
}

$A = [System.IO.File]::ReadAllText($JsonFile, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
Invoke-Safe $A
