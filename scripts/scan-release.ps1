# Scan everything about to be published with Microsoft Defender. Fails if it finds something, and
# also if it cannot show that it is really scanning. For CI: it changes the machine's Defender setup.
param([Parameter(Mandatory)][string]$Path)

$ErrorActionPreference = 'Stop'
if (-not $env:CI) { throw 'scan-release.ps1 only runs in CI' }
$target = (Resolve-Path $Path).Path
$scanner = Join-Path $env:ProgramFiles 'Windows Defender\MpCmdRun.exe'

# -DisableRemediation also makes a custom scan ignore exclusions; hosted runners exclude whole drives.
function Invoke-Scan([string]$What) {
  & $scanner -Scan -ScanType 3 -File $What -DisableRemediation | Out-Host
  return $LASTEXITCODE
}

Start-Service WinDefend -ErrorAction SilentlyContinue
& $scanner -SignatureUpdate | Out-Host
if ($LASTEXITCODE -ne 0) {
  & $scanner -SignatureUpdate -MMPC | Out-Host
  if ($LASTEXITCODE -ne 0) { throw 'could not update the virus definitions' }
}

# The industry's harmless test "virus" must be reported, or a clean result below means nothing.
# Joined here so that this script is not itself reported.
$canary = Join-Path $env:RUNNER_TEMP 'defender-canary'
New-Item -ItemType Directory -Force $canary | Out-Null
$eicar = 'X5O!P%@AP[4\PZX54(P^)7CC)7}$' + 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'
[IO.File]::WriteAllText((Join-Path $canary 'eicar.com'), $eicar)
$code = Invoke-Scan $canary
Remove-Item $canary -Recurse -Force -ErrorAction SilentlyContinue
if ($code -ne 2) { throw "Defender did not report the test file (exit code $code), so it is not scanning" }

$code = Invoke-Scan $target
if ($code -ne 0) { throw "Defender scan of $target failed (exit code $code)" }

$definitions = (Get-MpComputerStatus).AntivirusSignatureVersion
"clean: $target (definitions $definitions)"
if ($env:GITHUB_OUTPUT) { "definitions=$definitions" | Out-File $env:GITHUB_OUTPUT -Append -Encoding ascii }
