# AntiGem - Comprobar que el proxy sale por PIA
#
# Compara la IP del PC con la IP con la que sale el proxy. Para que sea valido,
# lo normal (Split Tunnel desactivado) es que las dos sean IGUALES y que la ruta
# principal del PC pase por el adaptador de PIA.
#
# Uso: doble clic en Comprobar-PIA-Proxy.bat
#      Si mantienes Split Tunnel, pasa la IP de PIA que veas en el navegador:
#      Comprobar-PIA-Proxy.bat -IpiPia 212.227.226.242
#
#      powershell -ExecutionPolicy Bypass -File Comprobar-PIA-Proxy.ps1 -Puerto 8888

param(
  [int]$Puerto = 8888,
  [string]$IpiPia = ""
)

$ErrorActionPreference = "Continue"
$linea = "=============================================="
$proxy = "http://127.0.0.1:$Puerto"

Write-Host ""
Write-Host $linea
Write-Host "  AntiGem - Comprobar proxy y PIA"
Write-Host $linea
Write-Host ""

# 1. El proxy responde?
$info = $null
try {
  $info = Invoke-RestMethod -Uri "$proxy/__proxyinfo" -TimeoutSec 6 -UseBasicParsing
} catch { }

if ($info -eq $null) {
  Write-Host "  El proxy no responde en $proxy." -ForegroundColor Red
  Write-Host ""
  Write-Host "  Arrancalo con Iniciar-Proxy-VPN.bat y vuelve a ejecutar esta prueba."
  Write-Host $linea
  exit 1
}

# 2. IP directa del PC (sin pasar por el proxy).
$directa = ""
try {
  $r = Invoke-RestMethod -Uri "https://icanhazip.com" -TimeoutSec 12 -UseBasicParsing
  $directa = ([string]$r).Trim()
} catch { }

# 3. IP saliendo por el proxy.
$via = ""
try {
  $r = Invoke-RestMethod -Uri "https://icanhazip.com" -Proxy $proxy -TimeoutSec 20 -UseBasicParsing
  $via = ([string]$r).Trim()
} catch { }

# 4. Ruta principal del PC: sirve para saber si PIA esta cubriendo todo.
$esPia = $false
$rutaNombre = "no detectada"
try {
  $ruta = Get-NetRoute -DestinationPrefix "0.0.0.0/0" -ErrorAction Stop |
    Sort-Object RouteMetric, InterfaceMetric | Select-Object -First 1
  $ad = Get-NetAdapter -InterfaceIndex $ruta.InterfaceIndex -ErrorAction Stop
  $rutaNombre = "$($ad.Name) - $($ad.InterfaceDescription)"
  if ($rutaNombre -match "(?i)pia|private internet|wireguard|tap") { $esPia = $true }
} catch { }

Write-Host "  IP del PC sin proxy:    $(if ($directa) { $directa } else { 'no disponible' })"
Write-Host "  IP del PC por proxy:    $(if ($via) { $via } else { 'no disponible' })"
Write-Host "  IP que declara proxy:   $($info.salida)"
Write-Host "  Ruta principal:         $rutaNombre  $(if ($esPia) { '(PIA)' } else { '(NO es PIA)' })"
Write-Host ""

# 5. Veredicto.
#    - Con Split Tunnel desactivado: directa y via deben ser IGUALES y la ruta PIA.
#    - Con Split Tunnel: hay que decir cual es la IP de PIA (-IpiPia).
$ok = $false
$motivo = ""

if ($IpiPia) {
  if ($via -and $via -eq $IpiPia.Trim()) {
    $ok = $true
    $motivo = "el proxy sale por la IP de PIA indicada"
  } else {
    $motivo = "el proxy sale por '$via' y la IP de PIA indicada es '$IpiPia'"
  }
} elseif ($esPia) {
  if ($via -and $directa -and $via -eq $directa) {
    $ok = $true
    $motivo = "el PC y el proxy salen por la misma IP de PIA"
  } else {
    $motivo = "el PC sale por '$directa' (PIA) pero el proxy sale por '$via'"
  }
} else {
  $motivo = "la ruta principal del PC no pasa por PIA; no puedo confirmar que el proxy use la VPN"
}

if ($ok) {
  Write-Host "  RESULTADO: OK. El proxy sale por PIA." -ForegroundColor Green
  Write-Host "  $motivo"
  Write-Host ""

  $ips = @()
  try {
    $ips = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop |
      Where-Object {
        $_.IPAddress -notlike "127.*" -and
        $_.IPAddress -notlike "169.254.*" -and
        $_.PrefixOrigin -ne "WellKnown"
      } |
      Select-Object -ExpandProperty IPAddress)
  } catch { }

  $lan = @($ips | Where-Object { $_ -like "192.168.*" })
  if ($lan.Count -eq 0) { $lan = @($ips | Where-Object { $_ -like "10.*" }) }
  if ($lan.Count -eq 0) { $lan = $ips }

  Write-Host "  En el telefono:"
  if ($lan.Count -gt 0) {
    Write-Host ("    bash usar-proxy.sh {0} {1}" -f $lan[0], $Puerto) -ForegroundColor Yellow
  } else {
    Write-Host ("    bash usar-proxy.sh IP-DEL-PC {0}" -f $Puerto) -ForegroundColor Yellow
  }
  Write-Host ""
  Write-Host "  Recuerda: reinicia AntiGem una vez para que el agente use el proxy."
  Write-Host $linea
  exit 0
}

Write-Host "  RESULTADO: el proxy NO esta confirmado por PIA." -ForegroundColor Red
Write-Host "  $motivo"
Write-Host ""
Write-Host "  Lo mas seguro es dejar PIA en tunel completo:"
Write-Host "  PIA -> Settings -> Split Tunnel: desactivado."
Write-Host ""
Write-Host "  Si acabas de cambiar Split Tunnel, CIERRA y vuelve a abrir"
Write-Host "  Iniciar-Proxy-VPN.bat (el proxy debe arrancar despues del cambio)."
Write-Host ""
Write-Host "  Si quieres mantener Split Tunnel, anade Windows PowerShell a la lista"
Write-Host "  y comprueba con la IP de PIA que veas en el navegador:"
Write-Host "    Comprobar-PIA-Proxy.bat -IpiPia 212.227.226.242"
Write-Host $linea
exit 2
