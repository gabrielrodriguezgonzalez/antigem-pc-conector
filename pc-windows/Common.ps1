# AntiGem PC Connector - funciones compartidas por los scripts de Windows.
#
# Se carga desde cada script con:
#   . (Join-Path $dir "Common.ps1")
#
# Aqui vive lo que antes estaba repetido en Conectar-PC.ps1 y
# Desconectar-PC.ps1: puertos, salud, proxy, direcciones y limpieza del tunel.

function Probar-PuertoLocal([int]$p) {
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

function Leer-SaludLocal([int]$p) {
    try {
        $r = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$p/__health" -TimeoutSec 2
        if ($r.StatusCode -eq 200) { return ($r.Content | ConvertFrom-Json) }
    } catch { }
    return $null
}

function Leer-ProxyLocal([int]$p) {
    try {
        $r = Invoke-RestMethod -Uri "http://127.0.0.1:$p/__proxyinfo" -TimeoutSec 2 -UseBasicParsing
        if ($r.ok -eq $true) { return $r }
    } catch { }
    return $null
}

function Convertir-Direccion([string]$valor, [int]$puertoPorDefecto) {
    $texto = ($valor -replace "\s+", "").Trim()
    if ([string]::IsNullOrWhiteSpace($texto)) { return $null }
    $servidor = $texto
    $puertoDestino = $puertoPorDefecto
    if ($servidor -match "^https?://") {
        try {
            $u = [uri]$servidor
            $servidor = $u.Host
            if ($u.Port -gt 0) { $puertoDestino = $u.Port }
        } catch { return $null }
    } else {
        $servidor = $servidor -replace "/.*$", ""
        if ($servidor -match "^(.*):(\d+)$") {
            $servidor = $Matches[1]
            $puertoDestino = [int]$Matches[2]
        }
    }
    $servidor = $servidor.Trim()
    if ($servidor -notmatch "^[A-Za-z0-9\.\-]+$") { return $null }
    return @{ Host = $servidor; Puerto = $puertoDestino }
}

function Parar-TunelAnterior([string]$pidFile) {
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
