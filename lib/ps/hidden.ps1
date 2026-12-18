# dsh-desktop-suite · hidden.ps1
# 隐藏桌面引擎:在独立的 WinSta0 桌面(非输入桌面)上启动程序 / 执行动作 / 枚举桌面。
# 隐藏桌面上的窗口不会出现在交互桌面的 EnumWindows 里,不抢前台、不抢鼠标。
# 参数走 -JsonFile(UTF-8 JSON 文件)。
param([string]$JsonFile)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$A = [System.IO.File]::ReadAllText($JsonFile, [System.Text.Encoding]::UTF8) | ConvertFrom-Json

# 原生热路径:优先加载预编译的 DesktopSuite.dll;没有 DLL 时从 DesktopSuite.cs 现场编译兜底
$nativeDir = Join-Path (Split-Path -Parent $PSScriptRoot) 'native'
$nativeDll = Join-Path $nativeDir 'DesktopSuite.dll'
$nativeSrc = Join-Path $nativeDir 'DesktopSuite.cs'
$nativeOk = $false
if (Test-Path -LiteralPath $nativeDll) {
  # 用字节加载绕过 CLR 的「网络位置程序集」CAS 拦截(Add-Type -Path 在部分机器/盘符上会抛 0x80131515)
  try { [void][Reflection.Assembly]::Load([IO.File]::ReadAllBytes($nativeDll)); $nativeOk = $true } catch { }
}
if (-not $nativeOk) {
  if (-not (Test-Path -LiteralPath $nativeSrc)) { throw "缺少原生程序集:$nativeDll(也没有源码 $nativeSrc)" }
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  Add-Type -AssemblyName WindowsBase
  $nativeRefs = @(
    [System.Windows.Automation.AutomationElement].Assembly.Location,
    [System.Windows.Automation.ControlType].Assembly.Location,
    [System.Windows.Rect].Assembly.Location
  ) | Select-Object -Unique
  Add-Type -Path $nativeSrc -ReferencedAssemblies $nativeRefs
}
function Out-Err([string]$msg) {
  $j = @{ ok = $false; error = $msg } | ConvertTo-Json -Compress
  if ($A -and $A.resultFile) { try { [IO.File]::WriteAllText([string]$A.resultFile, $j, (New-Object System.Text.UTF8Encoding($false))) } catch { } }
  Write-Output $j
  exit
}

function Quote-Arg([string]$s) {
  if ($null -eq $s) { return '""' }
  if ($s.Length -gt 0 -and $s -notmatch '[\s"]') { return $s }
  $out = '"'; $bs = 0
  foreach ($ch in $s.ToCharArray()) {
    if ($ch -eq '\') { $bs++; continue }
    if ($ch -eq '"') {
      for ($i = 0; $i -lt ($bs * 2 + 1); $i++) { $out += '\' }
      $out += '"'; $bs = 0; continue
    }
    if ($bs -gt 0) { for ($i = 0; $i -lt $bs; $i++) { $out += '\' }; $bs = 0 }
    $out += $ch
  }
  if ($bs -gt 0) { for ($i = 0; $i -lt ($bs * 2); $i++) { $out += '\' } }
  return $out + '"'
}

$act = [string]$A.action

if ($act -eq 'launch') {
  $name = [string]$A.desktop
  if (-not $name) { Out-Err 'launch 需要 desktop(隐藏桌面名,建议用 dsh- 开头)' }
  $exe = [string]$A.exe
  if (-not $exe) { Out-Err 'launch 需要 exe(要启动的程序路径或命令)' }
  $h = [DS.Hid]::Ensure($name, $true)
  if ($h -eq [IntPtr]::Zero) { Out-Err ("创建/打开隐藏桌面「$name」失败(错误 " + [Runtime.InteropServices.Marshal]::GetLastWin32Error() + ")") }
  $parts = New-Object System.Collections.ArrayList
  [void]$parts.Add((Quote-Arg $exe))
  foreach ($x in @($A.args)) { if ($null -ne $x) { [void]$parts.Add((Quote-Arg ([string]$x))) } }
  $cmd = ($parts -join ' ')
  $cwd = $null
  if ($A.cwd) { $cwd = [string]$A.cwd }
  $appFor = $exe
  if ($exe -notmatch '[\\/]') { $appFor = $null }   # 只有文件名时让 CreateProcess 走搜索路径
  try {
    # 不重定向、不继承句柄(与验证过的原型一致):lpDesktop 指向隐藏桌面,
    # 目标进程的 console/窗口都落在隐藏桌面上;带 STARTF_USESTDHANDLES 反而会让它启动即退
    $pi = [DS.Hid]::Spawn($name, $appFor, $cmd, $cwd, $false, $null, $null)
  } catch {
    [void][DS.Hid]::CloseDesktop($h)
    Out-Err ("在隐藏桌面「$name」启动失败:" + $_.Exception.Message)
  }
  $newPid = $pi.dwProcessId
  [void][DS.Hid]::CloseHandle($pi.hProcess); [void][DS.Hid]::CloseHandle($pi.hThread); [void][DS.Hid]::CloseDesktop($h)
  $json = @{ ok = $true; action = 'launch'; pid = $newPid; desktop = $name } | ConvertTo-Json -Compress
  # Node 侧用 stdio:ignore 调本脚本(避免孙进程继承管道卡住 runPs),结果改从 resultFile 读
  if ($A.resultFile) { [IO.File]::WriteAllText([string]$A.resultFile, $json, (New-Object System.Text.UTF8Encoding($false))) }
  Write-Output $json
  exit
}

if ($act -eq 'list') {
  try { $ds = [DS.Hid]::Desktops() } catch { Out-Err ("EnumDesktops 失败:" + $_.Exception.Message) }
  @{ ok = $true; action = 'list_desktops'; desktops = @($ds) } | ConvertTo-Json -Depth 4 -Compress
  exit
}

# 隐藏桌面常驻 worker:hidden.ps1 把 Node 接给它的 stdio 管道原样交给藏在目标桌面里的
# act.ps1 -Worker 继承,自己只等这个 worker 退出(worker 退 → 桌面句柄放开,空桌面才会被系统回收)。
# Node 侧每行一个请求 JSON、每行一个响应 JSON,与当前桌面 worker 同一套协议。
if ($act -eq 'worker') {
  $name = [string]$A.desktop
  $script = [string]$A.script
  if (-not $name) { Out-Err 'worker 需要 desktop' }
  if (-not $script) { Out-Err 'worker 需要 script' }
  $h = [DS.Hid]::Ensure($name, $false)
  if ($h -eq [IntPtr]::Zero) { Out-Err "隐藏桌面「$name」不存在——先用 action=launch + desktop 在这个桌面启动程序" }
  $cmd = 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $script + '" -Worker'
  try {
    $pi = [DS.Hid]::SpawnInheritStdio($name, $cmd, $null)
  } catch {
    [void][DS.Hid]::CloseDesktop($h)
    Out-Err ("隐藏桌面 worker 启动失败:" + $_.Exception.Message)
  }
  [void][DS.Hid]::CloseHandle($pi.hThread)
  [void][DS.Hid]::WaitForSingleObject($pi.hProcess, [DS.Hid]::INFINITE)
  [void][DS.Hid]::CloseHandle($pi.hProcess)
  [void][DS.Hid]::CloseDesktop($h)
  exit 0
}

if ($act -eq 'run') {
  $name = [string]$A.desktop
  $script = [string]$A.script
  if (-not $name) { Out-Err 'run 需要 desktop' }
  if (-not $script) { Out-Err 'run 需要 script' }
  $timeout = 18000
  if ($A.timeoutMs) { $timeout = [int]$A.timeoutMs }
  $tmp = [IO.Path]::GetTempPath()
  $tag = [Guid]::NewGuid().ToString('N')
  $argPath = Join-Path $tmp "dsh-hid-$tag-args.json"
  $outPath = Join-Path $tmp "dsh-hid-$tag-out.txt"
  $errPath = Join-Path $tmp "dsh-hid-$tag-err.txt"
  $inner = $A.args
  if ($null -eq $inner) { $inner = @{} }
  [IO.File]::WriteAllText($argPath, ($inner | ConvertTo-Json -Depth 12 -Compress), (New-Object System.Text.UTF8Encoding($false)))

  $h = [DS.Hid]::Ensure($name, $false)
  if ($h -eq [IntPtr]::Zero) {
    Remove-Item -LiteralPath $argPath -ErrorAction SilentlyContinue
    Out-Err "隐藏桌面「$name」不存在——先用 action=launch + desktop 在这个桌面启动程序"
  }
  $cmd = 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $script + '" -JsonFile "' + $argPath + '"'
  try {
    $pi = [DS.Hid]::Spawn($name, $null, $cmd, $null, $true, $outPath, $errPath)
  } catch {
    [void][DS.Hid]::CloseDesktop($h)
    Remove-Item -LiteralPath $argPath -ErrorAction SilentlyContinue
    Out-Err ("隐藏桌面执行失败:" + $_.Exception.Message)
  }
  $wr = [DS.Hid]::WaitForSingleObject($pi.hProcess, [uint32]$timeout)
  $timedOut = $false
  if ($wr -eq 258) { $timedOut = $true; [void][DS.Hid]::TerminateProcess($pi.hProcess, 1); Start-Sleep -Milliseconds 200 }
  $code = 0
  [void][DS.Hid]::GetExitCodeProcess($pi.hProcess, [ref]$code)
  [void][DS.Hid]::CloseHandle($pi.hProcess); [void][DS.Hid]::CloseHandle($pi.hThread); [void][DS.Hid]::CloseDesktop($h)

  $out = ''
  if (Test-Path -LiteralPath $outPath) { $out = ([IO.File]::ReadAllText($outPath, [Text.Encoding]::UTF8)).Trim() }
  $err = ''
  if (Test-Path -LiteralPath $errPath) { $err = ([IO.File]::ReadAllText($errPath, [Text.Encoding]::UTF8)).Trim() }
  Remove-Item -LiteralPath $argPath, $outPath, $errPath -ErrorAction SilentlyContinue

  if ($timedOut) { Out-Err "隐藏桌面动作超时($timeout ms)" }
  if ($out) { Write-Output $out; exit }
  $first = ''
  if ($err) { $first = ($err -split "`r?`n")[0] }
  @{ ok = $false; error = ("隐藏桌面 PowerShell 无输出(exit $code)" + $(if ($first) { ":" + $first } else { '' })) } | ConvertTo-Json -Compress
  exit
}

Out-Err "hidden.ps1 未知动作「$act」"
