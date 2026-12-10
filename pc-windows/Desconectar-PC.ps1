# AntiGem PC Connector - cerrar la conexion local

$dir     = Split-Path -Parent $MyInvocation.MyCommand.Path
$pidFile = Join-Path $dir "tunel.pid"
. (Join-Path $dir "Common.ps1")

Write-Host ""

if (-not (Test-Path $pidFile)) {
    Write-Host "  No habia una conexion local abierta." -ForegroundColor Yellow
    Read-Host "  Pulsa Enter para cerrar"
    exit 0
}

# Cierra el PID guardado y cualquier tunel que haya quedado sin archivo.
Parar-TunelAnterior $pidFile
Write-Host "  Conexion local cerrada." -ForegroundColor Green

Read-Host "  Pulsa Enter para cerrar"
