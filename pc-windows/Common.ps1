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
            # [uri] devuelve el puerto por defecto (80/443) aunque no se
            # escriba: solo se usa si la direccion lo lleva de verdad.
            if ($u.Authority -match ":\d+$") { $puertoDestino = $u.Port }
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

# ---------------------------------------------------------------------------
# Auto-descubrimiento en LAN (para no tener que escribir la IP a mano).
# ---------------------------------------------------------------------------

function Obtener-IpsLAN {
    @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object {
            $_.IPAddress -notlike "127.*" -and
            $_.IPAddress -notlike "169.254.*" -and
            $_.PrefixOrigin -ne "WellKnown"
        } |
        ForEach-Object {
            $desc = ""
            try { $desc = (Get-NetAdapter -InterfaceIndex $_.InterfaceIndex -ErrorAction Stop).InterfaceDescription } catch { }
            if ($desc -match "(?i)vpn|wireguard|wintun|openvpn|tap|tailscale|zerotier|pia|adguard") { return }
            # Get-NetIPAddress devuelve IPAddress como texto en Windows
            # PowerShell; [string] sirve tambien si algun dia llega como objeto.
            $textoIp = ""
            if ($null -ne $_.IPAddress) { $textoIp = ([string]$_.IPAddress).Trim() }
            if ([string]::IsNullOrWhiteSpace($textoIp)) { return }
            [pscustomobject]@{
                IP = $textoIp
                Prefix = [int]$_.PrefixLength
            }
        })
}

function Probar-PuertoRemoto([string]$ip, [int]$puerto, [int]$msTimeout) {
    try {
        $c = New-Object System.Net.Sockets.TcpClient
        $iar = $c.BeginConnect($ip, $puerto, $null, $null)
        if (-not $iar.AsyncWaitHandle.WaitOne($msTimeout)) {
            $c.Close(); return $false
        }
        $c.EndConnect($iar)
        $c.Close()
        return $true
    } catch { return $false }
}

function Probar-SaludRemota([string]$ip, [int]$puerto) {
    try {
        $r = Invoke-WebRequest -UseBasicParsing -Uri "http://${ip}:${puerto}/__health" -TimeoutSec 2
        if ($r.StatusCode -eq 200) { return ($r.Content | ConvertFrom-Json) }
    } catch { }
    return $null
}

function Buscar-TelefonosEnLAN([int]$puerto = 4096, [int]$msTimeout = 250) {
    $ips = Obtener-IpsLAN
    $candidatas = New-Object System.Collections.ArrayList

    foreach ($local in $ips) {
        $partes = $local.IP.Split(".")
        if ($partes.Length -ne 4) { continue }
        $base = "$($partes[0]).$($partes[1]).$($partes[2])"
        $prefix = $local.Prefix
        if ($prefix -lt 1 -or $prefix -gt 30) { $prefix = 24 }

        # Gateway (.1) y un rango reducido (~80 IPs) para que el barrido sea corto.
        $cand = "$base.1"
        if ($cand -ne $local.IP -and -not $candidatas.Contains($cand)) { [void]$candidatas.Add($cand) }
        for ($i = 2; $i -le 40; $i++) {
            $cand = "$base.$i"
            if ($cand -ne $local.IP -and -not $candidatas.Contains($cand)) { [void]$candidatas.Add($cand) }
        }
        for ($i = 200; $i -le 254; $i++) {
            $cand = "$base.$i"
            if ($cand -ne $local.IP -and -not $candidatas.Contains($cand)) { [void]$candidatas.Add($cand) }
        }
    }

    $maxCandidatas = 80
    if ($candidatas.Count -gt $maxCandidatas) {
        $candidatas = $candidatas | Select-Object -First $maxCandidatas
    }

    $encontrados = New-Object System.Collections.ArrayList
    $lista = @($candidatas)
    $tamanoLote = 24
    try {
        for ($i = 0; $i -lt $lista.Count; $i += $tamanoLote) {
            $fin = [Math]::Min($i + $tamanoLote - 1, $lista.Count - 1)
            $grupo = @($lista[$i..$fin])
            $clientes = New-Object System.Collections.ArrayList
            $tareas = New-Object System.Collections.ArrayList

            foreach ($cand in $grupo) {
                $c = New-Object System.Net.Sockets.TcpClient
                [void]$clientes.Add($c)
                try { [void]$tareas.Add($c.ConnectAsync($cand, $puerto)) }
                catch { [void]$tareas.Add($null) }
            }

            $validas = @($tareas | Where-Object { $_ -ne $null })
            if ($validas.Count -gt 0) {
                try {
                    [void][System.Threading.Tasks.Task]::WaitAll(
                        [System.Threading.Tasks.Task[]]$validas, $msTimeout)
                } catch { }
            }

            for ($j = 0; $j -lt $grupo.Count; $j++) {
                $abierta = $false
                try {
                    $t = $tareas[$j]
                    if ($t -ne $null -and
                        $t.Status -eq [System.Threading.Tasks.TaskStatus]::RanToCompletion) {
                        $abierta = $true
                    }
                } catch { }
                try { $clientes[$j].Close() } catch { }

                if ($abierta) {
                    $cand = $grupo[$j]
                    $salud = Probar-SaludRemota $cand $puerto
                    if ($salud -and $salud.conector -eq $true) {
                        [void]$encontrados.Add(@{ IP = $cand; Puerto = $puerto; Salud = $salud })
                    }
                }
            }
        }
    } catch {
        # Si falla el modo paralelo, se usa el barrido secuencial de siempre.
        foreach ($cand in $lista) {
            if (Probar-PuertoRemoto $cand $puerto $msTimeout) {
                $salud = Probar-SaludRemota $cand $puerto
                if ($salud -and $salud.conector -eq $true) {
                    [void]$encontrados.Add(@{ IP = $cand; Puerto = $puerto; Salud = $salud })
                }
            }
        }
    }
    return @($encontrados)
}

function Buscar-TelefonoEnLAN([int]$puerto = 4096, [int]$msTimeout = 250) {
    $todos = @(Buscar-TelefonosEnLAN $puerto $msTimeout)
    if ($todos.Count -gt 0) { return $todos[0] }
    return $null
}
