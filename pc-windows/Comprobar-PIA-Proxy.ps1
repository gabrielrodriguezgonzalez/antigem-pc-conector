# AntiGem - Comprobar que el proxy sale por PIA
#
# Se ejecuta en el PC. Comprueba la IP del PC directamente y la IP con la que
# sale el proxy. Si son distintas, el proxy esta usando la VPN. Si son iguales,
# PIA no esta cubriendo al proxy (Split Tunnel o extension del navegador).
#
# Uso: doble clic en Comprobar-PIA-Proxy.bat
#      powershell -ExecutionPolicy Bypass -File Comprobar-PIA-Proxy.ps1 -Puerto 8888

param(
  [int]$Puerto = 8888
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

# 2. IP directa del PC (sin proxy).
$directa = ""
try {
  $r = Invoke-RestMethod -Uri "https://icanhazip.com" -TimeoutSec 12 -UseBasicParsing
  $directa = ([string]$r).Trim()
} catch { }

# 3. IP saliendo por el proxy (y por tanto por PIA, si esta bien).
$via = ""
try {
  $r = Invoke-RestMethod -Uri "https://icanhazip.com" -Proxy $proxy -TimeoutSec 20 -UseBasicParsing
  $via = ([string]$r).Trim()
} catch { }

Write-Host "  IP del PC sin proxy:    $(if ($directa) { $directa } else { 'no disponible' })"
Write-Host "  IP del PC por proxy:    $(if ($via) { $via } else { 'no disponible' })"
Write-Host "  IP que declara proxy:   $($info.salida)"
Write-Host ""

if ($via -and $directa -and $via -ne $directa) {
  Write-Host "  RESULTADO: OK. El proxy sale por PIA." -ForegroundColor Green
  Write-Host ""

  # Direccion del PC en la red local, para el comando del telefono.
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

Write-Host "  RESULTADO: el proxy NO esta saliendo por PIA." -ForegroundColor Red
Write-Host ""
Write-Host "  Comprueba, por este orden:"
Write-Host "  1. La app de PIA para Windows esta conectada (no solo la extension"
Write-Host "     del navegador)."
Write-Host "  2. PIA -> Settings -> Split Tunnel: desactivado."
Write-Host "     Si lo quieres mantener, anade Windows PowerShell a la lista:"
Write-Host "     C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe"
Write-Host "  3. PIA -> Settings -> Network -> Allow LAN traffic: activado."
Write-Host ""
Write-Host "  Despues cierra y vuelve a abrir Iniciar-Proxy-VPN.bat."
Write-Host $linea
exit 2
