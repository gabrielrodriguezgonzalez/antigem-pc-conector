# AntiGem PC Connector - estado del PC en una sola vista.
#
# Muestra: red del PC, telefono guardado, tunel local, salud del conector,
# proxy VPN y su IP de salida. No cambia nada.
#
# Uso: Estado-PC.bat

$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $dir "Common.ps1")

$ipFile   = Join-Path $dir "telefono.txt"
$portFile = Join-Path $dir "puerto.txt"
$pidFile  = Join-Path $dir "tunel.pid"
$proxyPid = Join-Path $dir "proxy-vpn.pid"
$linea    = "=============================================="

Write-Host ""
Write-Host $linea
Write-Host "  AntiGem PC Connector - ESTADO DEL PC"
Write-Host $linea
Write-Host ""

# Red local del PC (sin VPN).
$lan = ""
try {
    $lan = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop |
        Where-Object {
            $_.IPAddress -notlike "127.*" -and
            $_.IPAddress -notlike "169.254.*" -and
            $_.PrefixOrigin -ne "WellKnown"
        } |
        ForEach-Object {
            $desc = ""
            try { $desc = (Get-NetAdapter -InterfaceIndex $_.InterfaceIndex -ErrorAction Stop).InterfaceDescription } catch { }
            if ($desc -match "(?i)vpn|wireguard|wintun|openvpn|tap|tailscale|zerotier|pia|adguard") { return }
            ([string]$_.IPAddress).Trim()
        })[0]
} catch { }
Write-Host "  Red del PC:       $(if ($lan) { $lan } else { 'no detectada' })"

# Telefono guardado (la primera linea es la que funciono).
$telefono = ""
if (Test-Path $ipFile) {
    $telefono = ((Get-Content $ipFile -TotalCount 1 -ErrorAction SilentlyContinue) -as [string])
    if ($telefono) { $telefono = $telefono.Trim() }
}
Write-Host "  Telefono:         $(if ($telefono) { $telefono } else { 'sin guardar (abre Conectar-PC.bat)' })"

$puerto = 4096
if (Test-Path $portFile) {
    $t = (Get-Content $portFile -Raw).Trim()
    if ($t -match "^\d+$") { $puerto = [int]$t }
}
Write-Host "  Puerto del telefono: $puerto"

# Tunel local: se prueba el rango que usa Conectar-PC.bat.
$tunelPuerto = 0
for ($p = 4096; $p -le 4110; $p++) {
    if (Probar-PuertoLocal $p) { $tunelPuerto = $p; break }
}

$tunelPid = ""
if (Test-Path $pidFile) { $tunelPid = (Get-Content $pidFile -Raw).Trim() }
if ($tunelPuerto -ne 0) {
    Write-Host "  Tunel local:      ACTIVO en http://127.0.0.1:$tunelPuerto (PID $tunelPid)" -ForegroundColor Green
} else {
    Write-Host "  Tunel local:      NO activo (abre Conectar-PC.bat)" -ForegroundColor Yellow
}

# Salud del conector a traves del tunel.
$salud = $null
if ($tunelPuerto -ne 0) { $salud = Leer-SaludLocal $tunelPuerto }
if ($salud) {
    Write-Host "  Conector:         OK  (OpenCode: $(if ($salud.opencode -eq $true) { 'si' } else { 'no' }), version $($salud.version))" -ForegroundColor Green
} else {
    Write-Host "  Conector:         sin respuesta" -ForegroundColor Yellow
}

# Proxy VPN del PC.
$proxy = Leer-ProxyLocal 8888
$proxyPidValor = ""
if (Test-Path $proxyPid) { $proxyPidValor = (Get-Content $proxyPid -Raw).Trim() }
if ($proxy) {
    Write-Host "  Proxy VPN:        ACTIVO en el puerto 8888 (PID $proxyPidValor)" -ForegroundColor Green
    Write-Host "  IP de salida:     $($proxy.salida)  (debe ser la de la VPN)"
    if ($proxy.clave -eq $true) {
        Write-Host "  Clave del proxy:  si"
    } else {
        Write-Host "  Clave del proxy:  NO (red compartida: usa -Clave auto)" -ForegroundColor Yellow
    }
    Write-Host "  Conexiones:       $($proxy.conexiones)   Errores: $($proxy.errores)"
} else {
    Write-Host "  Proxy VPN:        NO activo (Conectar-PC.bat lo arranca solo)" -ForegroundColor Yellow
}

# IP directa del PC, para comparar con la del proxy.
$directa = ""
try { $directa = ([string](Invoke-RestMethod -Uri "https://icanhazip.com" -TimeoutSec 6 -UseBasicParsing)).Trim() } catch { }
Write-Host "  IP directa del PC: $(if ($directa) { $directa } else { 'no disponible' })"
Write-Host ""

if ($tunelPuerto -ne 0 -and $salud -and $proxy) {
    Write-Host "  RESULTADO: todo listo para trabajar." -ForegroundColor Green
} else {
    Write-Host "  RESULTADO: falta algo. Revisa las lineas en amarillo." -ForegroundColor Yellow
}
Write-Host $linea
Write-Host ""
