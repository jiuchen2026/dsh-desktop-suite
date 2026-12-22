$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -Path 'D:\GitHub\dsh-desktop-suite\lib\native\DesktopSuite.dll'

$f = New-Object System.Windows.Forms.Form
$f.Text = 'ev-regress-host'
$f.Size = New-Object System.Drawing.Size(420, 180)
$tb = New-Object System.Windows.Forms.TextBox
$tb.Name = 'evHostBox'
$tb.Text = 'initial-value-0'
$tb.SetBounds(20, 30, 360, 26)
$f.Controls.Add($tb)
$f.Show()
[System.Windows.Forms.Application]::DoEvents()

$auto = [System.Windows.Automation.AutomationElement]
$root = $auto::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, 'ev-regress-host')
$win = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
if (-not $win) { throw '宿主窗口没找到' }
$cond2 = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, 'initial-value-0')
$edit = $win.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond2)
if (-not $edit) { throw 'EDIT 没找到' }
Write-Output ("T1 目标控件 hwnd=" + $edit.Current.NativeWindowHandle + " class=" + $edit.Current.ClassName)

# UI 线程 Timer 800ms 后改文本——Tick 靠 EvWait 的 Pump() 派发,顺带验证消息泵
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 800
$timer.Add_Tick({ $tb.Text = 'ev-hit-regress-0122'; $timer.Stop() })
$timer.Start()

$r1 = [DS.Uia]::EvWait($edit, [System.Windows.Automation.AutomationProperty[]]@($auto::NameProperty), @('Name'), 15000, $null)
Write-Output ("T1 全链路: " + ($r1 -replace [char]31, ' | '))
Write-Output ("T1 宿主现值: " + $tb.Text + "  (若已是 ev-hit 说明写入成功、事件路没收到)")

# T2:记事本菜单项(NativeWindowHandle=0)订阅,期间开关计算器,期待 timeout 不误命中
$np = Start-Process notepad -PassThru
Start-Sleep -Milliseconds 1500
$condNp = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $np.Id)
$npWin = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $condNp)
$noHwnd = $null
if ($npWin) {
  foreach ($c in $npWin.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) {
    try { if ($c.Current.Name -and $c.Current.NativeWindowHandle -eq 0) { $noHwnd = $c; break } } catch { }
  }
}
if ($noHwnd) {
  Write-Output ("T2 目标「" + $noHwnd.Current.Name + "」hwnd=0 (win-event 路应关闭)")
  $calc = Start-Process calc -PassThru
  Start-Sleep -Milliseconds 1200
  $r2 = [DS.Uia]::EvWait($noHwnd, [System.Windows.Automation.AutomationProperty[]]@($auto::NameProperty), @('Name'), 8000, $null)
  Write-Output ("T2 结果: " + ($r2 -replace [char]31, ' | ') + "  (期待 timeout)")
  try { if ($calc -and -not $calc.HasExited) { $calc.Kill() } } catch { }
} else {
  Write-Output 'T2 跳过:记事本里没找到 hwnd=0 的命名控件'
}
try { if ($np -and -not $np.HasExited) { $np.Kill() } } catch { }

$f.Close()
Write-Output 'DONE'
