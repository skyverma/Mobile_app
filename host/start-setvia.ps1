# The other machine is the only host of https://ledgo.dezoratechnologies.com.
# If host/localhost-only exists, this PC never starts the Cloudflare tunnel.
# On the host PC, that file is absent and this script publishes the shop.

param(
    [switch]$Local
)

$root = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $root "backend"
$python = Join-Path $backend ".venv\Scripts\python.exe"
$logDir = $PSScriptRoot
$localOnlyFlag = Join-Path $PSScriptRoot "localhost-only"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

function Test-Listening([int]$Port) {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $client.Connect("127.0.0.1", $Port)
        return $true
    } catch {
        return $false
    } finally {
        $client.Dispose()
    }
}

function Start-LocalShop {
    if (-not (Test-Path $python)) {
        Write-Host "Python is missing at $python"
        Write-Host "From the backend folder, create the venv and install requirements, then run this again."
        exit 1
    }
    if (-not (Test-Listening 8000)) {
        Start-Process -FilePath $python `
            -ArgumentList "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000" `
            -WorkingDirectory $backend `
            -WindowStyle Minimized `
            -RedirectStandardOutput (Join-Path $logDir "setvia.log") `
            -RedirectStandardError (Join-Path $logDir "setvia.err.log")
    }
    Write-Host "Local shop: http://127.0.0.1:8000"
}

if (Test-Path $localOnlyFlag) {
    Write-Host ""
    Write-Host "This PC is not the host."
    Write-Host "https://ledgo.dezoratechnologies.com stays on the other machine, which is the only source of truth."
    Write-Host "The public tunnel will not be started from here."
    if (-not $Local) {
        Write-Host ""
        Write-Host "Nothing was started."
        Write-Host "For localhost work on this PC only, run:"
        Write-Host "  powershell -ExecutionPolicy Bypass -File .\host\start-setvia.ps1 -Local"
        exit 1
    }
    $answer = Read-Host "Type yes to open the shop at http://127.0.0.1:8000 on this PC only"
    if ($answer -ne "yes") {
        Write-Host "Stopped. Nothing was started."
        exit 1
    }
    Start-LocalShop
    exit 0
}

# Host PC only. Plugged in: stay awake, including when the lid is closed.
powercfg /change standby-timeout-ac 0 | Out-Null
powercfg /change hibernate-timeout-ac 0 | Out-Null
powercfg /change monitor-timeout-ac 20 | Out-Null
powercfg /SETACVALUEINDEX SCHEME_CURRENT SUB_BUTTONS LIDACTION 0 | Out-Null
powercfg /SETACTIVE SCHEME_CURRENT | Out-Null

Start-LocalShop

$cloudflared = @(
    (Join-Path ${env:ProgramFiles(x86)} "cloudflared\cloudflared.exe"),
    (Join-Path $env:ProgramFiles "cloudflared\cloudflared.exe")
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $cloudflared) {
    $cmd = Get-Command cloudflared -ErrorAction SilentlyContinue
    if ($cmd) { $cloudflared = $cmd.Source }
}
$config = Join-Path $env:USERPROFILE ".cloudflared\config.yml"
$tunnelRunning = Get-Process cloudflared -ErrorAction SilentlyContinue
if ((Test-Path $cloudflared) -and (Test-Path $config) -and -not $tunnelRunning) {
    Start-Process -FilePath $cloudflared `
        -ArgumentList "tunnel", "--config", $config, "run" `
        -WindowStyle Minimized `
        -RedirectStandardOutput (Join-Path $logDir "tunnel.log") `
        -RedirectStandardError (Join-Path $logDir "tunnel.err.log")
}
