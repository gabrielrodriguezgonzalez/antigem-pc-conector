# AntiGem - Comprobar proxy, PIA y Split Tunnel
#
# Se ejecuta en el PC. Dice, en un vistazo:
#   - si el proxy responde y con que IP sale
#   - si PIA (la app de Windows) esta instalada, conectada y con Split Tunnel
#   - por que adaptador sale el PC
#
# Uso: doble clic en Comprobar-PIA-Proxy.bat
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

# 5. App de PIA (la de Windows). La extension de Chrome NO sirve para esto.
$piactl = ""
$candidatos = @()
if ($env:ProgramFiles) {
  $candidatos += (Join-Path $env:ProgramFiles "Private Internet Access\piactl.exe")
}
if (${env:ProgramFiles(x86)}) {
  $candidatos += (Join-Path ${env:ProgramFiles(x86)} "Private Internet Access\piactl.exe")
}
foreach ($c in $candidatos) {
  if (Test-Path $c) { $piactl = $c; break }
}
if (-not $piactl) {
  $cmd = Get-Command piactl.exe -ErrorAction SilentlyContinue
  if ($cmd) { $piactl = $cmd.Source }
}

$piaEstado = ""
$piaSplit = $null
if ($piactl) {
  try {
    $piaEstado = ([string](& $piactl get connectionstate 2>$null | Select-Object -First 1)).Trim()
  } catch { }
  try {
    $texto = (& $piactl --unstable dump daemon-settings 2>$null | Out-String)
    $obj = $texto | ConvertFrom-Json
    if ($null -ne $obj.splitTunnelEnabled) { $piaSplit = [bool]$obj.splitTunnelEnabled }
  } catch { }
}

# 6. Adaptadores con IPv4 (para ver si existe el de PIA).
$ads = @()
try {
  $ads = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop |
    Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" } |
    ForEach-Object {
      $desc = ""
      try { $desc = (Get-NetAdapter -InterfaceIndex $_.InterfaceIndex -ErrorAction Stop).InterfaceDescription } catch { }
      "{0}  {1}   {2}" -f $_.InterfaceAlias, $_.IPAddress, $desc
    })
} catch { }

Write-Host "  IP del PC sin proxy:    $(if ($directa) { $directa } else { 'no disponible' })"
Write-Host "  IP del PC por proxy:    $(if ($via) { $via } else { 'no disponible' })"
Write-Host "  IP que declara proxy:   $($info.salida)"
Write-Host "  Ruta principal:         $rutaNombre  $(if ($esPia) { '(PIA)' } else { '(NO es PIA)' })"
Write-Host ""
if ($piactl) {
  Write-Host "  App de PIA:             $piactl"
  Write-Host "  Estado de PIA:          $(if ($piaEstado) { $piaEstado } else { 'no se pudo leer' })"
  if ($null -eq $piaSplit) {
    Write-Host "  Split Tunnel:           no se pudo leer"
  } elseif ($piaSplit) {
    Write-Host "  Split Tunnel:           ACTIVADO (el proxy puede quedar fuera de la VPN)" -ForegroundColor Yellow
  } else {
    Write-Host "  Split Tunnel:           desactivado"
  }
} else {
  Write-Host "  App de PIA:             NO INSTALADA" -ForegroundColor Yellow
}
if ($ads.Count -gt 0) {
  Write-Host ""
  Write-Host "  Adaptadores con IPv4:"
  foreach ($a in $ads) { Write-Host "    $a" }
}
Write-Host ""

# 7. Veredicto.
#    - Con Split Tunnel desactivado: directa y via deben ser IGUALES.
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

if (-not $piactl) {
  Write-Host "  No encuentro la app de PIA en este PC." -ForegroundColor Yellow
  Write-Host "  La extension de Chrome solo protege al navegador: el proxy no puede"
  Write-Host "  usarla. Instala la app de PIA para Windows (tu misma cuenta) y"
  Write-Host "  conectala antes de abrir Iniciar-Proxy-VPN.bat."
} elseif ($piaSplit -eq $true) {
  Write-Host "  PIA tiene el Split Tunnel ACTIVADO. Eso deja a PowerShell fuera de la"
  Write-Host "  VPN, y el proxy se ejecuta en PowerShell."
  Write-Host ""
  Write-Host "  Opcion rapida: ejecuta Desactivar-SplitTunnel.bat (como administrador)."
  Write-Host "  Manual: PIA -> Settings -> Split Tunnel -> desactivar."
  Write-Host "  O bien anade Windows PowerShell a la lista de la VPN:"
  Write-Host "    C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe"
} else {
  Write-Host "  Comprueba, por este orden:"
  Write-Host "  1. La app de PIA para Windows esta conectada (no la extension)."
  Write-Host "  2. PIA -> Settings -> Network -> Allow LAN traffic: activado."
  Write-Host "  3. Si PIA acaba de cambiar, cierra y vuelve a abrir"
  Write-Host "     Iniciar-Proxy-VPN.bat (el proxy debe arrancar DESPUES)."
}

Write-Host ""
Write-Host "  Si mantienes Split Tunnel, anade PowerShell a la VPN y comprueba con"
Write-Host "  la IP de PIA que veas en el navegador:"
Write-Host "    Comprobar-PIA-Proxy.bat -IpiPia 212.227.226.242"
Write-Host $linea
exit 2
