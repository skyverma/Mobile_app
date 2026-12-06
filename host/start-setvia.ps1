# Starts the shop on this PC. Clients use https://ledgo.dezoratechnologies.com
# once the Cloudflare tunnel is logged in. The site stays on this machine.

$root = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $root "backend"
$python = Join-Path $backend ".venv\Scripts\python.exe"
$logDir = $PSScriptRoot
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

# Plugged in: stay awake, including when the lid is closed.
powercfg /change standby-timeout-ac 0 | Out-Null
powercfg /change hibernate-timeout-ac 0 | Out-Null
powercfg /change monitor-timeout-ac 20 | Out-Null
powercfg /SETACVALUEINDEX SCHEME_CURRENT SUB_BUTTONS LIDACTION 0 | Out-Null
powercfg /SETACTIVE SCHEME_CURRENT | Out-Null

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

if (-not (Test-Listening 8000)) {
    Start-Process -FilePath $python `
        -ArgumentList "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000" `
        -WorkingDirectory $backend `
        -WindowStyle Minimized `
        -RedirectStandardOutput (Join-Path $logDir "setvia.log") `
        -RedirectStandardError (Join-Path $logDir "setvia.err.log")
}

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
