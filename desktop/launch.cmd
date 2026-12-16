@echo off
rem SPDX-License-Identifier: MPL-2.0
setlocal
set "errorlevel="
pushd "%~dp0.." || exit /b 1
set "app=build\desktop\KnoxDraft.exe"
rem Verify the cached EXE and the exact sources against a user-bound Windows seal.
rem Missing or stale seals always rebuild from the trusted checkout. Never use timestamps.
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command ^
    "$ErrorActionPreference='Stop'; $seal='build\desktop\launcher.seal';" ^
    "foreach ($file in @('build','build\desktop',$env:app,$seal)) { if ([IO.File]::Exists($file) -or [IO.Directory]::Exists($file)) { if ([IO.File]::GetAttributes($file) -band [IO.FileAttributes]::ReparsePoint) { exit 2 } } };" ^
    "if ([IO.Directory]::Exists('build\desktop')) { foreach ($path in [IO.Directory]::EnumerateFileSystemEntries('build\desktop')) { if ($path -match '\.(dll|local|manifest|config)$') { exit 2 } } };" ^
    "try { if (![IO.File]::Exists($seal) -or (Get-Item -LiteralPath $seal).Length -gt 4096) { exit 10 };" ^
    "Add-Type -AssemblyName System.Security; $sha=[Security.Cryptography.SHA256]::Create(); $value='launcher:';" ^
    "foreach ($file in @($env:app,'desktop\Launcher.cs','desktop\SetupWindow.cs','desktop\PortablePython.cs')) {" ^
    "if ((Get-Item -LiteralPath $file).Length -gt 1048576) { exit 10 }; $value += [BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes($file))) };" ^
    "$known = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($seal),$null,'CurrentUser');" ^
    "if ($value -ceq [Text.Encoding]::ASCII.GetString($known)) { exit 0 } } catch {}; exit 10"
if "%errorlevel%"=="0" goto launch
if not "%errorlevel%"=="10" goto failed
if not exist "build\desktop" mkdir "build\desktop"
set "compiler=%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%compiler%" (
    echo KnoxDraft requires 64-bit Windows with .NET Framework 4.8.
    goto failed
)
set "staged=build\desktop\launcher-%random%-%random%.exe"
if exist "%staged%" goto failed
"%compiler%" /nologo /target:winexe /platform:x64 /optimize+ /out:"%staged%" ^
    /reference:System.Security.dll /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Web.Extensions.dll ^
    /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll ^
    desktop\Launcher.cs desktop\SetupWindow.cs desktop\PortablePython.cs
if not "%errorlevel%"=="0" goto failed
move /Y "%staged%" "%app%" >nul || goto failed
"%app%" --seal-cache
if not "%errorlevel%"=="0" goto failed
:launch
if /i "%~1"=="--check" goto check
start "" "%app%" "%~1"
popd
exit /b 0

:check
"%app%" --check
set "result=%errorlevel%"
popd
exit /b %result%

:failed
echo Close any running KnoxDraft sessions, check the application folder is writable and review README.md.
if /i not "%~1"=="--check" pause
popd
exit /b 1
