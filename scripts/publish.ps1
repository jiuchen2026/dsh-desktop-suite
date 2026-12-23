# 发布.ps1 — 用 REST API 直推本地目录到 GitHub(网络差也能用)
# 用法: pwsh 发布.ps1 -Repo jiuchen2026/仓库名 [-Dir 本地目录] [-Message 说明]
# 依赖: git credential fill 取 GitHub 凭据(与 git push 同源);api.github.com 可达。
# 行为: 首次自动建仓+初始化;已传过且内容没变的文件自动跳过,只传新增和改动。

param(
  [Parameter(Mandatory = $true)][string]$Repo,   # owner/name
  [string]$Dir = (Get-Location).Path,
  [string]$Message = "publish via api"
)

$ErrorActionPreference = 'Stop'

# --- 凭据(优先环境变量,其次 git credential) ---
$tok = $env:GH_TOKEN; if (-not $tok) { $tok = $env:GITHUB_TOKEN }
if (-not $tok) {
  $raw = "url=https://github.com`n" | git credential fill 2>$null
  $tok = ($raw | Where-Object { $_ -like 'password=*' }) -replace '^password=', ''
}
if (-not $tok) { throw "拿不到 GitHub 凭据:设 GH_TOKEN 环境变量,或任意 git push 一次完成浏览器授权" }
$H = @{ Authorization = "token $tok"; 'User-Agent' = 'publish-ps1' }

function Api($Method, $Uri, $Body) {
  $opt = @{ Method = $Method; Uri = $Uri; Headers = $H; TimeoutSec = 30 }
  if ($Body) { $opt.Body = $Body | ConvertTo-Json -Depth 5; $opt.ContentType = 'application/json' }
  Invoke-RestMethod @opt
}

# --- 收集文件(排除 .git) ---
$files = Get-ChildItem -LiteralPath $Dir -Recurse -File | Where-Object { $_.FullName -notmatch '\\\.git(\\|$)' }
if (-not $files) { throw "目录里没有文件: $Dir" }

# --- 建仓(不存在才建) ---
$exist = $null
try { $exist = Api Get "https://api.github.com/repos/$Repo" } catch {}
if (-not $exist) {
  try {
    $null = Api Post 'https://api.github.com/user/repos' @{ name = ($Repo -split '/')[1]; private = $false }
    "仓库已创建: $Repo"
  } catch {
    # GET /repos 偶发失败时会误进建仓;GitHub 422 name already exists = 仓库其实在,继续上传
    if ($_.Exception.Message -match 'already exists') { "仓库已存在: $Repo" }
    else { throw }
  }
}

# --- 逐文件上传(sha 相同跳过) ---
$done = 0; $skip = 0
foreach ($f in $files) {
  $rel = $f.FullName.Substring($Dir.Length).TrimStart('\') -replace '\\', '/'
  $b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes($f.FullName))
  $sha = $null
  try { $sha = (Api Get "https://api.github.com/repos/$Repo/contents/$rel").sha } catch {}
  if ($sha) {
    $meta = Api Get "https://api.github.com/repos/$Repo/contents/$rel"
    if ($meta.size -eq $f.Length -and $meta.encoding -eq 'base64') {
      $localBytes = [IO.File]::ReadAllBytes($f.FullName)
      $remoteBytes = [Convert]::FromBase64String(($meta.content -replace "`n", ''))
      if ([Convert]::ToBase64String($localBytes) -eq [Convert]::ToBase64String($remoteBytes)) { $skip++; continue }
    }
  }
  $body = @{ message = $Message; content = $b64; branch = 'main' }
  if ($sha) { $body.sha = $sha }
  $null = Api Put "https://api.github.com/repos/$Repo/contents/$rel" $body
  $done++
}

"https://github.com/$Repo  上传 $done,跳过 $skip,共 $($files.Count) 个文件"
