# AntiGem PC Connector - lanzador para Windows
# Comprueba que el telefono responde y abre el navegador.
# No necesita instalar nada: usa PowerShell, incluido en Windows 10/11.

$ErrorActionPreference = "Stop"

$dir      = Split-Path -Parent $MyInvocation.MyCommand.Path
$ipFile   = Join-Path $dir "telefono.txt"
$portFile = Join-Path $dir "puerto.txt"

$puerto = 4096
if (Test-Path $portFile) {
    $t = (Get-Content $portFile -Raw).Trim()
    if ($t -match "^\d+$") { $puerto = [int]$t }
}

$ip = ""
if (Test-Path $ipFile) {
    $ip = (Get-Content $ipFile -Raw).Trim()
}

if ([string]::IsNullOrWhiteSpace($ip)) {
    Write-Host ""
    Write-Host "  AntiGem PC Connector" -ForegroundColor Cyan
    Write-Host "  --------------------" -ForegroundColor Cyan
    Write-Host ""
    Write-Host "  Escribe la IP que muestra el telefono al iniciar el conector."
    Write-Host "  Ejemplo: 192.168.1.50"
    Write-Host ""
    $ip = (Read-Host "  IP del telefono").Trim()
    if ([string]::IsNullOrWhiteSpace($ip)) {
        Write-Host ""
        Write-Host "  No escribiste ninguna IP. Nada que hacer." -ForegroundColor Yellow
        Read-Host "  Pulsa Enter para cerrar"
        exit 1
    }
}

# Aceptar tambien un enlace completo, por si se pega desde el navegador.
$ip = $ip.Trim()
if ($ip -match "^https?://") {
    try {
        $u = [uri]$ip
        $ip = $u.Host
        if ($u.Port -gt 0) { $puerto = $u.Port }
    } catch {
        Write-Host "  La direccion no parece valida." -ForegroundColor Red
        Read-Host "  Pulsa Enter para cerrar"
        exit 1
    }
} else {
    $ip = $ip -replace "/.*$", ""
    if ($ip -match "^(.*):(\d+)$") {
        $ip = $Matches[1]
        $puerto = [int]$Matches[2]
    }
}

$ip = $ip.Trim()
if ($ip -notmatch "^[A-Za-z0-9\.\-]+$") {
    Write-Host "  La IP no parece valida: $ip" -ForegroundColor Red
    Read-Host "  Pulsa Enter para cerrar"
    exit 1
}

Set-Content -Path $ipFile -Value $ip -NoNewline
Set-Content -Path $portFile -Value $puerto -NoNewline

$base = "http://${ip}:${puerto}/"
Write-Host ""
Write-Host "  Comprobando el telefono en $base ..." -ForegroundColor Gray

$ok = $false
try {
    $r = Invoke-WebRequest -UseBasicParsing -Uri "${base}__health" -TimeoutSec 6
    if ($r.StatusCode -eq 200) {
        $datos = $r.Content | ConvertFrom-Json
        if ($datos.conector -eq $true) { $ok = $true }
        if ($ok -and $datos.opencode -ne $true) {
            Write-Host ""
            Write-Host "  El conector responde, pero OpenCode no esta activo." -ForegroundColor Yellow
            Write-Host "  Abre OpenCode dentro de AntiGem en el telefono y vuelve a intentarlo." -ForegroundColor Yellow
        }
    }
} catch {
    $detalle = $_.Exception.Message
}

if (-not $ok) {
    Write-Host ""
    Write-Host "  No se pudo conectar con el telefono." -ForegroundColor Red
    Write-Host ""
    Write-Host "  Revisa esto:" -ForegroundColor Yellow
    Write-Host "   1. El telefono y el PC deben estar en la misma Wi-Fi."
    Write-Host "   2. AntiGem debe seguir abierto en el telefono."
    Write-Host "   3. El conector debe estar iniciado (bash iniciar.sh)."
    Write-Host "   4. La IP debe ser la actual: en el telefono, bash estado.sh."
    Write-Host ""
    if ($detalle) { Write-Host "  Detalle: $detalle" -ForegroundColor DarkGray }
    if (Test-Path $ipFile) {
        Write-Host ""
        Write-Host "  Si la IP cambio, borra este archivo y vuelve a abrir el lanzador:" -ForegroundColor DarkGray
        Write-Host "  $ipFile" -ForegroundColor DarkGray
    }
    Read-Host "  Pulsa Enter para cerrar"
    exit 1
}

Write-Host "  Conexion correcta. Abriendo el navegador..." -ForegroundColor Green
Write-Host "  En el navegador se pregunta en que carpeta del telefono crear los archivos." -ForegroundColor Gray

# preguntar=1 obliga a elegir la carpeta de trabajo en cada conexion.
Start-Process "${base}?preguntar=1"
