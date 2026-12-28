#Requires -Version 5.1
<#
.SYNOPSIS
    让手机上的 U-Time 追上本机最新版（铁律十三的 APK 侧）。

.DESCRIPTION
    Windows 那侧靠 tools/sync-app-shortcuts.ps1 把所有 .lnk 指回固定运行路径；
    手机这侧没有 .lnk，只有「已安装的包」和「下载目录里残留的旧 apk」。本脚本做三件事：

      1. 探测 adb 与在线设备 —— 没有设备就静默跳过，绝不阻塞构建
      2. 读 com.yile.letime 的 versionName，与 le-time-management/package.json 比对
      3. 版本落后就把最新 apk 覆盖安装上去（adb install -r）。同包名同签名 ⇒ 升级安装，
         数据保留，不需要先卸载

    另会列出手机存储里名字像 UTime 的 apk；加 -CleanOldApk 才删掉版本号不等于当前的旧包
    （防止以后在文件管理器里误点回旧版本）。

.PARAMETER Apk
    最新 apk。默认 .workbuddy-ai\tmp\release-v<ver>\UTime-v<ver>-universal.apk，
    回退到 le-time-management\src-tauri\gen\android 的构建输出。

.PARAMETER Adb
    显式指定 adb.exe；不给就按常见安装路径与 PATH 自动探测。

.PARAMETER NoInstall
    只报告手机上的版本，不安装。

.PARAMETER CleanOldApk
    删除手机 Download 与根目录下版本号不等于当前的 UTime apk。

.PARAMETER Quiet
    只打结论行。

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File tools/sync-android-app.ps1

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File tools/sync-android-app.ps1 -NoInstall
#>
[CmdletBinding()]
param(
    [string]$Apk,
    [string]$Adb,
    [switch]$NoInstall,
    [switch]$CleanOldApk,
    [switch]$Quiet
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$pkgName = 'com.yile.letime'
$NL = [char]10

function Note([string]$msg, [string]$color = 'Gray') {
    if (-not $Quiet) { Write-Host $msg -ForegroundColor $color }
}

# ---------- 1. 版本与 apk ----------
$pkgJson = Join-Path $repoRoot 'le-time-management\package.json'
if (-not (Test-Path -LiteralPath $pkgJson)) { throw "找不到 $pkgJson" }
$ver = (Get-Content -LiteralPath $pkgJson -Raw | ConvertFrom-Json).version

if (-not $Apk) {
    $cands = @(
        (Join-Path $repoRoot ".workbuddy-ai\tmp\release-v$ver\UTime-v$ver-universal.apk"),
        (Join-Path $repoRoot 'le-time-management\src-tauri\gen\android\app\build\outputs\apk\universal\release\app-universal-release.apk')
    )
    $Apk = $cands | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
}
if (-not $Apk -or -not (Test-Path -LiteralPath $Apk)) {
    Write-Host "（没找到 apk，跳过手机端同步 —— 先构建 APK：bash scripts/build-android-apk.sh all）" -ForegroundColor DarkGray
    return
}
$apkVerMatch = [regex]::Match((Split-Path -Leaf $Apk), 'v?(\d+\.\d+\.\d+)')
if ($apkVerMatch.Success -and $apkVerMatch.Groups[1].Value -ne $ver) {
    Note ("⚠ apk 文件名版本 {0} 与 package.json {1} 不一致，装上去仍会显示旧版号" -f $apkVerMatch.Groups[1].Value, $ver) 'Yellow'
}

# ---------- 2. adb ----------
if (-not $Adb) {
    $cands = @(
        'D:\Environment\android-sdk\platform-tools\adb.exe',
        'C:\Android\Sdk\platform-tools\adb.exe',
        (Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe')
    )
    $Adb = $cands | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    if (-not $Adb) {
        $cmd = Get-Command adb -ErrorAction SilentlyContinue
        if ($cmd) { $Adb = $cmd.Source }
    }
}
if (-not $Adb -or -not (Test-Path -LiteralPath $Adb)) {
    Write-Host "（未找到 adb，跳过手机端同步）" -ForegroundColor DarkGray
    return
}

# ---------- 3. 设备 ----------
$devOut = & $Adb devices 2>&1
$devices = @($devOut | Where-Object { $_ -match '^\S+\s+device\s*$' })
if ($devices.Count -eq 0) {
    Write-Host "（未连接 Android 设备，跳过手机端同步）" -ForegroundColor DarkGray
    return
}
$serial = ($devices[0] -split '\s+')[0]
if ($devices.Count -gt 1) {
    Note ("⚠ 连接了 {0} 台设备，只同步第一台：{1}" -f $devices.Count, $serial) 'Yellow'
}
$adbArgs = @('-s', $serial)
Note ("设备：$serial")

# ---------- 4. 手机上已装的版本 ----------
$dump = (& $Adb @adbArgs shell "dumpsys package $pkgName | grep -E 'versionName|versionCode'" 2>&1) -join $NL
$mVer = [regex]::Match($dump, 'versionName=([^\s\r\n]+)')
$mCode = [regex]::Match($dump, 'versionCode=(\d+)')
$phoneVer = if ($mVer.Success) { $mVer.Groups[1].Value } else { $null }
$phoneCode = if ($mCode.Success) { $mCode.Groups[1].Value } else { $null }

if (-not $phoneVer) {
    Note ("手机上未安装 $pkgName") 'Yellow'
} else {
    $codeText = if ($phoneCode) { "（versionCode $phoneCode）" } else { '' }
    Note ("手机上：v$phoneVer$codeText    目标：v$ver")
}

$phoneIsNewer = $false
if ($phoneVer) {
    try { $phoneIsNewer = ([version]$phoneVer -ge [version]$ver) } catch { $phoneIsNewer = $false }
}

# ---------- 5. 覆盖安装 ----------
$installed = $false
if ($phoneIsNewer) {
    Write-Host "✓ 手机端已是 v$phoneVer，不低于 v$ver，无需安装" -ForegroundColor Green
} elseif ($NoInstall) {
    Write-Host "⚠ 手机上仍是 v$phoneVer，落后于 v$ver（-NoInstall，未安装）" -ForegroundColor Yellow
} else {
    # adb 对含中文的路径偶尔失手，先拷到纯 ASCII 的临时目录再装
    $tmpApk = Join-Path $env:TEMP ("utime-install-" + $ver + ".apk")
    Copy-Item -LiteralPath $Apk -Destination $tmpApk -Force
    Note ("安装中：{0}" -f (Split-Path -Leaf $Apk))
    $out = (& $Adb @adbArgs install -r $tmpApk 2>&1) -join ' '
    Remove-Item -LiteralPath $tmpApk -Force -ErrorAction SilentlyContinue
    if ($out -match 'Success') {
        $installed = $true
        Write-Host ("✓ 手机端已更新：v{0} → v{1}" -f $(if ($phoneVer) { $phoneVer } else { '未安装' }), $ver) -ForegroundColor Green
    } else {
        Write-Host "✗ 安装失败：$out" -ForegroundColor Red
        Write-Host "  常见原因：手机没给 USB 调试授权、签名不符（必须是同一个 keystore）、空间不足" -ForegroundColor DarkGray
    }
}

# ---------- 6. 手机存储里的旧 apk ----------
$listing = (& $Adb @adbArgs shell "ls /sdcard/Download /sdcard 2>/dev/null" 2>&1) -join $NL
$oldApks = @()
foreach ($line in ($listing -split $NL)) {
    $name = $line.Trim()
    if ($name -notmatch '(?i)\.apk$') { continue }
    if ($name -notmatch '(?i)(u-?time|letime)') { continue }
    $mv = [regex]::Match($name, '(\d+\.\d+\.\d+)')
    if ($mv.Success -and $mv.Groups[1].Value -eq $ver) { continue }
    $oldApks += $name
}
foreach ($name in $oldApks) {
    if ($CleanOldApk) {
        foreach ($dir in @('/sdcard/Download/', '/sdcard/')) {
            & $Adb @adbArgs shell "rm -f '$dir$name'" 2>&1 | Out-Null
        }
        Note ("  已删除手机上的旧安装包：$name") 'DarkGray'
    } else {
        Note ("  · 手机上还留着旧安装包：$name（加 -CleanOldApk 可删）") 'DarkGray'
    }
}

if ($Quiet) {
    $state = if ($installed) { '已更新' } elseif ($phoneIsNewer) { '已是最新' } else { '仍落后' }
    Write-Host ("手机端 v{0} → v{1}（{2}）" -f $(if ($phoneVer) { $phoneVer } else { '未装' }), $ver, $state)
}
