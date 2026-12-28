#!/usr/bin/env bash
# 注入 MSVC 环境，避免 Git Bash 的 /usr/bin/link 遮蔽 MSVC link.exe。
# 用法：bash build-windows.sh [tauri build 参数...]
set -e

# 允许仅对本次构建指定便携工具链根目录；常规 VS 安装仍走默认位置。
if [ -n "${UTIME_MSVC_ROOT:-}" ]; then
  SYSROOT=$(cygpath -u "$UTIME_MSVC_ROOT")
  MSVC=$(ls -d "$SYSROOT"/VC/Tools/MSVC/*/ 2>/dev/null | sort -V | tail -1)
  SDK="$SYSROOT/Windows Kits/10"
else
  MSVC=$(ls -d "/c/Program Files/Microsoft Visual Studio/"*/Community/VC/Tools/MSVC/*/ 2>/dev/null | sort -V | tail -1)
  SDK="/c/Program Files (x86)/Windows Kits/10"
fi
MSVC="${MSVC%/}"
if [ ! -f "$MSVC/bin/Hostx64/x64/link.exe" ]; then
  echo "未找到 MSVC 工具链" >&2
  exit 1
fi

SDK_VER=$(ls "$SDK/Include" 2>/dev/null | sort -V | tail -1)
SDK_LIB="$SDK/Lib/$SDK_VER"
if [ ! -f "$SDK/Bin/$SDK_VER/x64/rc.exe" ] || [ ! -f "$SDK/Include/$SDK_VER/um/Windows.h" ]; then
  echo "Windows SDK 缺少 rc.exe 或 Windows.h：$SDK $SDK_VER" >&2
  exit 1
fi
win() { printf '%s' "$1" | sed -e 's|^/\([a-z]\)/|\1:\\|' -e 's|/|\\|g'; }

export PATH="$MSVC/bin/Hostx64/x64:$SDK/Bin/$SDK_VER/x64:$HOME/.cargo/bin:$PATH"
export INCLUDE="$(win "$MSVC")\\include;$(win "$SDK")\\Include\\$SDK_VER\\ucrt;$(win "$SDK")\\Include\\$SDK_VER\\shared;$(win "$SDK")\\Include\\$SDK_VER\\um;$(win "$SDK")\\Include\\$SDK_VER\\winrt;$(win "$SDK")\\Include\\$SDK_VER\\cppwinrt"
if [ -f "$SDK_LIB/x64/kernel32.lib" ] && [ -f "$SDK_LIB/x64/ucrt.lib" ]; then
  export LIB="$(win "$MSVC")\\lib\\x64;$(win "$SDK_LIB/x64")"
elif [ -f "$SDK_LIB/um/x64/kernel32.lib" ] && [ -f "$SDK_LIB/ucrt/x64/ucrt.lib" ]; then
  export LIB="$(win "$MSVC")\\lib\\x64;$(win "$SDK_LIB/ucrt/x64");$(win "$SDK_LIB/um/x64")"
else
  echo "Windows SDK 缺少 x64 链接库：$SDK_LIB" >&2
  exit 1
fi

echo "MSVC: $MSVC"
echo "SDK : $SDK_VER"
# 可选：使用 LLVM 的 MSVC 兼容工具，保留 Windows SDK 头文件和库。
# 只指定 x64 Windows 目标，避免 Android 交叉编译误用桌面编译参数。
if [ -n "${UTIME_LLVM_BIN:-}" ]; then
  LLVM=$(cygpath -au "$UTIME_LLVM_BIN")
  for tool in clang-cl llvm-lib llvm-rc; do
    [ -x "$LLVM/$tool.exe" ] || { echo "LLVM 缺少 $tool.exe" >&2; exit 1; }
  done
  export UTIME_LLVM_BIN="$(cygpath -am "$LLVM")"
  export CC_x86_64_pc_windows_msvc="$UTIME_LLVM_BIN/clang-cl.exe"
  export CXX_x86_64_pc_windows_msvc="$CC_x86_64_pc_windows_msvc"
  export AR_x86_64_pc_windows_msvc="$UTIME_LLVM_BIN/llvm-lib.exe"
  export RC_x86_64_pc_windows_msvc="$(cygpath -aw ../tools/llvm-rc-utf8.cmd)"
  export CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER=rust-lld
  export CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS="${CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS:--Ctarget-feature=+crt-static}"
  echo "LLVM: $UTIME_LLVM_BIN"
else
  which link.exe
fi

# 注意：npm 会把 --bundles 之类的选项当成自己的参数吞掉，
# 必须用 `npm run tauri -- build ...` 才能把参数透传给 tauri CLI。
npm run tauri -- build "$@"
