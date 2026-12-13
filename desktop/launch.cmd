@echo off
rem SPDX-License-Identifier: MPL-2.0
setlocal
pushd "%~dp0.." || exit /b 1
set "app=build\desktop\KnoxDraft.exe"
if exist "%app%" goto launch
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
start "" "%app%" "%~1"
popd
exit /b 0

:failed
echo Setup could not start. Check the application folder is writable and review README.md.
pause
popd
exit /b 1
