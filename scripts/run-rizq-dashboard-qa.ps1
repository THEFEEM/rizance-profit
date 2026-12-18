param([switch]$RealModel)

$ErrorActionPreference = 'Stop'
$pg = Join-Path $env:ProgramFiles 'PostgreSQL\17\bin'
$pgCtl = Join-Path $pg 'pg_ctl.exe'
$qaRoot = Join-Path (Split-Path $PSScriptRoot -Parent) '..\.rizance-db-test-943bf23c98d14ba69547ebbbe27554f4'
$qaRoot = (Resolve-Path -LiteralPath $qaRoot).Path
$dataDirectory = Join-Path $qaRoot 'db'
$port = 55444
$testDatabase = 'rizance_rizq_dashboard_test'
$previousKey = $env:OPENAI_API_KEY
$previousUrl = $env:DATABASE_URL
$previousRealModel = $env:RIZQ_REAL_MODEL_QA
$started = $false
$created = $false

Push-Location (Split-Path $PSScriptRoot -Parent)
try {
    if ($RealModel) {
        if (-not $env:OPENAI_API_KEY) {
            $secret = Read-Host 'Paste OpenAI test API key (hidden)' -AsSecureString
            $secretBuffer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
            try { $env:OPENAI_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($secretBuffer) }
            finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($secretBuffer); $secret.Dispose() }
        }
        if ([string]::IsNullOrWhiteSpace($env:OPENAI_API_KEY)) { throw 'OpenAI test API key is required.' }
        $env:RIZQ_REAL_MODEL_QA = '1'
    } else {
        $env:RIZQ_REAL_MODEL_QA = '0'
    }

    & $pgCtl -D $dataDirectory -l (Join-Path $qaRoot 'postgres.log') -o "-h 127.0.0.1 -p $port -c max_connections=30" -w -t 10 start
    if ($LASTEXITCODE -ne 0) { throw 'Could not start the isolated QA PostgreSQL cluster.' }
    $started = $true

    & (Join-Path $pg 'createdb.exe') -w -h 127.0.0.1 -p $port -U rizance_test -T rizance_credit_refund_test $testDatabase
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the temporary Rizq QA database.' }
    $created = $true
    $env:DATABASE_URL = "postgresql://rizance_test@127.0.0.1:${port}/$testDatabase"
    node --experimental-transform-types --test scripts/test-rizq-dashboard.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Rizq dashboard QA did not pass.' }
} finally {
    if ($created) { & (Join-Path $pg 'dropdb.exe') -w -h 127.0.0.1 -p $port -U rizance_test $testDatabase }
    if ($started) { & $pgCtl -D $dataDirectory -m fast -w -t 10 stop }
    $env:OPENAI_API_KEY = $previousKey
    $env:DATABASE_URL = $previousUrl
    $env:RIZQ_REAL_MODEL_QA = $previousRealModel
    Pop-Location
}
