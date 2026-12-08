# AntiGem PC Connector - lanzador para Windows
#
# 1. Comprueba que el telefono responde.
# 2. Abre un puerto local seguro (127.0.0.1) que reenvia al telefono.
# 3. Abre Chrome/Edge en esa direccion para poder elegir una carpeta del PC.
#
# No necesita instalar nada: usa PowerShell, incluido en Windows 10/11.

$ErrorActionPreference = "Stop"

$dir      = Split-Path -Parent $MyInvocation.MyCommand.Path
$ipFile   = Join-Path $dir "telefono.txt"
$portFile = Join-Path $dir "puerto.txt"
$pidFile  = Join-Path $dir "tunel.pid"
$tunel    = Join-Path $dir "Tunel-PC.ps1"

function Escribir-Titulo {
    Write-Host ""
    Write-Host "  AntiGem PC Connector" -ForegroundColor Cyan
    Write-Host "  --------------------" -ForegroundColor Cyan
    Write-Host ""
}

function Parar-TunelAnterior {
    if (Test-Path $pidFile) {
        $viejo = (Get-Content $pidFile -Raw).Trim()
        if ($viejo -match "^\d+$") {
            try {
                $proceso = Get-Process -Id ([int]$viejo) -ErrorAction SilentlyContinue
                if ($proceso) { Stop-Process -Id ([int]$viejo) -Force -ErrorAction SilentlyContinue }
            } catch { }
        }
        Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
    }
    # Tambien cierra tuneles viejos que perdieron su archivo de PID.
    try {
        $viejos = Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction Stop |
            Where-Object { $_.CommandLine -and $_.CommandLine -like "*Tunel-PC.ps1*" }
        foreach ($v in $viejos) {
            if ($v.ProcessId -ne $PID) {
                Stop-Process -Id $v.ProcessId -Force -ErrorAction SilentlyContinue
            }
        }
    } catch { }
}

function Probar-Puerto([int]$p) {
    try {
        $c = New-Object System.Net.Sockets.TcpClient
        $iar = $c.BeginConnect("127.0.0.1", $p, $null, $null)
        if (-not $iar.AsyncWaitHandle.WaitOne(700)) { $c.Close(); return $false }
        $c.EndConnect($iar)
        $c.Close()
        return $true
    } catch {
        return $false
    }
}

function Leer-Salud([int]$p) {
    try {
        $r = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$p/__health" -TimeoutSec 2
        if ($r.StatusCode -eq 200) { return ($r.Content | ConvertFrom-Json) }
    } catch { }
    return $null
}

Escribir-Titulo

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
Write-Host "  Comprobando el telefono en $base ..." -ForegroundColor Gray

$ok = $false
$version = 0
$detalle = ""
try {
    $r = Invoke-WebRequest -UseBasicParsing -Uri "${base}__health" -TimeoutSec 6
    if ($r.StatusCode -eq 200) {
        $datos = $r.Content | ConvertFrom-Json
        if ($datos.conector -eq $true) {
            $ok = $true
            if ($datos.version) { $version = [int]$datos.version }
        }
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

if ($version -lt 3) {
    Write-Host ""
    Write-Host "  Aviso: el conector del telefono es antiguo (version $version)." -ForegroundColor Yellow
    Write-Host "  Copia de nuevo la carpeta 'PC conector' al telefono para tener la interfaz nueva." -ForegroundColor Yellow
}

if (-not (Test-Path $tunel)) {
    Write-Host ""
    Write-Host "  Falta el archivo Tunel-PC.ps1 junto a este lanzador." -ForegroundColor Red
    Read-Host "  Pulsa Enter para cerrar"
    exit 1
}

# Cerrar un tunel anterior evita quedarse con la IP antigua o el puerto ocupado.
Parar-TunelAnterior

Write-Host "  Abriendo la conexion local segura..." -ForegroundColor Gray

$local = 0
$relay = $null

foreach ($p in 4096..4110) {
    # Si otro programa ocupa el puerto, se prueba el siguiente.
    if (Probar-Puerto $p) { continue }

    $argumentos = @(
        "-NoProfile",
        "-ExecutionPolicy", "Bypass",
        "-WindowStyle", "Hidden",
        "-File", "`"$tunel`"",
        "-LocalPort", "$p",
        "-RemoteHost", "`"$ip`"",
        "-RemotePort", "$puerto"
    )

    try {
        $relay = Start-Process -FilePath "powershell.exe" -ArgumentList $argumentos -WindowStyle Hidden -PassThru
    } catch {
        $relay = $null
        continue
    }

    for ($i = 0; $i -lt 40; $i++) {
        Start-Sleep -Milliseconds 250
        $salud = Leer-Salud $p
        if ($salud -and $salud.conector -eq $true) {
            $local = $p
            break
        }
        if ($relay.HasExited) { break }
    }

    if ($local -ne 0) { break }

    if ($relay -and -not $relay.HasExited) {
        Stop-Process -Id $relay.Id -Force -ErrorAction SilentlyContinue
    }
    $relay = $null
}

if ($local -eq 0) {
    Write-Host ""
    Write-Host "  No se pudo abrir un puerto local para la conexion segura." -ForegroundColor Red
    Write-Host "  Cierra otros programas que usen los puertos 4096 a 4110 y reintenta." -ForegroundColor Yellow
    Read-Host "  Pulsa Enter para cerrar"
    exit 1
}

if ($relay -and -not $relay.HasExited) {
    Set-Content -Path $pidFile -Value $relay.Id -NoNewline
}

$enlace = "http://127.0.0.1:${local}/?preguntar=1"

Write-Host ""
Write-Host "  Conexion correcta." -ForegroundColor Green
Write-Host "  Direccion local: http://127.0.0.1:$local" -ForegroundColor Gray
Write-Host ""
Write-Host "  Se abre el navegador y se pregunta en que carpeta del telefono trabajar." -ForegroundColor Gray
Write-Host "  En la pestana 'PC' puedes vincular una carpeta real de Windows." -ForegroundColor Gray
Write-Host "  La conexion local sigue abierta aunque cierres esta ventana." -ForegroundColor DarkGray
Write-Host "  Para cerrarla: Desconectar-PC.bat" -ForegroundColor DarkGray
Write-Host ""

Start-Process $enlace
