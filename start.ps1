$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

$env:PORT = "8002"
$env:CAMERAS_SOURCE = "json"
$env:LOCAL_AUTH_ONLY = "true"
$env:TURNPIKE_DATA_DIR = Join-Path $PSScriptRoot "data"

npm start
