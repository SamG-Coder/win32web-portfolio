# Copies the Win32Web host this portfolio runs on from a Win32Web runtime checkout into host/:
#   host/win32-host/   the Win32 API hosts (JavaScript), from win32web/win32-host/src
#   host/native/       the generated P/Invoke stubs and native glue, from the WinForms probe sample
#   host/wwwroot/      the page shell (screen, taskbar, display chooser), from the WinForms probe sample
# main.js and index.html are the portfolio's own and are not overwritten.
param([string]$Runtime = (Resolve-Path "$PSScriptRoot\..\..\..\..\..\..").Path)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path "$PSScriptRoot\.."
$probe = Join-Path $Runtime 'src\mono\sample\wasm\winforms-probe'
if (-not (Test-Path "$Runtime\win32web\win32-host\src")) { throw "Not a Win32Web runtime checkout: $Runtime" }

function Mirror($from, $to) {
    if (Test-Path $to) { Remove-Item -Recurse -Force $to }
    New-Item -ItemType Directory -Force $to | Out-Null
    Copy-Item -Recurse -Force "$from\*" $to
}
Mirror "$Runtime\win32web\win32-host\src" "$root\host\win32-host"
Mirror "$probe\native" "$root\host\native"
New-Item -ItemType Directory -Force "$root\host\wwwroot" | Out-Null
foreach ($file in 'host-shell.mjs', 'win32-adapter.mjs', 'win32-display.mjs', 'win32-host-extras.mjs') {
    Copy-Item -Force "$probe\wwwroot\$file" "$root\host\wwwroot\$file"
}
$commit = git -C $Runtime rev-parse HEAD
Set-Content -Encoding utf8 "$root\host\SOURCE.txt" "Win32Web host copied from SamG-Coder/runtime $commit (branch Win32Web/main lineage) by tools/sync-host.ps1."
Write-Host "Host synced from $Runtime @ $commit"
