# dsh-desktop-suite statusbar.ps1 - 桌面控制执行时的屏幕状态条
# 右下角深色圆角小卡:青色文字显示当前动作。置顶、不激活、鼠标穿透,2.5 秒后自动消失。
# 借鉴 dsh-desktop-sidecar 的状态条体验(老前辈)。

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
  $form.BackColor = [System.Drawing.Color]::FromArgb(16, 20, 29)
  $form.TopMost = $true
  $form.ShowInTaskbar = $false
  $form.StartPosition = 'Manual'
  $form.Size = New-Object System.Drawing.Size(270, 42)
  $wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
  $form.Location = New-Object System.Drawing.Point($wa.Right - 290, $wa.Bottom - 62)
  $form.Text = 'dsh-desktop-suite'

  $label = New-Object System.Windows.Forms.Label
  $label.Text = $Text
  $label.ForeColor = [System.Drawing.Color]::FromArgb(142, 231, 245)
  $label.Font = New-Object System.Drawing.Font('Microsoft YaHei', 10)
  $label.Dock = 'Fill'
  $label.TextAlign = 'MiddleCenter'
  $form.Controls.Add($label)

  # 鼠标穿透(WS_EX_TRANSPARENT) + 不激活(WS_EX_NOACTIVATE) + 不进任务栏(WS_EX_TOOLWINDOW)
  Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class SBWin { [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int idx); [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr hWnd, int idx, int val); }'
  $style = [SBWin]::GetWindowLong($form.Handle, -20)
  [SBWin]::SetWindowLong($form.Handle, -20, ($style -bor 0x80000 -bor 0x20 -bor 0x80))

  $form.Show()
  $timer = New-Object System.Windows.Forms.Timer
  $timer.Interval = $Ms
  $timer.Add_Tick({ $form.Close() })
  $timer.Start()
  [System.Windows.Forms.Application]::Run($form)
  exit 0
} catch { exit 1 }
