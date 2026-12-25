# dsh-desktop-suite statusbar.ps1 - 桌面控制执行时的屏幕状态指示
# 设计:屏幕四边一圈霓虹光带——贴边 2px 亮芯 + GammaCorrection 单层渐变,整窗 alpha 呼吸。
# UpdateLayeredWindow 逐像素 alpha,中央零遮挡。置顶、不激活、鼠标穿透。
# -StateFile 给定时常驻(不按 -Ms 熄灭):每 50ms 轮询状态文件里的颜色名,
# 颜色变化时用 260ms ease-out 做颜色/呼吸参数插值(不换进程、不闪断)。
param(
  [int]$Ms = 2500,
  [int]$Glow = 22,
  [int]$GlowBottom = 42,
  [string]$Color = 'cyan',
  [int]$OwnerPid = 0,
  [string]$StateFile = ''
)

$ErrorActionPreference = 'Stop'
try {
  # 必须在第一个窗口/GDI 调用前声明 DPI aware,否则 bitmap 被虚拟化拉伸(右缘取整堆叠出条纹)
  Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public class SBDpi { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }'
  [SBDpi]::SetProcessDPIAware() | Out-Null
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing

  Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class PerPixelAlpha {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; public POINT(int x, int y) { X = x; Y = y; } }
  [StructLayout(LayoutKind.Sequential)] public struct SIZE { public int CX, CY; public SIZE(int cx, int cy) { CX = cx; CY = cy; } }
  [StructLayout(LayoutKind.Sequential)] public struct BLENDFUNCTION { public byte BlendOp, BlendFlags, SourceConstantAlpha, AlphaFormat; }
  [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr h);
  [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr h, IntPtr dc);
  [DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleDC(IntPtr dc);
  [DllImport("gdi32.dll")] public static extern bool DeleteDC(IntPtr dc);
  [DllImport("gdi32.dll")] public static extern IntPtr SelectObject(IntPtr dc, IntPtr obj);
  [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr obj);
  [DllImport("user32.dll", SetLastError = true)] public static extern bool UpdateLayeredWindow(IntPtr hwnd, IntPtr dst, ref POINT pDst, ref SIZE sz, IntPtr src, ref POINT pSrc, int key, ref BLENDFUNCTION bf, int flags);
  IntPtr memDc, hBitmap, old;
  public bool LastOk = true;
  void Update(IntPtr hwnd, System.Drawing.Bitmap bmp, byte opacity) {
    SIZE sz = new SIZE(bmp.Width, bmp.Height);
    POINT src = new POINT(0, 0), dst = new POINT(0, 0);
    BLENDFUNCTION bf = new BLENDFUNCTION { BlendOp = 0, BlendFlags = 0, SourceConstantAlpha = opacity, AlphaFormat = 1 };
    LastOk = UpdateLayeredWindow(hwnd, IntPtr.Zero, ref dst, ref sz, memDc, ref src, 0, ref bf, 2);
  }
  public void SetBitmap(IntPtr hwnd, System.Drawing.Bitmap bmp, byte opacity) {
    if (hBitmap == IntPtr.Zero) {
      IntPtr screenDc = GetDC(IntPtr.Zero);
      memDc = CreateCompatibleDC(screenDc);
      hBitmap = bmp.GetHbitmap(System.Drawing.Color.FromArgb(0));
      old = SelectObject(memDc, hBitmap);
      ReleaseDC(IntPtr.Zero, screenDc);
    }
    Update(hwnd, bmp, opacity);
  }
  public void ReplaceBitmap(IntPtr hwnd, System.Drawing.Bitmap bmp, byte opacity) {
    if (memDc == IntPtr.Zero) { SetBitmap(hwnd, bmp, opacity); return; }
    if (hBitmap != IntPtr.Zero) { SelectObject(memDc, old); DeleteObject(hBitmap); hBitmap = IntPtr.Zero; }
    hBitmap = bmp.GetHbitmap(System.Drawing.Color.FromArgb(0));
    old = SelectObject(memDc, hBitmap);
    Update(hwnd, bmp, opacity);
  }
  public void Cleanup() { if (hBitmap != IntPtr.Zero) { SelectObject(memDc, old); DeleteObject(hBitmap); DeleteDC(memDc); hBitmap = IntPtr.Zero; } }
}
"@ | Out-Null

  $form = New-Object System.Windows.Forms.Form
  $form.FormBorderStyle = 'None'
  $form.StartPosition = 'Manual'
  $wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
  $form.Size = New-Object System.Drawing.Size(($wa.Width), ($wa.Height))
  $form.Location = New-Object System.Drawing.Point(($wa.X), ($wa.Y))
  $form.TopMost = $true
  $form.ShowInTaskbar = $false
  $form.BackColor = [System.Drawing.Color]::Black
  $form.Text = 'dsh-desktop-suite'

  # 配色按功能语义:cyan=执行中 green=成功 amber=等你确认 red=警告/错误 white=后台(低透明白,不干扰)
  $palette = @{
    cyan = @(34, 211, 238); green = @(22, 163, 74); amber = @(251, 191, 36)
    red = @(248, 113, 113); white = @(235, 240, 245)
  }
  if (-not $palette.ContainsKey($Color)) { $Color = 'cyan' }
  # 呼吸分档:执行=余光级微呼吸(不抢注意,抢注意靠颜色切换);后台白=提亮到肉眼可辨(1.2.2:此前 95 边缘 alpha 太淡,后台白灯看不见);完成=快闪;确认/警告=快而明显
  $breath = @{
    cyan = @{ base = 140; amp = 25; rate = 0.063 }; white = @{ base = 165; amp = 30; rate = 0.063 }
    green = @{ base = 130; amp = 100; rate = 0.31 }
    amber = @{ base = 140; amp = 60; rate = 0.157 }; red = @{ base = 140; amp = 70; rate = 0.157 }
  }
  if (-not $PSBoundParameters.ContainsKey('Ms')) {
    # 不带 -Ms 时按语义定时长:绿=4.5s,确认/警告=4s,执行中/后台=4.5s
    $sem = @{ green = 4500; amber = 4000; red = 4000; cyan = 4500; white = 4500 }
    if ($sem.ContainsKey($Color)) { $Ms = $sem[$Color] }
  }

  # 画一帧光晕:贴边亮芯 + GammaCorrection 单层渐变(视觉平滑衰减),颜色/透明度可随过渡帧变
  function New-LampBitmap([int]$r, [int]$gr, [int]$b, [int]$ea) {
    $nb = New-Object System.Drawing.Bitmap($wa.Width, $wa.Height)
    $ng = [System.Drawing.Graphics]::FromImage($nb)
    $edge = [System.Drawing.Color]::FromArgb($ea, $r, $gr, $b)
    $fade = [System.Drawing.Color]::FromArgb(0, $r, $gr, $b)
    foreach ($side in 'T', 'B', 'L', 'R') {
      if ($side -eq 'T' -or $side -eq 'B') {
        $h = $Glow
        if ($side -eq 'B') { $h = $GlowBottom }
        $y0 = 0; $c0 = $edge; $c1 = $fade
        if ($side -eq 'B') { $y0 = $wa.Height - $h; $c0 = $fade; $c1 = $edge }
        $br = New-Object System.Drawing.Drawing2D.LinearGradientBrush((New-Object System.Drawing.Point(0, $y0)), (New-Object System.Drawing.Point(0, ($y0 + $h))), $c0, $c1)
        $br.GammaCorrection = $true
        $ng.FillRectangle($br, 0, $y0, $wa.Width, $h)
        $br.Dispose()
      } else {
        $x0 = 0; $c0 = $edge; $c1 = $fade
        if ($side -eq 'R') { $x0 = $wa.Width - $Glow; $c0 = $fade; $c1 = $edge }
        $br = New-Object System.Drawing.Drawing2D.LinearGradientBrush((New-Object System.Drawing.Point($x0, 0)), (New-Object System.Drawing.Point(($x0 + $Glow), 0)), $c0, $c1)
        $br.GammaCorrection = $true
        $ng.FillRectangle($br, $x0, 0, $Glow, $wa.Height)
        $br.Dispose()
      }
    }
    $ng.Dispose()
    return $nb
  }

  $rgb = $palette[$Color]
  $edgeA = 185; if ($Color -eq 'white') { $edgeA = 165 }  # 后台白比青稍透明一点,但要肉眼可辨(1.2.2:95 太淡看不见)
  $bmp = New-LampBitmap ([int]$rgb[0]) ([int]$rgb[1]) ([int]$rgb[2]) ([int]$edgeA)

  # 鼠标穿透(WS_EX_TRANSPARENT) + 不激活(WS_EX_NOACTIVATE) + 分层(WS_EX_LAYERED) + 不进任务栏(WS_EX_TOOLWINDOW)
  Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class SBWin2 { [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int idx); [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr hWnd, int idx, int val); }'
  $style = [SBWin2]::GetWindowLong($form.Handle, -20)
  [SBWin2]::SetWindowLong($form.Handle, -20, ($style -bor 0x80000 -bor 0x20 -bor 0x80))

  $form.Show()
  $alpha = New-Object PerPixelAlpha
  $alpha.SetBitmap($form.Handle, $bmp, 255)

  $bp = $breath[$Color]
  $tick = New-Object System.Windows.Forms.Timer
  $tick.Interval = 50
  $script:phase = 0.0
  # 当前值(过渡中连续变化)与目标值
  $script:curR = [double]$rgb[0]; $script:curG = [double]$rgb[1]; $script:curB = [double]$rgb[2]; $script:curA = [double]$edgeA
  $script:curBase = [double]$bp.base; $script:curAmp = [double]$bp.amp; $script:curRate = [double]$bp.rate
  $script:transOn = $false
  $script:transT0 = [DateTime]::UtcNow
  $script:pending = $Color
  $script:stateFile = $StateFile
  $script:lampForm = $form
  $script:lampAlpha = $alpha
  $script:lampBmp = $bmp
  $script:lampPalette = $palette
  $script:lampBreath = $breath
  $script:isOff = $false
  $tick.Add_Tick({
    # 1.2.5 自愈一:可见状态与 isOff 脱节(Hide/Show 丢失)时拉回——治窗在但灯不亮的瞬态
    try { if ($script:lampForm.Visible -eq $script:isOff) { if ($script:isOff) { $script:lampForm.Hide() } else { $script:lampForm.Show() } } } catch {}
    # 1) 状态文件轮询:off=熄灯(隐藏窗体,进程常驻等下次点亮);颜色名变了才开始过渡
    if ($script:stateFile -and (Test-Path -LiteralPath $script:stateFile)) {
      try {
        $c = ([IO.File]::ReadAllText($script:stateFile)).Trim()
        if ($c -eq 'off') {
          if (-not $script:isOff) { $script:isOff = $true; $script:pending = 'off'; $script:lampForm.Hide() }
          return
        }
        if ($c -and $c -ne $script:pending -and $script:lampPalette.ContainsKey($c)) {
          if ($script:isOff) { $script:isOff = $false; $script:lampForm.Show() }
          $p = $script:lampPalette[$c]; $eb = $script:lampBreath[$c]
          $script:fromR = $script:curR; $script:fromG = $script:curG; $script:fromB = $script:curB; $script:fromA = $script:curA
          $script:fromBase = $script:curBase; $script:fromAmp = $script:curAmp; $script:fromRate = $script:curRate
          $script:toR = [double]$p[0]; $script:toG = [double]$p[1]; $script:toB = [double]$p[2]
          $script:toA = [double]185; if ($c -eq 'white') { $script:toA = [double]165 }
          $script:toBase = [double]$eb.base; $script:toAmp = [double]$eb.amp; $script:toRate = [double]$eb.rate
          $script:transT0 = [DateTime]::UtcNow
          $script:transOn = $true
          $script:pending = $c
        }
      } catch {}
    }
    if ($script:isOff) { return }
    # 2) 过渡插值:260ms ease-out,颜色/透明度/呼吸参数一起渐变
    $redraw = $false
    if ($script:transOn) {
      $el = ([DateTime]::UtcNow - $script:transT0).TotalMilliseconds
      $pr = [Math]::Min(1.0, $el / 260.0)
      $e = 1.0 - (1.0 - $pr) * (1.0 - $pr)
      $script:curR = $script:fromR + ($script:toR - $script:fromR) * $e
      $script:curG = $script:fromG + ($script:toG - $script:fromG) * $e
      $script:curB = $script:fromB + ($script:toB - $script:fromB) * $e
      $script:curA = $script:fromA + ($script:toA - $script:fromA) * $e
      $script:curBase = $script:fromBase + ($script:toBase - $script:fromBase) * $e
      $script:curAmp = $script:fromAmp + ($script:toAmp - $script:fromAmp) * $e
      $script:curRate = $script:fromRate + ($script:toRate - $script:fromRate) * $e
      $redraw = $true
      if ($pr -ge 1.0) {
        $script:curR = $script:toR; $script:curG = $script:toG; $script:curB = $script:toB; $script:curA = $script:toA
        $script:curBase = $script:toBase; $script:curAmp = $script:toAmp; $script:curRate = $script:toRate
        $script:transOn = $false
      }
    }
    # 3) 呼吸 alpha
    $script:phase += $script:curRate
    $v = 0.5 + 0.5 * [Math]::Sin($script:phase)
    $a = [int]($script:curBase + $script:curAmp * $v)
    if ($redraw) {
      $nb = New-LampBitmap ([int][Math]::Round($script:curR)) ([int][Math]::Round($script:curG)) ([int][Math]::Round($script:curB)) ([int][Math]::Round($script:curA))
      $script:lampAlpha.ReplaceBitmap($script:lampForm.Handle, $nb, [byte]$a)
      try { $script:lampBmp.Dispose() } catch {}
      $script:lampBmp = $nb
    } else {
      $script:lampAlpha.SetBitmap($script:lampForm.Handle, $script:lampBmp, [byte]$a)
    }
    # 1.2.5 自愈二:UpdateLayeredWindow 静默失败(窗显示但内容透明)时立即重建 memDc+bitmap 重画,失败记日志
    if (-not $script:lampAlpha.LastOk) {
      try { [IO.File]::AppendAllText("$env:TEMP\dsh-desktop-suite-lamp.log", "$(Get-Date -Format 'HH:mm:ss.fff') ULW fail`r`n") } catch {}
      try { $script:lampAlpha.ReplaceBitmap($script:lampForm.Handle, $script:lampBmp, [byte]$a) } catch {}
    }
  })
  $tick.Start()

  if ($Ms -gt 0) {
    $timer = New-Object System.Windows.Forms.Timer
    $timer.Interval = $Ms
    $timer.Add_Tick({ $script:lampForm.Close() })
    $timer.Start()
  }
  if ($OwnerPid -gt 0) {
    $script:ownerPid = $OwnerPid
    $lifeTimer = New-Object System.Windows.Forms.Timer
    $lifeTimer.Interval = 2000
    $lifeTimer.Add_Tick({ try { [void][System.Diagnostics.Process]::GetProcessById($script:ownerPid) } catch { $script:lampForm.Close() } })
    $lifeTimer.Start()
  }
  [System.Windows.Forms.Application]::Run($form)
  $alpha.Cleanup()
  try { $script:lampBmp.Dispose() } catch {}
  exit 0
} catch { exit 1 }
