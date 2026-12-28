#!/usr/bin/env bash
# 一键构建 U-Time 指定版本：本机固定便携版 + GitHub Release 上传资产（暂存）。
#
# 产物落点：
#   releases/UTime-portable.exe                       本机唯一产物副本（固定名，不按版本建目录）
#   .workbuddy-ai/tmp/release-v<版本>/UTime-<版本>-*  上传 GitHub 用的按版本资产（上传后可整目录删除）
#
# 用途：本机 WorkBuddy 沙箱禁止「孙进程」spawn 与写文件（见项目记忆 2026-10-09），
#       cargo 必须 spawn build-script 子进程 ⇒ 沙箱内**永远编不出来**。
#       请在**真实终端**（资源管理器里打开 Git Bash / Windows Terminal）运行本脚本。
#
# 用法：
#   bash tools/build-and-archive.sh              # 构建当前 package.json 的版本
#   bash tools/build-and-archive.sh 0.174.1      # 构建指定版本（需工作树/HEAD 已是该版本）
#
# 前置：工作树的 le-time-management/package.json 版本 == 目标版本，
#       且 git status 对本项目源码干净（避免把并行会话的半成品编进产物）。
set -euo pipefail

# Git Bash 会把 PowerShell 7 的模块目录塞进 PSModulePath（含 ...\PowerShell\7\Modules），
# 从它调用的 Windows PowerShell 5.1 会去加载 PS7 的 Microsoft.PowerShell.Utility 并失败，
# 表现是 update-local-app.ps1 里 'Get-FileHash' 找不到命令。清掉让 5.1 自己算默认路径。
unset PSModulePath || true

cd "$(dirname "$0")/.."                      # → 工作区根
ROOT="$(pwd)"
LM="$ROOT/le-time-management"
REL="$ROOT/releases"

# 用 node 读版本：Git Bash 在中文 locale 下 grep -P 会直接报
# "supports only unibyte and UTF-8 locales"，-P 不能依赖。
VER="${1:-$(node -p "require('./le-time-management/package.json').version")}"
CURRENT_VER="$(node -p "require('./le-time-management/package.json').version")"
[ "$VER" = "$CURRENT_VER" ] || { echo "✗ 目标版本 $VER 与源码版本 $CURRENT_VER 不一致" >&2; exit 1; }
echo "==== 目标版本：v$VER ===="

# ---------- 0. 前置校验 ----------
cd "$LM"
node ../tools/sync-version.js --check || { echo "✗ 三端版本不一致，先修"; exit 1; }
node ../tools/sync-android-native.js --check
if [ -n "$(git status --porcelain --untracked-files=no -- src public src-tauri miniprogram)" ]; then
  echo "⚠️  本项目源码有未提交改动 —— 产物会掺入半成品。确认无误再继续。"
  read -r -p "继续？(y/N) " a; [ "$a" = "y" ] || exit 1
fi

# releases/ 里只放一个固定名的便携版；按版本命名的资产全部落到暂存目录。
# 固定文件不会被任何进程运行（运行的是 E:\E-Apps 下那份），所以覆盖它不会撞文件锁。
STAGE="$ROOT/.workbuddy-ai/tmp/release-v$VER"
PORTABLE="$REL/UTime-portable.exe"
mkdir -p "$REL" "$STAGE"

# ---------- 1. 清 dist（每次都清；safe-delete 会拦 rm，用 mv）----------
if [ -d dist ]; then
  mv dist "$ROOT/.workbuddy-ai/tmp/dist-before-v$VER-$(date +%s)" 2>/dev/null \
    || mv dist "$HOME/wb-dist-backup-$(date +%s)"
fi

# ---------- 2. Windows：编译一次 + 打包 ----------
echo "==== [1/3] Windows --no-bundle（拿干净 portable）===="
bash build-windows.sh --no-bundle
cp src-tauri/target/release/letime.exe "$PORTABLE"
cp "$PORTABLE" "$STAGE/UTime-$VER-x64-portable.exe"
echo "  ✓ portable 已写到 releases/UTime-portable.exe（在 bundling 打标记之前）"
PS1_WIN="$(cygpath -w "$ROOT/tools/update-local-app.ps1" 2>/dev/null || echo "$ROOT/tools/update-local-app.ps1")"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$PS1_WIN" -Version "$VER" -Restart

echo "==== [2/3] Windows 安装包（nsis）===="
sed 's|^npm run tauri -- build "\$@"|npm run tauri -- bundle "$@"|' build-windows.sh \
  > "$ROOT/.workbuddy-ai/tmp/bundle-windows.sh"
# WiX 的 minor 上限是 255；只构建 NSIS，避免 MSI 失败阻断同版 APK。
bash "$ROOT/.workbuddy-ai/tmp/bundle-windows.sh" --bundles nsis

# nsis/ 与 msi/ 是历版共用的输出目录，堆着几十个旧版本产物：
# 直接 glob 会多匹配，cp 把目标当目录，报 "cp: target '...' is not a directory" 并中断。
# 所以按版本精确挑，且要求恰好一个匹配 —— 不匹配宁可失败，也不能错发别人的产物。
pick_one() {
  local label="$1"; shift
  local matches=() m
  for m in "$@"; do [ -f "$m" ] && matches+=("$m"); done
  if [ "${#matches[@]}" != "1" ]; then
    echo "  ✗ $label：期望恰好 1 个产物，实际 ${#matches[@]} 个（${matches[*]:-无}）" >&2
    return 1
  fi
  printf '%s\n' "${matches[0]}"
}
NSIS_BIN="$(pick_one 'NSIS 安装包' src-tauri/target/release/bundle/nsis/*_"$VER"_x64-setup.exe)"
cp "$NSIS_BIN" "$STAGE/UTime-$VER-x64-setup.exe"

# ---------- 3. Android ----------
echo "==== [3/3] Android APK（arm64 + x86_64）===="
node ../tools/sync-android-native.js --check
if [ -d dist ]; then
  mv dist "$ROOT/.workbuddy-ai/tmp/dist-win-v$VER-$(date +%s)"
fi
bash scripts/build-android-apk.sh all
APK=src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk
node ../tools/check-release-apk.mjs "$VER" "$APK"
cp "$APK" "$STAGE/UTime-v$VER-universal.apk"

# ---------- 3.5 清掉 MOTW（网络来源标记）----------
# 产物只要经过一次浏览器/网盘/GitHub 下载就会被写上 Zone.Identifier，双击时 Windows 弹
# 「打开文件 - 安全警告：无法验证发布者。你确定要运行此软件吗？」。归集后立刻清掉，
# 本机双击不再弹；只删附加数据流，文件内容与 SHA256 不变（下面 4 的摘要照旧）。
echo "==== 清除 MOTW（Zone.Identifier）===="
STAGEW="$(cygpath -w "$STAGE" 2>/dev/null || echo "$STAGE")"
PORTW="$(cygpath -w "$PORTABLE" 2>/dev/null || echo "$PORTABLE")"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command \
  "Get-ChildItem -LiteralPath '$STAGEW' -Recurse -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue; \
   if (Test-Path -LiteralPath '$PORTW') { Unblock-File -LiteralPath '$PORTW' }" \
  && echo "  ✓ MOTW 已清除（$STAGEW + UTime-portable.exe）"
echo "  提示：全局关掉该弹窗（含浏览器/网盘下载的安装包）跑一次 tools/no-security-warning.ps1"

# ---------- 4. 校验 + 摘要 ----------
echo "==== 校验产物版本 ===="
# 用 node 而不是 python：本机只装了 `py`（`python` 不在 PATH），原写法在这里必挂。
# 两个 exe 的版本串按 UTF-16LE 存在；APK 在复制进暂存目录前已单独验签并解析 Manifest。
node -e '
const fs = require("fs");
const [ver, ...files] = process.argv.slice(1);
const needle = Buffer.from(ver, "utf16le");
let ok = true;
for (const p of files) {
  const buf = fs.readFileSync(p);
  let n = 0, at = -1;
  while ((at = buf.indexOf(needle, at + 1)) !== -1) n++;
  console.log("  " + p.split(/[\\/]/).pop() + ": " + ver + " u16=" + n);
  if (n === 0) ok = false;
}
process.exit(ok ? 0 : 1);
' "$VER" "$PORTABLE" "$STAGE/UTime-$VER-x64-setup.exe" \
  || { echo "✗ 产物版本不符，别发布"; exit 1; }

cd "$STAGE"
sha256sum "UTime-$VER-x64-portable.exe" "UTime-$VER-x64-setup.exe" "UTime-v$VER-universal.apk" > SHA256SUMS.txt

# ---------- 5. 本机运行版同步（AGENTS.md 铁律十一）----------
# 安装包构建可能打标记；再次确认运行版仍与保留的便携版一致。
echo "==== 更新本机运行版 ===="
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$PS1_WIN" -Version "$VER" -Restart

# ---------- 5.5 手机端同步（AGENTS.md 铁律十三 · APK 侧）----------
# 手机连着 adb 就把这版 apk 覆盖装上去（同包名同签名 ⇒ 数据保留）；没设备就静默跳过。
# 放在 APK 打完之后：update-local-app.ps1 那一步 apk 还不存在（铁律十二的顺序）。
echo "==== 同步手机端（APK）===="
APKPS_WIN="$(cygpath -w "$ROOT/tools/sync-android-app.ps1" 2>/dev/null || echo "$ROOT/tools/sync-android-app.ps1")"
APK_WIN="$(cygpath -w "$STAGE/UTime-v$VER-universal.apk" 2>/dev/null || echo "$STAGE/UTime-v$VER-universal.apk")"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$APKPS_WIN" -Apk "$APK_WIN" \
  || echo "  ⚠ 手机端同步失败（不影响产物与发布）"

echo ""
echo "==== 完成 ===="
echo "本机运行产物（固定路径，永远只这一个）："
ls -la "$PORTABLE"
echo ""
echo "上传用资产（按版本命名，在暂存目录）："
ls -la "$STAGE"
echo ""
echo "下一步（各版本独立 Release，最新版带 --latest，旧版加 --latest=false）："
echo "  gh release create v$VER --repo momoqiqi-qwq/U-Time --title \"U-Time v$VER\" \\"
echo "     --notes-file .workbuddy-ai/tmp/release-notes-$VER.md --latest \\"
echo "     $STAGE/UTime-$VER-x64-portable.exe $STAGE/UTime-$VER-x64-setup.exe \\"
echo "     $STAGE/UTime-v$VER-universal.apk $STAGE/SHA256SUMS.txt"
echo "  上传成功后暂存目录可以删：rm -rf $STAGE"
echo "  发布后核对（curl 走 github.com，本机没配代理时记得带上 HTTP(S)_PROXY）："
echo "  cd $LM && npm run check:update-release:full"
