# AntiGem PC Connector - tunel local
#
# Abre un puerto en 127.0.0.1 dentro del PC y reenvia todo al telefono.
# Hace falta para que Chrome trate la pagina como "local seguro" y permita
# elegir una carpeta real de Windows (File System Access API).
#
# Lo arranca Conectar-PC.ps1; no hace falta ejecutarlo a mano.

param(
    [Parameter(Mandatory = $true)][int]$LocalPort,
    [Parameter(Mandatory = $true)][string]$RemoteHost,
    [Parameter(Mandatory = $true)][int]$RemotePort
)

$ErrorActionPreference = "Stop"

$raiz = Split-Path -Parent $MyInvocation.MyCommand.Path
$log = Join-Path $raiz "tunel.log"

function Escribir-Log([string]$texto) {
    try {
        $info = New-Object System.IO.FileInfo($log)
        if ($info.Exists -and $info.Length -gt 1048576) {
            Move-Item $log "$log.1" -Force -ErrorAction SilentlyContinue
        }
        Add-Content -Path $log -Value ("[{0}] {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $texto) -Encoding UTF8
    } catch { }
}

Escribir-Log "Tunel 127.0.0.1:${LocalPort} -> ${RemoteHost}:${RemotePort}"

Add-Type -TypeDefinition @'
using System;
using System.Net;
using System.Net.Sockets;
using System.Threading;
using System.Threading.Tasks;

public static class AntiGemRelay
{
    public static void Start(int localPort, string remoteHost, int remotePort)
    {
        TcpListener listener = new TcpListener(IPAddress.Loopback, localPort);
        listener.Start(256);
        while (true)
        {
            TcpClient cliente = listener.AcceptTcpClient();
            Thread hilo = new Thread(delegate() { Atender(cliente, remoteHost, remotePort); });
            hilo.IsBackground = true;
            hilo.Start();
        }
    }

    static void Atender(TcpClient cliente, string host, int puerto)
    {
        try
        {
            cliente.NoDelay = true;
            try { cliente.Client.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.KeepAlive, true); } catch { }
            TcpClient servidor = new TcpClient();
            servidor.Connect(host, puerto);
            servidor.NoDelay = true;
            try { servidor.Client.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.KeepAlive, true); } catch { }
            NetworkStream a = cliente.GetStream();
            NetworkStream b = servidor.GetStream();
            // WaitAll + cierre de escritura en cada sentido: si una direccion
            // termina antes, la otra puede seguir enviando lo que le queda.
            Task t1 = Task.Run(delegate() { Copiar(a, b); });
            Task t2 = Task.Run(delegate() { Copiar(b, a); });
            try { Task.WaitAll(t1, t2); } catch { }
            try { cliente.Close(); } catch { }
            try { servidor.Close(); } catch { }
        }
        catch
        {
            try { cliente.Close(); } catch { }
        }
    }

    static void Copiar(NetworkStream desde, NetworkStream hacia)
    {
        byte[] buffer = new byte[32768];
        try
        {
            while (true)
            {
                int leidos = desde.Read(buffer, 0, buffer.Length);
                if (leidos <= 0) break;
                hacia.Write(buffer, 0, leidos);
                hacia.Flush();
            }
        }
        catch { }
        try { hacia.Socket.Shutdown(SocketShutdown.Send); } catch { }
    }
}
'@

try {
    [AntiGemRelay]::Start($LocalPort, $RemoteHost, $RemotePort)
} catch {
    Escribir-Log ("ERROR: " + $_.Exception.Message)
    exit 1
}
