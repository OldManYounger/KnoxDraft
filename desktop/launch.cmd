@echo off
rem SPDX-License-Identifier: MPL-2.0
setlocal
pushd "%~dp0.." || exit /b 1
set "app=build\desktop\KnoxDraft.exe"
rem Refresh the cached launcher after a source update, including a new Python entry path.
if exist "%app%" (
    "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command ^
        "$built = (Get-Item -LiteralPath $env:app).LastWriteTimeUtc; if (Get-ChildItem -LiteralPath desktop -Filter *.cs | Where-Object LastWriteTimeUtc -gt $built) { exit 1 }"
    if not errorlevel 1 goto launch
)
if not exist "build\desktop" mkdir "build\desktop"
set "compiler=%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%compiler%" (
    echo KnoxDraft requires 64-bit Windows with .NET Framework 4.8.
    goto failed
)
"%compiler%" /nologo /target:winexe /platform:x64 /optimize+ /out:"%app%" ^
    /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Web.Extensions.dll ^
    /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll ^
    desktop\Launcher.cs desktop\SetupWindow.cs desktop\PortablePython.cs
if errorlevel 1 goto failed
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
pause
popd
exit /b 1
