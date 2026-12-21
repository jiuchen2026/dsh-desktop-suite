# dsh-desktop-suite diff.ps1 - frame difference ratio between two PNGs.
# Used by the course watcher: a low ratio means the picture has not changed,
# i.e. the video is paused or stalled.
#
# Contract: print one JSON object { ok, diff_ratio, width, height, sampled,
# changed_px, error } and exit 0; exit 1 with ok=false on failure.
#
# The comparison samples every $Step-th pixel in both axes and counts a pixel
# as changed when any channel differs by more than $Threshold (0-255).

param(
  [string]$JsonFile = '',
  [string]$A = '',
  [string]$B = '',
  [int]$Step = 4,
  [int]$Threshold = 24
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

function Emit([bool]$ok, $obj) {
  $obj.ok = $ok
  [Console]::Out.WriteLine(($obj | ConvertTo-Json -Depth 3 -Compress))
  if ($ok) { exit 0 } else { exit 1 }
}

function Fail([string]$msg) { Emit $false @{ diff_ratio = 0; width = 0; height = 0; sampled = 0; changed_px = 0; error = $msg } }

if ($JsonFile) {
  try {
    $cfg = (Get-Content -LiteralPath $JsonFile -Raw -Encoding UTF8 | ConvertFrom-Json)
    if ($cfg.a) { $A = $cfg.a }
    if ($cfg.b) { $B = $cfg.b }
    if ($cfg.step) { $Step = [int]$cfg.step }
    if ($cfg.threshold) { $Threshold = [int]$cfg.threshold }
  } catch { Fail "diff: cannot read json args: $($_.Exception.Message)" }
}

try {
  Add-Type -AssemblyName System.Drawing
  if (-not $A -or -not $B -or -not (Test-Path -LiteralPath $A) -or -not (Test-Path -LiteralPath $B)) { Fail "diff: input image(s) not found" }
  $ba = New-Object System.Drawing.Bitmap($A)
  $bb = New-Object System.Drawing.Bitmap($B)
  try {
    $w = [Math]::Min($ba.Width, $bb.Width); $h = [Math]::Min($ba.Height, $bb.Height)
    if ($w -lt 1 -or $h -lt 1) { Fail "diff: empty image" }
    $step = [Math]::Max(1, $Step)
    $changed = 0; $sampled = 0
    for ($y = 0; $y -lt $h; $y += $step) {
      for ($x = 0; $x -lt $w; $x += $step) {
        $pa = $ba.GetPixel($x, $y); $pb = $bb.GetPixel($x, $y)
        if ([Math]::Abs($pa.R - $pb.R) -gt $Threshold -or [Math]::Abs($pa.G - $pb.G) -gt $Threshold -or [Math]::Abs($pa.B - $pb.B) -gt $Threshold) { $changed++ }
        $sampled++
      }
    }
    $ratio = if ($sampled -gt 0) { [Math]::Round($changed / $sampled, 5) } else { 0 }
    Emit $true @{ diff_ratio = $ratio; width = $w; height = $h; sampled = $sampled; changed_px = $changed; error = $null }
  } finally {
    $ba.Dispose(); $bb.Dispose()
  }
} catch { Fail "diff: $($_.Exception.Message)" }
