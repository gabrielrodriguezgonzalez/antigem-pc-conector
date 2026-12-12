# AntiGem PC Connector - lanzador para Windows
#
# 1. Usa la IP guardada o descubre el telefono en la Wi-Fi.
# 2. Comprueba que el conector responde (/__health).
# 3. Abre el navegador en la interfaz de AntiGem.
#
# No instala nada: usa PowerShell, incluido en Windows 10/11.
#
# Uso:
#   Conectar-PC.bat
#   Conectar-PC.bat -Ip 192.168.1.50
#   Conectar-PC.bat -Ip 192.168.1.50 -Puerto 4097

param(
    [Alias("Ip")][string]$Direccion = "",
    [int]$Puerto = 0
)

$ErrorActionPreference = "Stop"

$dir      = Split-Path -Parent $MyInvocation.MyCommand.Path
$ipFile   = Join-Path $dir "telefono.txt"
$portFile = Join-Path $dir "puerto.txt"

# Puertos que probamos si no hay uno guardado (el nuevo primero).
$puertosCandidatos = @(4097, 4096, 4098, 5000)

function Escribir-Titulo {
    Write-Host ""
    Write-Host "  AntiGem PC Connector" -ForegroundColor Cyan
    Write-Host "  --------------------" -ForegroundColor Cyan
    Write-Host ""
}

function Leer-Guardado($archivo) {
    if (Test-Path $archivo) {
        $texto = (Get-Content $archivo -Raw).Trim()
        if (-not [string]::IsNullOrWhiteSpace($texto)) { return $texto }
    }
    return ""
}

function Guardar($archivo, $valor) {
    try { Set-Content -Path $archivo -Value $valor -NoNewline } catch { }
}

# Consulta /__health y devuelve el objeto, o $null si no es un conector.
function Probar-Conector($ip, $puerto) {
    try {
        $r = Invoke-RestMethod -Uri ("http://{0}:{1}/__health" -f $ip, $puerto) `
             -TimeoutSec 2 -ErrorAction Stop
        if ($r -and $r.conector -eq $true) {
            return @{ Ip = $ip; Puerto = $puerto; Salud = $r }
        }
    } catch { }
    return $null
}

# Intenta conectar en paralelo a 254 IPs del /24 y devuelve las que tienen
# el puerto abierto. Asi encontramos el telefono sin pedir la IP a mano.
function Escanear-Red($prefijo, $puerto, $milisegundos) {
    $tareas = @()
    foreach ($i in 1..254) {
        $ip = "{0}.{1}" -f $prefijo, $i
        try {
            $cliente = New-Object Net.Sockets.TcpClient
            $tarea = $cliente.ConnectAsync($ip, $puerto)
            $tareas += [pscustomobject]@{ Ip = $ip; Cliente = $cliente; Tarea = $tarea }
        } catch { }
    }

    Start-Sleep -Milliseconds $milisegundos

    $abiertas = @()
    foreach ($t in $tareas) {
        try {
            if ($t.Tarea.IsCompleted -and -not $t.Tarea.IsFaulted -and $t.Cliente.Connected) {
                $abiertas += $t.Ip
            }
        } catch { }
        try { $t.Cliente.Close() } catch { }
    }
    return $abiertas
}

function Prefijos-Locales {
    $prefijos = @()
    try {
        $ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop |
               Where-Object {
                   $_.IPAddress -notlike "127.*" -and
                   $_.IPAddress -notlike "169.254.*"
               } |
               Sort-Object @{ Expression = {
                   if ($_.InterfaceAlias -match "Wi-Fi|WiFi|Wireless|WLAN") { 0 }
                   elseif ($_.InterfaceAlias -match "Ethernet") { 1 }
                   else { 2 }
               } }
        foreach ($i in $ips) {
            $partes = $i.IPAddress.Split(".")
            $prefijo = "{0}.{1}.{2}" -f $partes[0], $partes[1], $partes[2]
            if ($prefijos -notcontains $prefijo) { $prefijos += $prefijo }
            if ($prefijos.Count -ge 3) { break }
        }
    } catch {
        # Windows antiguo: se deduce con ipconfig.
        $texto = (ipconfig 2>$null) -join "`n"
        foreach ($m in [regex]::Matches($texto, "IPv4[^:]*:\s*(\d+\.\d+\.\d+)\.\d+")) {
            $p = $m.Groups[1].Value
            if ($prefijos -notcontains $p) { $prefijos += $p }
            if ($prefijos.Count -ge 3) { break }
        }
    }
    return $prefijos
}

function Descubrir-Telefono {
    $prefijos = Prefijos-Locales
    if ($prefijos.Count -eq 0) { return $null }

    foreach ($puerto in $puertosCandidatos) {
        foreach ($prefijo in $prefijos) {
            Write-Host ("  Buscando el telefono en {0}.0/24 (puerto {1})..." -f $prefijo, $puerto) -ForegroundColor DarkGray
            $abiertas = Escanear-Red $prefijo $puerto 900
            foreach ($ip in $abiertas) {
                $conector = Probar-Conector $ip $puerto
                if ($conector) { return $conector }
            }
        }
    }
    return $null
}

function Abrir-Direccion($conector) {
    $url = "http://{0}:{1}/" -f $conector.Ip, $conector.Puerto
    if (-not $conector.Salud.opencode) {
        Write-Host ""
        Write-Host "  El conector responde, pero OpenCode no esta activo." -ForegroundColor Yellow
        Write-Host "  Abre OpenCode dentro de AntiGem en el telefono." -ForegroundColor Yellow
        Write-Host "  Puedes entrar igual: la pagina se conectara cuando lo abras." -ForegroundColor Gray
    }
    Write-Host ""
    Write-Host ("  Abriendo {0}" -f $url) -ForegroundColor Green
    Write-Host ""
    Write-Host "  Escribe la clave que muestra el telefono (bash estado.sh)." -ForegroundColor Gray
    Write-Host ""
    Start-Process $url
}

# ---------------------------------------------------------------------------

Escribir-Titulo

$conector = $null

# 1. IP indicada a mano.
if (-not [string]::IsNullOrWhiteSpace($Direccion)) {
    $valor = $Direccion.Trim()
    if ($valor -match "^https?://") {
        try {
            $u = [uri]$valor
            $valor = $u.Host
            if ($u.Port -gt 0) { $Puerto = $u.Port }
        } catch { }
    }
    $valor = $valor -replace "/.*$", ""
    $ipManual = $valor
    $puertos = if ($Puerto -gt 0) { @($Puerto) } else { $puertosCandidatos }
    foreach ($p in $puertos) {
        $conector = Probar-Conector $ipManual $p
        if ($conector) { break }
    }
    if (-not $conector) {
        Write-Host ("  No responde un conector en {0}." -f $ipManual) -ForegroundColor Red
    }
}

# 2. IP guardada de la ultima vez.
if (-not $conector) {
    $ipGuardada = Leer-Guardado $ipFile
    $puertoGuardado = Leer-Guardado $portFile
    if ($ipGuardada) {
        $puertos = @()
        if ($puertoGuardado -match "^\d+$") { $puertos += [int]$puertoGuardado }
        foreach ($p in $puertosCandidatos) { if ($puertos -notcontains $p) { $puertos += $p } }
        foreach ($p in $puertos) {
            Write-Host ("  Probando el telefono guardado {0}:{1}..." -f $ipGuardada, $p) -ForegroundColor DarkGray
            $conector = Probar-Conector $ipGuardada $p
            if ($conector) { break }
        }
        if (-not $conector) {
            Write-Host "  La IP guardada ya no responde. Se busca de nuevo." -ForegroundColor DarkGray
        }
    }
}

# 3. Busqueda automatica en la red local.
if (-not $conector) {
    $conector = Descubrir-Telefono
}

# 4. Ultimo recurso: pedir la IP.
if (-not $conector) {
    Write-Host ""
    Write-Host "  No se encontro el telefono automaticamente." -ForegroundColor Yellow
    Write-Host "  En el telefono ejecuta: bash estado.sh" -ForegroundColor Yellow
    Write-Host ""
    $manual = (Read-Host "  IP del telefono (Enter para salir)").Trim()
    if ([string]::IsNullOrWhiteSpace($manual)) {
        Write-Host ""
        Write-Host "  Nada que hacer." -ForegroundColor Gray
        exit 1
    }
    $manual = $manual -replace "^https?://", "" -replace "/.*$", ""
    foreach ($p in $puertosCandidatos) {
        $conector = Probar-Conector $manual $p
        if ($conector) { break }
    }
}

if (-not $conector) {
    Write-Host ""
    Write-Host "  No se pudo conectar con el telefono." -ForegroundColor Red
    Write-Host ""
    Write-Host "  Revisa esto:" -ForegroundColor Yellow
    Write-Host "   1. PC y telefono en la misma Wi-Fi (no red de invitados)."
    Write-Host "   2. AntiGem abierto y el conector iniciado (bash estado.sh)."
    Write-Host "   3. Sin VPN que bloquee la red local en el telefono."
    Write-Host "   4. Sin aislamiento de clientes en el router."
    Write-Host ""
    Read-Host "  Pulsa Enter para cerrar"
    exit 1
}

Guardar $ipFile $conector.Ip
Guardar $portFile $conector.Puerto
Abrir-Direccion $conector
