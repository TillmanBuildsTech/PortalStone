# Prove the installed app works. Two modes:
#   -Setup <PortalStone-Setup.exe>   install silently, check, uninstall (CI: a throwaway machine)
#   -Stage <dist\installer-stage>    check the launcher from a temp copy (safe on a developer's PC)
param([string]$Setup, [string]$Stage)

$ErrorActionPreference = 'Stop'
$root = Join-Path $env:TEMP ("portalstone-install-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
$wow = Join-Path $root 'wow'
New-Item -ItemType Directory -Force (Join-Path $wow '_retail_') | Out-Null

function Wait-Api([int]$Port) {
  for ($i = 0; $i -lt 60; $i++) {
    try { return Invoke-RestMethod "http://127.0.0.1:$Port/api/update" -TimeoutSec 2 } catch { Start-Sleep 1 }
  }
  throw "nothing answered on port $Port"
}
function Get-App([string]$Dir) {
  $entry = Join-Path $Dir 'portalstone.mjs'
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($entry) }
}

if ($Setup) {
  if (-not $env:CI) { throw '-Setup installs for real; it only runs in CI' }
  $dir = Join-Path $env:LOCALAPPDATA 'Programs\PortalStone'
  $p = Start-Process $Setup -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/WOW=`"$wow`"" -Wait -PassThru
  if ($p.ExitCode -ne 0) { throw "setup exited $($p.ExitCode)" }
  $port = 48120
  $run = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run').PortalStone
  if (-not $run) { throw 'no sign-in entry' }
  # Start menu and desktop shortcuts: open the dashboard, with the icon built into the launcher.
  $shortcuts = @(
    (Join-Path ([Environment]::GetFolderPath('Programs')) 'PortalStone.lnk'),
    (Join-Path ([Environment]::GetFolderPath('Desktop')) 'PortalStone.lnk')
  )
  $shell = New-Object -ComObject WScript.Shell
  foreach ($lnk in $shortcuts) {
    if (-not (Test-Path $lnk)) { throw "no shortcut at $lnk" }
    $s = $shell.CreateShortcut($lnk)
    $launcher = Join-Path $dir 'PortalStone.exe'
    if ($s.TargetPath -ne $launcher -or $s.Arguments -ne '--open') { throw "$lnk runs $($s.TargetPath) $($s.Arguments)" }
    if (-not $s.IconLocation.StartsWith($launcher)) { throw "$lnk shows the icon from $($s.IconLocation)" }
  }
  'shortcuts: Start menu and desktop'
}
else {
  $dir = Join-Path $root 'app'
  Copy-Item $Stage $dir -Recurse
  $listener = New-Object Net.Sockets.TcpListener ([Net.IPAddress]::Loopback, 0)
  $listener.Start(); $port = $listener.LocalEndpoint.Port; $listener.Stop()
  $data = Join-Path $root 'data'
  $json = @{ name = 'portalstone-test'; target = $dir; port = $port; db = "$data\portalstone.db"; data = $data; wow = $wow } | ConvertTo-Json
  Set-Content (Join-Path $dir 'install.json') $json -Encoding utf8   # with a BOM, as setup writes it
}

$exe = Join-Path $dir 'PortalStone.exe'
try {
  Start-Process $exe
  $state = Wait-Api $port
  if (-not $state.installed) { throw 'the app does not see itself as installed' }
  "up: v$($state.current)"

  # A second copy must defer to the first.
  $second = Start-Process $exe -PassThru
  if (-not $second.WaitForExit(10000)) { throw 'a second launcher stayed running' }
  if (@(Get-App $dir).Count -ne 1) { throw 'expected exactly one app process' }

  # The restart that a self-update, or a crash, relies on.
  $old = (Get-App $dir).ProcessId
  Stop-Process -Id $old -Force
  Start-Sleep 1
  Wait-Api $port | Out-Null
  if ((Get-App $dir).ProcessId -eq $old) { throw 'the app was not restarted' }
  'restarted after being killed'

  Start-Process $exe -ArgumentList '--stop' -Wait
  Start-Sleep 2
  if (Get-App $dir) { throw '--stop left the app running' }
  'stopped cleanly'

  if ($Setup) {
    Start-Process $exe
    Wait-Api $port | Out-Null
    Start-Process (Join-Path $dir 'unins000.exe') -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES' -Wait
    for ($i = 0; $i -lt 30 -and (Test-Path $exe); $i++) { Start-Sleep 1 }
    if (Test-Path $exe) { throw 'uninstall left the launcher' }
    foreach ($lnk in $shortcuts) { if (Test-Path $lnk) { throw "uninstall left $lnk" } }
    if (Get-App $dir) { throw 'uninstall left the app running' }
    if (-not (Test-Path "$env:LOCALAPPDATA\PortalStone\portalstone.db")) { throw 'uninstall removed the history' }
    'uninstalled; history kept'
  }
}
finally {
  if (Test-Path $exe) { Start-Process $exe -ArgumentList '--stop' -Wait }
  Start-Sleep 2
  Remove-Item $root -Recurse -Force -ErrorAction SilentlyContinue
}
