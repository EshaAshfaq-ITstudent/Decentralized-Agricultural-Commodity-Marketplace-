[CmdletBinding()]
param(
    [switch]$CheckOnly,
    [switch]$OpenBrowser,
    [switch]$DeployMissing,
    [switch]$IsolatedDemo,
    [ValidatePattern("^[a-z][a-z0-9]{0,20}$")]
    [string]$DemoProfile = "dec04",
    [string]$PostgreSqlBin = 'C:\Program Files\PostgreSQL\18\bin'
)

$ErrorActionPreference = 'Stop'
$workspace = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$app = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$chain = Join-Path $workspace 'agrotrust-contracts'
$quality = Join-Path $workspace 'AgroTrust'
$pythonPackages = Join-Path $workspace 'agrotrust-python'
$runtime = Join-Path $app '.artifacts'
$node = (Get-Command node.exe).Source
$rpcUrl = 'http://127.0.0.1:8545'
$uiUrl = 'http://127.0.0.1:5174'
$apiUrl = 'http://127.0.0.1:3001'
$mlUrl = 'http://127.0.0.1:8000'
$demoName = if ($DemoProfile -eq 'dec04') { 'local-deployment-demo.json' } else { "local-deployment-demo-$DemoProfile.json" }
$deploymentName = if ($IsolatedDemo) { $demoName } else { 'local-deployment.json' }
$configFile = Join-Path $app ('frontend/public/' + $deploymentName)


function Rpc {
    param([string]$Method, [object[]]$Parameters = @())
    $body = @{ jsonrpc = '2.0'; id = 1; method = $Method; params = $Parameters } | ConvertTo-Json -Compress
    try {
        $reply = Invoke-RestMethod -TimeoutSec 3 -Uri $rpcUrl -Method Post -ContentType application/json -Body $body
        if ($reply.error) { return $null }
        return $reply.result
    } catch { return $null }
}

function Http-Ready {
    param([string]$Url, [string]$Marker)
    try {
        $response = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -Uri $Url
        return $response.StatusCode -eq 200 -and $response.Content.Contains($Marker)
    } catch { return $false }
}

function Port-InUse {
    param([int]$Port)
    $client = [Net.Sockets.TcpClient]::new()
    try { $client.Connect('127.0.0.1', $Port); return $true } catch { return $false } finally { $client.Dispose() }
}

function Ensure-Service {
    param([string]$Name, [int]$Port, [scriptblock]$Ready, [scriptblock]$Launch)
    if (& $Ready) { Write-Host "$Name already healthy on $Port"; return }
    if ($CheckOnly) { throw "$Name is not healthy on $Port" }
    if (Port-InUse $Port) { throw "Port $Port is occupied but $Name did not pass its health check. Inspect its existing process." }
    & $Launch
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        if (& $Ready) { Write-Host "$Name started on $Port"; return }
        Start-Sleep -Seconds 1
    }
    throw "$Name did not become healthy on $Port. Inspect logs under $runtime."
}

function Require-File {
    param([string]$Path)
    if (!(Test-Path -LiteralPath $Path -PathType Leaf)) { throw "Required local file missing: $Path. See docs/development/member-2-local-review.md." }
}

function Matches-RecordedBlock {
    param($Record)
    if (!$Record.blockHash) { return $false }
    $block = Rpc 'eth_getBlockByNumber' @(('0x{0:x}' -f [int]$Record.block), $false)
    return $block.hash -eq $Record.blockHash
}

$chainId = Rpc 'eth_chainId'
if (!$IsolatedDemo -and $chainId) {
    foreach ($manifest in Get-ChildItem -LiteralPath (Join-Path $app 'frontend/public') -Filter 'local-deployment-demo*.json' -File) {
        $demo = Get-Content -Raw -LiteralPath $manifest.FullName | ConvertFrom-Json
        if (Matches-RecordedBlock $demo.contracts.ForwardAuction) {
            throw 'An isolated demo is running on these ports. Use -IsolatedDemo with the active profile.'
        }
    }
}
if ($IsolatedDemo -and !$CheckOnly -and !(Test-Path -LiteralPath $configFile)) {
    foreach ($port in @(8545, 3001, 5174)) {
        if (Port-InUse $port) { throw "Cannot initialize the isolated demo while port $port is occupied." }
    }
}
if ($chainId -and $chainId -ne '0x7a69') { throw "Port 8545 is serving a different chain ID." }
if (!$chainId -and (Test-Path -LiteralPath $configFile)) {
    throw 'Hardhat is unavailable but a deployment is recorded. Recover the existing node or explicitly plan a fresh chain. Startup will not replace the recorded deployment.'
}
if (!(Test-Path -LiteralPath $configFile) -and !$DeployMissing) {
    throw 'No deployment is recorded. For a deliberately fresh local chain, rerun with -DeployMissing.'
}
if (!$CheckOnly) { New-Item -Force -ItemType Directory $runtime | Out-Null }

Ensure-Service 'Hardhat' 8545 { (Rpc 'eth_chainId') -eq '0x7a69' } {
    Require-File (Join-Path $chain 'node_modules/hardhat/dist/src/cli.js')
    Start-Process -FilePath $node -WorkingDirectory $chain -ArgumentList 'node_modules/hardhat/dist/src/cli.js node --hostname 127.0.0.1' -WindowStyle Hidden
}

if (!(Test-Path -LiteralPath $configFile)) {
    if ($CheckOnly) { throw 'Cannot verify contract addresses without a deployment.' }
    $previousDeployment = $env:AGROTRUST_DEPLOYMENT
    try {
        $env:AGROTRUST_DEPLOYMENT = $configFile
        & $node (Join-Path $app 'frontend/scripts/deploy-local.mjs') $chain
        if ($LASTEXITCODE) { throw 'The opt-in initial deployment failed.' }
    } finally { $env:AGROTRUST_DEPLOYMENT = $previousDeployment }
}
$deployment = Get-Content -Raw -LiteralPath $configFile | ConvertFrom-Json
if ($deployment.chainId -ne 31337) { throw 'Deployment configuration does not target chain 31337.' }
foreach ($name in @('ForwardAuction','ReverseAuction','QualityCertificate')) {
    $record = $deployment.contracts.$name
    if ($IsolatedDemo -and !(Matches-RecordedBlock $record)) {
        throw "The isolated $name deployment does not match this running chain."
    }
    $address = $record.address
    if (!$address -or (Rpc 'eth_getCode' @($address, 'latest')) -in @($null, '0x')) {
        throw "Recorded $name contract is absent. Startup will not overwrite recorded chain state."
    }
}

$pgIsReady = Join-Path $PostgreSqlBin 'pg_isready.exe'
Require-File $pgIsReady
Ensure-Service 'PostgreSQL' 55433 { & $pgIsReady -q -h 127.0.0.1 -p 55433 -d member2; $LASTEXITCODE -eq 0 } {
    Require-File (Join-Path $runtime 'postgres/PG_VERSION')
    & (Join-Path $PostgreSqlBin 'pg_ctl.exe') -D (Join-Path $runtime 'postgres') -l (Join-Path $runtime 'postgres.log') -o '-p 55433 -h 127.0.0.1' -w start
    if ($LASTEXITCODE) { throw 'PostgreSQL start failed.' }
}

Ensure-Service 'FastAPI' 8000 { Http-Ready "$mlUrl/health" '"status":"ready"' } {
    Require-File (Join-Path $quality '.artifacts/quality-model.npz')
    if (!(Test-Path -LiteralPath (Join-Path $pythonPackages 'fastapi'))) { throw 'Local FastAPI libraries missing. Install the documented requirements first.' }
    $previous = $env:PYTHONPATH
    $previousModel = $env:AGROTRUST_MODEL
    $previousCnn = $env:AGROTRUST_CNN_MODEL
    try {
        $env:PYTHONPATH = $pythonPackages
        $env:AGROTRUST_MODEL = Join-Path $quality ".artifacts/quality-model.npz"
        $checkpoint = Join-Path $workspace 'agrotrust-cnn/.artifacts/cnn/cnn.pt'
        if (!$env:AGROTRUST_CNN_MODEL -and (Test-Path -LiteralPath $checkpoint)) { $env:AGROTRUST_CNN_MODEL = $checkpoint }
        Start-Process -FilePath (Get-Command python.exe).Source -WorkingDirectory $app -ArgumentList '-m uvicorn api:app --app-dir ml/grain-quality --host 127.0.0.1 --port 8000' -WindowStyle Hidden -RedirectStandardOutput (Join-Path $runtime 'review-fastapi.log') -RedirectStandardError (Join-Path $runtime 'review-fastapi-error.log')
    } finally { $env:PYTHONPATH = $previous; $env:AGROTRUST_MODEL = $previousModel; $env:AGROTRUST_CNN_MODEL = $previousCnn }
}

Ensure-Service 'Backend' 3001 { Http-Ready "$apiUrl/health" '"status":"online"' } {
    $backend = Join-Path $app 'backend'
    Require-File (Join-Path $backend '.env')
    $previous = $env:AGROTRUST_UI_ORIGIN
    $previousDatabase = $env:DATABASE_URL
    $previousDeployment = $env:AGROTRUST_DEPLOYMENT
    try {
        $env:AGROTRUST_UI_ORIGIN = $uiUrl
        $env:AGROTRUST_DEPLOYMENT = $configFile
        if ($IsolatedDemo) {
            $prefix = 'DATABASE_URL='
            $line = Get-Content -LiteralPath (Join-Path $backend '.env') | Where-Object { $_.StartsWith($prefix) } | Select-Object -First 1
            if (!$line) { throw 'The existing local database URL is missing.' }
            $uri = [UriBuilder]::new($line.Substring($prefix.Length).Trim().Trim('"').Trim("'"))
            if ($uri.Host -ne '127.0.0.1' -or $uri.Port -ne 55433) { throw 'Isolated demo requires the local development PostgreSQL instance.' }
            $query = $uri.Query.TrimStart('?').Split('&') | Where-Object { $_ -and $_ -notmatch '(?i)^schema=' }
            $uri.Query = (@($query) + "schema=member2_demo_$DemoProfile") -join '&'
            $env:DATABASE_URL = $uri.Uri.AbsoluteUri
            Push-Location $backend
            try {
                & npm.cmd run db:deploy
                if ($LASTEXITCODE) { throw 'Isolated demo schema migration failed.' }
            } finally { Pop-Location }
        }
        Start-Process -FilePath $node -WorkingDirectory $backend -ArgumentList '--env-file-if-exists=.env server.mjs' -WindowStyle Hidden -RedirectStandardOutput (Join-Path $runtime 'review-backend.log') -RedirectStandardError (Join-Path $runtime 'review-backend-error.log')
    } finally { $env:AGROTRUST_UI_ORIGIN = $previous; $env:DATABASE_URL = $previousDatabase; $env:AGROTRUST_DEPLOYMENT = $previousDeployment }
}

Ensure-Service 'Frontend' 5174 { Http-Ready "$uiUrl/" 'AgroTrust' } {
    $frontend = Join-Path $app 'frontend'
    Require-File (Join-Path $frontend 'node_modules/vite/bin/vite.js')
    $previousDeployment = $env:VITE_AGROTRUST_DEPLOYMENT
    try {
        $env:VITE_AGROTRUST_DEPLOYMENT = '/' + $deploymentName
        Start-Process -FilePath $node -WorkingDirectory $frontend -ArgumentList 'node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5174 --strictPort' -WindowStyle Hidden -RedirectStandardOutput (Join-Path $runtime 'review-frontend.log') -RedirectStandardError (Join-Path $runtime 'review-frontend-error.log')
    } finally { $env:VITE_AGROTRUST_DEPLOYMENT = $previousDeployment }
}

if (!(Http-Ready "$uiUrl/quality-api/health" '"status":"ready"') -or !(Http-Ready "$uiUrl/member-api/health" '"status":"online"')) {
    throw 'The frontend is responding, but at least one API proxy is unhealthy.'
}
Write-Host "Trading: $uiUrl/auctions"
Write-Host "Wheat quality: $uiUrl/quality"
Write-Host "Inspections: $uiUrl/inspections"
Write-Host "Prediction Swagger: $mlUrl/docs"
Write-Host "Backend: $apiUrl/health | Hardhat: $rpcUrl (31337) | PostgreSQL: 127.0.0.1:55433"
if ($OpenBrowser) { Start-Process "$uiUrl/auctions" }
