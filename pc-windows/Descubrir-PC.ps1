# AntiGem PC Connector - descubrir dispositivos en la LAN.
#
# Escanea la red local (Wi-Fi) buscando teléfonos con el conector de AntiGem
# activo (puerto 4096). Sirve para saber la IP sin tener que escribirla a mano.
#
# No necesita instalar nada: usa PowerShell, incluido en Windows 10/11.
#
# Uso:
#   Descubrir-PC.bat
#   Descubrir-PC.ps1 -Puerto 4096 -Timeout 250

param(
    [int]$Puerto = 4096,
    [int]$Timeout = 250
)

$ErrorActionPreference = "Continue"
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $dir "Common.ps1")

$linea = "=============================================="

Write-Host ""
Write-Host $linea
Write-Host "  AntiGem - Descubrir dispositivos en la LAN"
Write-Host $linea
Write-Host ""
Write-Host "  Escaneando Wi-Fi en el puerto $Puerto (puede tardar unos segundos)…"
Write-Host ""

$encontrados = @()
$ips = Obtener-IpsLAN

foreach ($local in $ips) {
    $partes = $local.IP.Split('.')
    if ($partes.Length -ne 4) { continue }
    $base = "$($partes[0]).$($partes[1]).$($partes[2])"

    $rango = @()
    $rango += "$base.1"   # gateway
    for ($i = 2; $i -le 40; $i++) { $rango += "$base.$i" }
    for ($i = 200; $i -le 254; $i++) { $rango += "$base.$i" }

    foreach ($cand in $rango) {
        if ($cand -eq $local.IP) { continue }
        if ($encontrados.IP -contains $cand) { continue }

        if (Probar-PuertoRemoto $cand $Puerto $Timeout) {
            $salud = Probar-SaludRemota $cand $Puerto
            if ($salud -and $salud.conector -eq $true) {
                $encontrados += [pscustomobject]@{
                    IP = $cand
                    Puerto = $Puerto
                    Version = if ($datos.version) { $datos.version } else { "?" }
                    OpenCode = if ($salud.opencode -eq $true) { "si" } else { "no" }
                    Clave = if ($salud.clave) { $salud.clave } else { "-" }
                }
                Write-Host "  Encontrado: $cand:$Puerto  (version $($encontrados[-1].Version), OpenCode: $($encontrados[-1].OpenCode))" -ForegroundColor Green
            }
        }
    }
}

Write-Host ""
if ($encontrados.Count -gt 0) {
    Write-Host "  Dispositivos AntiGem encontrados: $($encontrados.Count)" -ForegroundColor Green
    foreach ($e in $encontrados) {
        Write-Host "    - $($e.IP):$($e.Puerto)"
    }
    Write-Host ""
    Write-Host "  Para conectar:" -ForegroundColor Gray
    Write-Host "    Conectar-PC.bat -Ip $($encontrados[0].IP)" -ForegroundColor Gray
} else {
    Write-Host "  No se encontro ningun telefono con el conector activo." -ForegroundColor Yellow
    Write-Host "  Asegurate de que AntiGem este abierto y el conector iniciado."
    Write-Host "  Si el telefono tiene IP fija, usala directo: Conectar-PC.bat -Ip IP-DEL-TELEFONO"
}
Write-Host $linea
Write-Host ""
