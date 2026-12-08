# Install PortalStone from PowerShell:
#
#   irm https://raw.githubusercontent.com/TillmanBuildsTech/PortalStone/master/install.ps1 | iex
#
# Downloads the newest setup wizard from this project's GitHub releases, checks it against the
# checksum published beside it, and runs it. No administrator rights.

# A script block, so nothing here is left behind in the window it was pasted into. It throws rather
# than exits, because `exit` would close that window.
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue' # Windows PowerShell downloads far slower while drawing progress
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  $api = 'https://api.github.com/repos/TillmanBuildsTech/PortalStone/releases'
  $releases = Invoke-RestMethod $api -UseBasicParsing
  $setup = $null
  foreach ($release in $releases) { # newest first
    $setup = $release.assets | Where-Object { $_.name -like 'PortalStone-Setup-*.exe' } | Select-Object -First 1
    if ($setup) { break }
  }
  if (-not $setup) { throw 'No release has a setup file yet.' }
  $sidecar = $release.assets | Where-Object { $_.name -eq "$($setup.name).sha256" } | Select-Object -First 1
  if (-not $sidecar) { throw "$($setup.name) has no published checksum, so it will not be run." }

  $dir = Join-Path $env:TEMP ('portalstone-setup-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory $dir | Out-Null
  try {
    $file = Join-Path $dir 'PortalStone-Setup.exe'
    $sum = "$file.sha256"
    Write-Host "Downloading $($setup.name) ..."
    Invoke-WebRequest $setup.browser_download_url -OutFile $file -UseBasicParsing
    Invoke-WebRequest $sidecar.browser_download_url -OutFile $sum -UseBasicParsing
    $expected = (Get-Content $sum -Raw).Trim().Split()[0]
    # Not Get-FileHash: Windows PowerShell started from PowerShell 7 cannot find it.
    $stream = [IO.File]::OpenRead($file)
    try { $hash = [Security.Cryptography.SHA256]::Create().ComputeHash($stream) } finally { $stream.Dispose() }
    if ([BitConverter]::ToString($hash).Replace('-', '') -ne $expected) {
      throw 'The download does not match its published checksum, so it was not run.'
    }

    Write-Host 'Checksum matches. Starting setup ...'
    # Not Start-Process -Wait: that would also wait for PortalStone itself, which setup starts.
    $process = Start-Process $file -PassThru
    $null = $process.Handle # Windows PowerShell loses the exit code without this
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) { throw "Setup did not finish (exit code $($process.ExitCode))." }
    Write-Host 'PortalStone is installed. Open it from the Start menu.'
  }
  finally {
    Remove-Item $dir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
