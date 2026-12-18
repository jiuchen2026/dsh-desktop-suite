@echo off
rem publish.cmd - run publish.ps1 bypassing execution policy
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0publish.ps1" %*
