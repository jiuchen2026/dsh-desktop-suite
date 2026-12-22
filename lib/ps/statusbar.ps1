# dsh-desktop-suite statusbar.ps1 - 桌面控制执行时的屏幕状态条
# 右下角纯黑直角小条:左侧青色呼吸点 + 白色动作文字(参考 dsh-desktop-sidecar 的 hud 设计,玖尘定稿:黑背景、方背景)。
# 置顶、不激活、鼠标穿透,2.5 秒后自动消失。
param(
  [string]$Text = '桌面控制',
  [int]$Ms = 2500
)

$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing

  $form = New-Object System.Windows.Forms.Form
  $form.FormBorderStyle = 'None'
  $form.BackColor = [System.Drawing.Color]::FromArgb(8, 8, 8)
  $form.TopMost = $true
  $form.ShowInTaskbar = $false
  $form.StartPosition = 'Manual'
  $form.Size = New-Object System.Drawing.Size(280, 46)
  $wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
  $form.Location = New-Object System.Drawing.Point(($wa.Right - 300), ($wa.Bottom - 66))
  $form.Text = 'dsh-desktop-suite'

  $dot = New-Object System.Windows.Forms.Label
  $dot.Text = [char]0x25CF
  $dot.ForeColor = [System.Drawing.Color]::FromArgb(34, 211, 238)
  $dot.BackColor = [System.Drawing.Color]::Transparent
  $dot.Font = New-Object System.Drawing.Font('Microsoft YaHei', 11)
  $dot.AutoSize = $false
  $dot.Size = New-Object System.Drawing.Size(30, 46)
  $dot.Location = New-Object System.Drawing.Point(10, 0)
  $dot.TextAlign = 'MiddleCenter'
  $form.Controls.Add($dot)

  $label = New-Object System.Windows.Forms.Label
  $label.Text = $Text
  $label.ForeColor = [System.Drawing.Color]::FromArgb(238, 244, 255)
  $label.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 10)
  $label.BackColor = [System.Drawing.Color]::Transparent
  $label.AutoSize = $false
  $label.Size = New-Object System.Drawing.Size(230, 46)
  $label.Location = New-Object System.Drawing.Point(40, 0)
  $label.TextAlign = 'MiddleLeft'
  $form.Controls.Add($label)

  # 鼠标穿透(WS_EX_TRANSPARENT) + 不激活(WS_EX_NOACTIVATE) + 不进任务栏(WS_EX_TOOLWINDOW)
  Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class SBWin { [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int idx); [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr hWnd, int idx, int val); }'
  $style = [SBWin]::GetWindowLong($form.Handle, -20)
  [SBWin]::SetWindowLong($form.Handle, -20, ($style -bor 0x80000 -bor 0x20 -bor 0x80))

  # 呼吸点:亮度在青与暗青间摆动
  $tick = New-Object System.Windows.Forms.Timer
  $tick.Interval = 90
  $script:phase = 0.0
  $tick.Add_Tick({
    $script:phase += 0.45
    $v = 0.5 + 0.5 * [Math]::Sin($script:phase)
    $r = [int](20 + 14 * $v); $g = [int](150 + 61 * $v); $b = [int](170 + 68 * $v)
    $dot.ForeColor = [System.Drawing.Color]::FromArgb($r, $g, $b)
  })
  $tick.Start()

  $timer = New-Object System.Windows.Forms.Timer
  $timer.Interval = $Ms
  $timer.Add_Tick({ $form.Close() })
  $timer.Start()
  [System.Windows.Forms.Application]::Run($form)
  exit 0
} catch { exit 1 }
