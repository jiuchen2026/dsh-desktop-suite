/**
 * 礼貌让路(takeover 用):用户正在动鼠标键盘时,不直接抢——
 * 亮等待光带(amber),等用户停手 10 秒再执行;55 秒还不停手就停下不执行,
 * 黄灯保持,让用户重选控制方案(不是放弃任务)。
 * 检测用 GetLastInputInfo(零挂钩零驱动),检测与等待在一个 pwsh 进程里完成。
 */
import { spawn } from 'node:child_process'

export const PS_IDLE_SCRIPT = `
$src = @'
using System;
using System.Runtime.InteropServices;
public static class LI {
  [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO p);
  public static int Idle() {
    LASTINPUTINFO i = new LASTINPUTINFO();
    i.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
    if (!GetLastInputInfo(ref i)) return int.MaxValue;
    unchecked { uint now = (uint)Environment.TickCount; if (i.dwTime > now) return int.MaxValue; return (int)(now - i.dwTime); }
  }
}
'@
Add-Type -TypeDefinition $src
$deadline = [DateTime]::UtcNow.AddSeconds(55)
$announced = $false
while ([DateTime]::UtcNow -lt $deadline) {
  $idle = [LI]::Idle()
  if ($idle -ge 10000) { Write-Output 'free'; exit 0 }
  if (-not $announced) { Write-Output 'busy'; $announced = $true }
  Start-Sleep -Milliseconds 400
}
Write-Output 'timeout'
`

/** 等用户停手。onBusy 在确认用户忙碌时调用一次(调用方负责亮等待灯)。返回 {lit, timedOut}。 */
export function politeWait(onBusy) {
  return new Promise((resolve) => {
    let buf = ''
    let lit = false
    const ps = spawn('powershell.exe', ['-NoProfile', '-STA', '-NonInteractive', '-Command', PS_IDLE_SCRIPT], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    const hardTimer = setTimeout(() => { try { ps.kill() } catch {} }, 65000)
    ps.stdout.on('data', (d) => {
      buf += d
      if (!lit && buf.includes('busy')) { lit = true; if (onBusy) onBusy() }
    })
    ps.on('error', () => { clearTimeout(hardTimer); resolve({ lit, timedOut: false }) })
    ps.on('exit', () => { clearTimeout(hardTimer); resolve({ lit, timedOut: buf.includes('timeout') }) })
  })
}
