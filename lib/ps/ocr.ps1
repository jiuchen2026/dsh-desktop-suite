# dsh-desktop-suite ocr.ps1 - recognize text inside one PNG with the
# Windows built-in OCR engine (Windows.Media.Ocr). Ships with Windows 10/11:
# no API key, no network, no third-party dependency.
#
# Contract with lib/index.js: print exactly one JSON object on stdout and exit 0
# on success; print { ok:false, error } and exit 1 on failure.
#
# Result fields:
#   ok, text, language, lines [{ text, rect:{x,y,w,h}, words:[{text,x,y,w,h}] }],
#   word_count, image_width, image_height, scaled, max_edge, elapsed_ms, error
#
# Notes:
#  - ASCII only on purpose: Windows PowerShell 5.1 mis-parses non-BOM UTF-8
#    scripts that contain non-ASCII comments.
#  - Bitmaps larger than OcrEngine.MaxImageDimension are downscaled at decode
#    time instead of failing.
#  - stdout is switched to UTF-8 before the JSON is printed.

param(
  [string]$JsonFile = '',
  [string]$Path = '',
  [string]$Language = ''
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

function Emit([bool]$ok, $obj) {
  $obj.ok = $ok
  $json = $obj | ConvertTo-Json -Depth 6 -Compress
  [Console]::Out.WriteLine($json)
  if ($ok) { exit 0 } else { exit 1 }
}

function Fail([string]$msg) {
  Emit $false @{ text = ''; language = ''; lines = @(); word_count = 0; image_width = 0; image_height = 0; scaled = $false; max_edge = 0; elapsed_ms = 0; error = $msg }
}

if ($JsonFile) {
  try {
    $cfg = (Get-Content -LiteralPath $JsonFile -Raw -Encoding UTF8 | ConvertFrom-Json)
    if ($cfg.path) { $Path = $cfg.path }
    if ($cfg.language) { $Language = $cfg.language }
  } catch { Fail "ocr: cannot read json args: $($_.Exception.Message)" }
}

$sw = [System.Diagnostics.Stopwatch]::StartNew()
if (-not $Path -or -not (Test-Path -LiteralPath $Path)) { Fail "ocr: image file not found: $Path" }

try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  [void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
  [void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
  [void][Windows.Storage.StorageFile, Windows.Foundation, ContentType = WindowsRuntime]
  [void][Windows.Storage.Streams.RandomAccessStream, Windows.Foundation, ContentType = WindowsRuntime]
  [void][Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]
} catch { Fail "ocr: cannot load WinRT types (need Windows PowerShell 5.1): $($_.Exception.Message)" }

# Await a WinRT IAsyncOperation of $ResultType and return its result.
function AwaitOp($op, $resultType) {
  $asTask = $null
  foreach ($m in [System.WindowsRuntimeSystemExtensions].GetMethods()) {
    if ($m.Name -eq 'AsTask' -and $m.GetParameters().Count -eq 1 -and $m.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1') { $asTask = $m; break }
  }
  if (-not $asTask) { throw 'WindowsRuntimeSystemExtensions.AsTask not found' }
  $netTask = $asTask.MakeGenericMethod($resultType).Invoke($null, @($op))
  $netTask.Wait(-1) | Out-Null
  return $netTask.Result
}

try {
  $available = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | ForEach-Object { $_.LanguageTag })
  $engine = $null; $usedTag = ''
  if ($Language) {
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage((New-Object Windows.Globalization.Language($Language)))
    $usedTag = $Language
  }
  if (-not $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
  if (-not $engine) { Fail ("ocr: no OCR engine available on this machine; installed languages: " + ($available -join ', ')) }
  $usedTag = $engine.RecognizerLanguage.LanguageTag
  $maxEdge = [int][Windows.Media.Ocr.OcrEngine]::MaxImageDimension

  $file = AwaitOp ([Windows.Storage.StorageFile]::GetFileFromPathAsync((Resolve-Path -LiteralPath $Path).Path)) ([Windows.Storage.StorageFile])
  $stream = AwaitOp ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $decoder = AwaitOp ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])

  $w = $decoder.OrientedPixelWidth; $h = $decoder.OrientedPixelHeight
  $scaled = $false; $transform = New-Object Windows.Graphics.Imaging.BitmapTransform
  if ($w -gt $maxEdge -or $h -gt $maxEdge) {
    $scale = [double]$maxEdge / [double][Math]::Max($w, $h)
    $transform.ScaledWidth = [int]([Math]::Floor($w * $scale)); $transform.ScaledHeight = [int]([Math]::Floor($h * $scale))
    $scaled = $true
  }
  $bitmap = AwaitOp ($decoder.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied, $transform, [Windows.Graphics.Imaging.ExifOrientationMode]::IgnoreExifOrientation, [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage)) ([Windows.Graphics.Imaging.SoftwareBitmap])

  $result = AwaitOp ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $linesOut = @(); $wordCount = 0
  foreach ($line in $result.Lines) {
    $words = @()
    foreach ($wd in $line.Words) {
      $r = $wd.BoundingRect
      $words += @{ text = $wd.Text; x = [int]$r.X; y = [int]$r.Y; w = [int]$r.Width; h = [int]$r.Height }
      $wordCount++
    }
    $lr = $line.BoundingRect
    $linesOut += @{ text = $line.Text; rect = @{ x = [int]$lr.X; y = [int]$lr.Y; w = [int]$lr.Width; h = [int]$lr.Height }; words = $words }
  }
  $sw.Stop()
  Emit $true @{
    text = $result.Text; language = $usedTag; lines = $linesOut; word_count = $wordCount
    image_width = [int]$w; image_height = [int]$h; scaled = $scaled; max_edge = $maxEdge
    elapsed_ms = $sw.Elapsed.Milliseconds; error = $null
  }
} catch { Fail "ocr: $($_.Exception.Message)" }
