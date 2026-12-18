# dsh-desktop-suite · 编译预编译程序集 DesktopSuite.dll
# 用法:powershell -NoProfile -ExecutionPolicy Bypass -File lib\native\build.ps1
# 只改 DesktopSuite.cs 后才需要重跑;没有 DLL 时脚本会自动现场编译源码兜底。
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$src = Join-Path $here 'DesktopSuite.cs'
$out = Join-Path $here 'DesktopSuite.dll'

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName WindowsBase
Add-Type -AssemblyName System

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
if (-not (Test-Path -LiteralPath $csc)) { throw '找不到 .NET Framework 4.x 自带的 csc.exe' }

$refs = @(
  [System.Windows.Automation.AutomationElement].Assembly.Location,
  [System.Windows.Automation.ControlType].Assembly.Location,
  [System.Windows.Rect].Assembly.Location
) | Select-Object -Unique

$args = @('/nologo', '/target:library', '/optimize+', '/codepage:65001', ('/out:' + $out))
foreach ($r in $refs) { $args += ('/r:' + $r) }
$args += $src

& $csc @args
if ($LASTEXITCODE -ne 0) { throw "csc 编译失败(exit $LASTEXITCODE)" }
$fi = Get-Item -LiteralPath $out
"built {0} ({1} bytes)" -f $fi.FullName, $fi.Length
