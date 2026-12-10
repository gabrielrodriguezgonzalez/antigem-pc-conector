# AntiGem PC Connector - pruebas básicas (smoke tests).
#
# Valida que las funciones de Common.ps1 se comporten como esperado.
# Ejecutar en el PC con Windows:
#   smoke-tests.bat
#
# No necesita telefono ni proxy: solo comprueba parseo de direcciones,
# puertos locales y deteccion de PID valido/invalido.

$ErrorActionPreference = "Stop"
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $dir "Common.ps1")

$linea = "=============================================="
$pasados = 0
$fallidos = 0

function Espero([string]$nombre, $condicion, [string]$detalle = "") {
    if ($condicion) {
        Write-Host "  OK   $nombre" -ForegroundColor Green
        $script:pasados++
    } else {
        Write-Host "  FALLO $nombre" -ForegroundColor Red
        if ($detalle) { Write-Host "        $detalle" -ForegroundColor DarkGray }
        $script:fallidos++
    }
}

Write-Host ""
Write-Host $linea
Write-Host "  AntiGem PC Connector - SMOKE TESTS"
Write-Host $linea
Write-Host ""

# --- Parseo de direcciones (Convertir-Direccion) ---
Write-Host "  [1/5] Parseo de direcciones:" -ForegroundColor Cyan

$r = Convertir-Direccion "192.168.1.50" 4096
Espero "IP simple" ($r -and $r.Host -eq "192.168.1.50" -and $r.Puerto -eq 4096) "$r"

$r = Convertir-Direccion "192.168.1.50:8080" 4096
Espero "IP con puerto" ($r -and $r.Host -eq "192.168.1.50" -and $r.Puerto -eq 8080) "$r"

$r = Convertir-Direccion "http://192.168.1.50/" 4096
Espero "URL http sin puerto" ($r -and $r.Host -eq "192.168.1.50" -and $r.Puerto -eq 4096) "$r"

$r = Convertir-Direccion "http://192.168.1.50:4100/" 4096
Espero "URL http con puerto" ($r -and $r.Host -eq "192.168.1.50" -and $r.Puerto -eq 4100) "$r"

$r = Convertir-Direccion "" 4096
Espero "Vacio devuelve null" ($r -eq $null) "$r"

$r = Convertir-Direccion "   " 4096
Espero "Solo espacios devuelve null" ($r -eq $null) "$r"

$r = Convertir-Direccion "invalido!!" 4096
Espero "Invalido devuelve null" ($r -eq $null) "$r"

# --- Puerto local ---
Write-Host ""
Write-Host "  [2/5] Puerto local:" -ForegroundColor Cyan

# Puerto 1 (privilegiado, probablemente no disponible) -> falso o excepcion controlada
$p1 = Probar-PuertoLocal 1
Espero "Puerto 1 no falla el script" ($p1 -is [bool]) "resultado: $p1"

# Puerto 4096 probablemente libre en un PC limpio
$p4096 = Probar-PuertoLocal 4096
Write-Host "    Puerto 4096 local: $p4096 (true = ocupado, false = libre)" -ForegroundColor Gray

# --- Salud local (solo si hay algo escuchando) ---
Write-Host ""
Write-Host "  [3/5] Salud local (__health):" -ForegroundColor Cyan

$s = Leer-SaludLocal 4096
if ($s) {
    Espero "Responde __health en :4096" ($s.conector -eq $true) "conector: $($s.conector)"
} else {
    Write-Host "    No hay conector en :4096 (normal si no hay telefono). Se omite." -ForegroundColor Gray
}

# --- Proxy local ---
Write-Host ""
Write-Host "  [4/5] Proxy local (__proxyinfo):" -ForegroundColor Cyan

$p = Leer-ProxyLocal 8888
if ($p) {
    Espero "Responde __proxyinfo en :8888" ($p.ok -eq $true) "salida: $($p.salida)"
} else {
    Write-Host "    No hay proxy en :8888 (normal si no se inicio). Se omite." -ForegroundColor Gray
}

# --- Auto-descubrimiento (sin telefono real, solo verifica que no explota) ---
Write-Host ""
Write-Host "  [5/5] Auto-descubrimiento LAN:" -ForegroundColor Cyan

try {
    $d = Buscar-TelefonoEnLAN 4096 100
    Espero "Buscar-TelefonoEnLAN no lanza excepcion" ($true) "resultado: $($d.IP)"
} catch {
    Espero "Buscar-TelefonoEnLAN no lanza excepcion" $false "$_"
}

Write-Host ""
Write-Host $linea
Write-Host "  Resultado: $pasados pasados, $fallidos fallidos" -ForegroundColor Cyan
if ($fallidos -eq 0) {
    Write-Host "  Todos los tests pasaron." -ForegroundColor Green
} else {
    Write-Host "  Hay fallos que revisar." -ForegroundColor Red
}
Write-Host $linea
Write-Host ""
exit $fallidos
