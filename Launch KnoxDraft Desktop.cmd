@echo off
rem SPDX-License-Identifier: MPL-2.0
setlocal
call "%~dp0desktop\launch.cmd" --desktop
exit /b %errorlevel%
