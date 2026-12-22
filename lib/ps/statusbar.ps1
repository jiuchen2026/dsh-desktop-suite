# dsh-desktop-suite statusbar.ps1 - 桌面控制执行时的屏幕状态指示
# 设计:屏幕四边一圈细发光边框(呼吸),中央零遮挡——业界通用模式
# (Windows.Graphics.Capture 黄框 / macOS 听写边框 / ScreenRim 呼吸彩边的同款思路)。
# 置顶、不激活、鼠标穿透,-Ms 后自动消失。
param(
  [int]$Ms = 2500,
  [int]$Thickness = 5
)

$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing

  $form = New-Object System.Windows.Forms.Form
  $form.FormBorderStyle = 'None'
  $form.StartPosition = 'Manual'
  $wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
  $form.Size = New-Object System.Drawing.Size(($wa.Width), ($wa.Height))
  $form.Location = New-Object System.Drawing.Point(($wa.X), ($wa.Y))
  $form.TopMost = $true
  $form.ShowInTaskbar = $false
  # 色键透明:品红做全窗透明底,四边 Panel 用青色实色
  $form.BackColor = [System.Drawing.Color]::Magenta
  $form.TransparencyKey = [System.Drawing.Color]::Magenta
  $form.Text = 'dsh-desktop-suite'

  $script:panels = @()
  foreach ($edge in 'Top', 'Bottom', 'Left', 'Right') {
    $p = New-Object System.Windows.Forms.Panel
    if ($edge -eq 'Top') { $p.SetBounds(0, 0, $wa.Width, $Thickness) }
    elseif ($edge -eq 'Bottom') { $p.SetBounds(0, ($wa.Height - $Thickness), $wa.Width, $Thickness) }
    elseif ($edge -eq 'Left') { $p.SetBounds(0, 0, $Thickness, $wa.Height) }
    else { $p.SetBounds(($wa.Width - $Thickness), 0, $Thickness, $wa.Height) }
    $p.BackColor = [System.Drawing.Color]::FromArgb(34, 211, 238)
    $form.Controls.Add($p)
    $script:panels += $p
  }

  # 鼠标穿透(WS_EX_TRANSPARENT) + 不激活(WS_EX_NOACTIVATE) + 不进任务栏(WS_EX_TOOLWINDOW)
  Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class SBWin { [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int idx); [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr hWnd, int idx, int val); }'
  $style = [SBWin]::GetWindowLong($form.Handle, -20)
  [SBWin]::SetWindowLong($form.Handle, -20, ($style -bor 0x80000 -bor 0x20 -bor 0x80))

  # 呼吸:边框亮度按正弦在暗青与亮青间摆动
  $tick = New-Object System.Windows.Forms.Timer
  $tick.Interval = 60
  $script:phase = 0.0
  $tick.Add_Tick({
    $script:phase += 0.5
    $v = 0.5 + 0.5 * [Math]::Sin($script:phase)
    $r = [int](12 + 22 * $v); $g = [int](90 + 121 * $v); $b = [int](105 + 133 * $v)
    $c = [System.Drawing.Color]::FromArgb($r, $g, $b)
    foreach ($p in $script:panels) { $p.BackColor = $c }
  })
  $tick.Start()

  $timer = New-Object System.Windows.Forms.Timer
  $timer.Interval = $Ms
  $timer.Add_Tick({ $form.Close() })
  $timer.Start()
  [System.Windows.Forms.Application]::Run($form)
  exit 0
} catch { exit 1 }
