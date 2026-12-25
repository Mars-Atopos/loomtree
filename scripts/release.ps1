param(
  [Parameter(Mandatory = $true)]
  [string]$Version,
  [switch]$LocalBuild
)

$ErrorActionPreference = "Stop"

if ($Version -notmatch '^\d+\.\d+\.\d+$') {
  throw "版本号格式无效：$Version（示例：0.2.0）"
}

$repoRoot = Split-Path -Parent $PSScriptRoot
$pkgJsonPath = Join-Path $repoRoot "package.json"
$tauriConfPath = Join-Path $repoRoot "src-tauri\tauri.conf.json"
$cargoTomlPath = Join-Path $repoRoot "src-tauri\Cargo.toml"

# 1. 更新 package.json
$pkgContent = Get-Content -Raw -Encoding UTF8 $pkgJsonPath
$pkgUpdated = [regex]::Replace($pkgContent, '"version"\s*:\s*"[^"]+"', """version"": ""$Version""", 1)
Set-Content -Path $pkgJsonPath -Value $pkgUpdated -Encoding UTF8 -NoNewline

# 2. 更新 src-tauri/tauri.conf.json
$confContent = Get-Content -Raw -Encoding UTF8 $tauriConfPath
$confUpdated = [regex]::Replace($confContent, '"version"\s*:\s*"[^"]+"', """version"": ""$Version""", 1)
Set-Content -Path $tauriConfPath -Value $confUpdated -Encoding UTF8 -NoNewline

# 3. 更新 src-tauri/Cargo.toml（仅替换 [package] 段首个 version）
$cargoContent = Get-Content -Raw -Encoding UTF8 $cargoTomlPath
$cargoUpdated = [regex]::Replace($cargoContent, '(?m)^version\s*=\s*"[^"]+"', "version = ""$Version""", 1)
Set-Content -Path $cargoTomlPath -Value $cargoUpdated -Encoding UTF8 -NoNewline

Write-Host "已同步版本号为 v$Version：" -ForegroundColor Green
Write-Host "  - package.json"
Write-Host "  - src-tauri/tauri.conf.json"
Write-Host "  - src-tauri/Cargo.toml"

if ($LocalBuild) {
  $keyPath = Join-Path $env:USERPROFILE ".tauri\loomtree.key"
  if (-not (Test-Path $keyPath)) {
    throw "未找到本机签名私钥：$keyPath"
  }
  $env:TAURI_SIGNING_PRIVATE_KEY = (Get-Content -Raw $keyPath)
  $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ""

  Push-Location $repoRoot
  try {
    pnpm tauri build
    if ($LASTEXITCODE -ne 0) {
      throw "pnpm tauri build 失败，退出码：$LASTEXITCODE"
    }
  } finally {
    Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY -ErrorAction SilentlyContinue
    Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD -ErrorAction SilentlyContinue
    Pop-Location
  }

  $nsisDir = Join-Path $repoRoot "src-tauri\target\release\bundle\nsis"
  Write-Host "`n本地签名构建产物：" -ForegroundColor Green
  Get-ChildItem -Path $nsisDir -File | Select-Object Name, Length, FullName | Format-Table -AutoSize
} else {
  Write-Host "`n下一步提交并推送 Tag 即可触发 GitHub Actions 自动发版：" -ForegroundColor Cyan
  Write-Host "  git add package.json src-tauri/tauri.conf.json src-tauri/Cargo.toml"
  Write-Host "  git commit -m ""chore(release): v$Version"""
  Write-Host "  git tag v$Version"
  Write-Host "  git push origin main v$Version"
}
