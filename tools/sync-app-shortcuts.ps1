#Requires -Version 5.1
<#
.SYNOPSIS
    把散落在桌面 / 开始菜单 / 任务栏 / DeskBox 里的 U-Time 快捷方式，全部指回「固定运行路径」。

.DESCRIPTION
    铁律十三的落地脚本。机上一旦留下旧入口（老安装版 letime.exe、某个历史 releases\vX\ 里的
    portable、.workbuddy-ai 里测试装的副本），用户从那个图标点开的就是旧版本 —— 而构建脚本
    只更新固定运行路径，管不到这些 .lnk。

    做的事：
      1. 扫已知位置（桌面 / 公共桌面 / 用户与公共开始菜单 / 快速启动 / 任务栏固定项 / DeskBox）
      2. 凡是名字像 U-Time、或目标指向 letime.exe / UTime*.exe / *x64-portable.exe 的 .lnk 都算本应用
      3. 目标 != 固定运行路径 → 备份为 .lnk.bak 后改写（TargetPath / WorkingDirectory / IconLocation）
      4. 目标已经是固定运行路径 → 什么都不做（幂等）

    只改已有入口，不新建；「卸载 U-Time.lnk」（目标 uninstall.exe）一律跳过并单独提示。

.PARAMETER AppPath
    固定运行路径。默认 E:\E-Apps\Time Manger\U-Time\UTime.exe —— 与 update-local-app.ps1 的 -Target 一致。

.PARAMETER ExtraDir
    额外要扫的目录（递归）。可传多个。

.PARAMETER DeskBoxDir
    DeskBox 数据目录，默认 %USERPROFILE%\\DeskBox。

.PARAMETER DryRun
    只报告会改什么，不写文件。

.PARAMETER Quiet
    抑制逐条明细，只打一行结论（被 update-local-app.ps1 自动调用时用）。

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File tools/sync-app-shortcuts.ps1 -DryRun

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File tools/sync-app-shortcuts.ps1
#>
[CmdletBinding()]
param(
    [string]$AppPath = 'E:\E-Apps\Time Manger\U-Time\UTime.exe',
    [string[]]$ExtraDir = @(),
    [string]$DeskBoxDir = (Join-Path $env:USERPROFILE 'DeskBox'),
    [switch]$DryRun,
    [switch]$Quiet
)

$ErrorActionPreference = 'Stop'

function Note([string]$msg) { if (-not $Quiet) { Write-Host $msg } }

if (-not (Test-Path -LiteralPath $AppPath)) {
    throw "固定运行路径不存在：$AppPath（先跑 tools/update-local-app.ps1 把运行版放到位）"
}
$appDir = Split-Path -Parent $AppPath
$appVer = (Get-Item -LiteralPath $AppPath).VersionInfo.ProductVersion

# ---------- 1. 要扫的位置 ----------
$roots = New-Object System.Collections.Generic.List[string]
$candidates = @(
    [Environment]::GetFolderPath('Desktop'),
    [Environment]::GetFolderPath('CommonDesktopDirectory'),
    (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu'),
    (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu'),
    (Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch'),
    $DeskBoxDir
)
foreach ($d in ($candidates + $ExtraDir)) {
    if ($d -and (Test-Path -LiteralPath $d)) { [void]$roots.Add($d) }
}

# ---------- 2. 判定是不是本应用的入口 ----------
function Test-Ours([string]$target, [string]$name) {
    if ($name -match '(?i)^\s*(u-?time|letime)') { return $true }
    if (-not $target) { return $false }
    if ($target -match '(?i)\\letime\.exe$') { return $true }
    if ($target -match '(?i)\\u-?time[^\\]*\.exe$') { return $true }
    if ($target -match '(?i)UTime-[\d.]+-x64-portable\.exe$') { return $true }
    return $false
}

$shell = New-Object -ComObject WScript.Shell
$seen = New-Object 'System.Collections.Generic.HashSet[string]'
$fixedCount = 0
$changedCount = 0
$skipped = New-Object System.Collections.Generic.List[string]

foreach ($root in $roots) {
    $links = @(Get-ChildItem -LiteralPath $root -Recurse -Filter *.lnk -Force -ErrorAction SilentlyContinue)
    foreach ($f in $links) {
        if (-not $seen.Add($f.FullName)) { continue }

        $lnk = $null
        try { $lnk = $shell.CreateShortcut($f.FullName) } catch { continue }
        $target = $lnk.TargetPath
        if (-not (Test-Ours $target $f.BaseName)) { continue }

        # 老安装版的卸载器：不碰，只记一笔
        if ($target -match '(?i)uninstall\.exe$') {
            if (-not $Quiet) { $skipped.Add($f.FullName + '  →  ' + $target) }
            continue
        }

        $wantIcon = "$AppPath,0"
        $ok = ($target -eq $AppPath) -and ($lnk.WorkingDirectory -eq $appDir) -and ($lnk.IconLocation -eq $wantIcon)
        if ($ok) { $fixedCount++; continue }

        if ($DryRun) {
            Note ("  将修正  {0}" -f $f.Name)
            Note ("            旧: " + $target)
            Note ("            新: " + $AppPath)
            $changedCount++
            continue
        }

        try {
            $bak = "$($f.FullName).bak"
            Copy-Item -LiteralPath $f.FullName -Destination $bak -Force
            $lnk.TargetPath = $AppPath
            $lnk.WorkingDirectory = $appDir
            $lnk.IconLocation = $wantIcon
            $lnk.Save()
            $changedCount++
            $deadTag = if (-not $target -or -not (Test-Path -LiteralPath $target)) { ' [原目标已失效]' } else { '' }
            Note ("  已修正  {0}{1}  ({2} → v{3})" -f $f.Name, $deadTag, $target, $appVer)
        } catch {
            Note ("  ⚠ 失败  {0}：{1}" -f $f.FullName, $_.Exception.Message)
        }
    }
}

# ---------- 3. 结论 ----------
$total = $fixedCount + $changedCount
if ($total -eq 0) {
    Write-Host "（未发现 U-Time 快捷方式，无需同步）" -ForegroundColor DarkGray
    return
}
if ($DryRun) {
    Write-Host ("（DryRun）{0} 个已指向 v{1}，{2} 个待修正" -f $fixedCount, $appVer, $changedCount) -ForegroundColor Yellow
} else {
    if ($changedCount -gt 0) {
        Write-Host ("✓ 快捷方式已同步：{0} 个入口指向 v{1}（本次修正 {2} 个）" -f $total, $appVer, $changedCount) -ForegroundColor Green
    } else {
        Write-Host ("✓ 快捷方式全部指向 v{0}（{1} 个，无需改动）" -f $appVer, $total) -ForegroundColor Green
    }
}
foreach ($s in $skipped) {
    Write-Host ("  · 跳过老安装版卸载器：{0}" -f $s) -ForegroundColor DarkGray
}
