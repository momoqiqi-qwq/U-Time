@echo off
rem Tauri generates UTF-8 RC files. llvm-rc needs /C even with #pragma code_page.
"%UTIME_LLVM_BIN%\llvm-rc.exe" /C 65001 %*
exit /b %errorlevel%
