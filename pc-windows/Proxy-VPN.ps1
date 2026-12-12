# AntiGem - Proxy VPN para modelos
#
# Se ejecuta en el PC (Windows) mientras la VPN (PIA) esta conectada.
# El telefono le manda las peticiones a los modelos; el proxy las saca a
# Internet por la VPN del PC. Asi el telefono puede estar SIN VPN y la Wi-Fi
# sigue funcionando para la pagina del conector.
#
# Uso normal: doble clic en Iniciar-Proxy-VPN.bat
# Manual:     powershell -ExecutionPolicy Bypass -File Proxy-VPN.ps1
# Opciones:   -Puerto 8888   -Clave "algo"   -Clave auto   -Escuchar IP
#             -Hosts "api.openai.com,*.anthropic.com"   -Log proxy-vpn.log   -Log no
#
# Seguridad: por defecto escucha solo en 127.0.0.1 y en la IP de la red local
# (no en todas las interfaces). -Escuchar 0.0.0.0 vuelve al comportamiento
# antiguo. Sin clave avisa en rojo: en una Wi-Fi compartida conviene usar
# -Clave "algo" o -Clave auto.
#
# Limites: 200 conexiones a la vez, 15 s para enviar la cabecera y bloqueo
# temporal de la IP tras 8 claves incorrectas. /__proxyinfo solo responde sin
# clave a procesos del propio PC (loopback); desde la LAN pide la clave.

param(
  [int]$Puerto = 8888,
  [string]$Clave = "",
  [string]$Escuchar = "",
  [string]$Hosts = "",
  [string]$Log = "proxy-vpn.log"
)

$ErrorActionPreference = "Stop"
$VERSION = "1.2.0"
$raiz = Split-Path -Parent $MyInvocation.MyCommand.Path
$pidArchivo = Join-Path $raiz "proxy-vpn.pid"
$linea = "=============================================="

# Clave automatica: 20 caracteres de un alfabeto de 32, generados con el RNG
# criptografico de Windows (no con System.Random, que es predecible).
if ($Clave -eq "auto") {
  $letras = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try {
    $azar = New-Object byte[] 20
    $rng.GetBytes($azar)
  } finally {
    $rng.Dispose()
  }
  $Clave = -join ($azar | ForEach-Object { $letras[[int]($_ % $letras.Length)] })
  try { Set-Content -Path (Join-Path $raiz "proxy-vpn-clave.txt") -Value $Clave -Encoding ASCII } catch { }
}

# Log a archivo (se rota al pasar de 2 MB). -Log no lo desactiva.
if ($Log -eq "proxy-vpn.log") { $Log = Join-Path $raiz "proxy-vpn.log" }
if ($Log -eq "no" -or $Log -eq "-") { $Log = "" }

Write-Host ""
Write-Host $linea
Write-Host "  AntiGem - Proxy VPN (modelos por la VPN del PC)  v$VERSION"
Write-Host $linea
Write-Host ""

# ---------------------------------------------------------------------------
# Codigo del proxy (se compila en memoria; no instala nada).
# ---------------------------------------------------------------------------
$codigo = @'
using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

public class AntiGemProxy
{
    private const int MaxConexiones = 200;
    private const int FallosMaximos = 8;
    private const int CastigoSegundos = 60;

    private TextWriter _salida;
    private string _clave = "";
    private TcpListener[] _escuchas = new TcpListener[0];
    private volatile bool _parado;
    private string _ipCache = "";
    private DateTime _ipCuando = DateTime.MinValue;
    private readonly object _candado = new object();
    private readonly object _candadoLog = new object();
    private readonly object _candadoFallos = new object();

    private int _puerto = 0;
    private int _conexiones = 0;
    private int _activas = 0;
    private int _errores = 0;
    private int _bloqueados = 0;
    private string _log = "";
    private string _escucha = "";
    private string[] _hosts = new string[0];
    private string _hostsTexto = "";
    private System.Collections.Generic.Dictionary<string, int> _fallos =
        new System.Collections.Generic.Dictionary<string, int>();
    private System.Collections.Generic.Dictionary<string, DateTime> _castigos =
        new System.Collections.Generic.Dictionary<string, DateTime>();

    public AntiGemProxy(TextWriter salida)
    {
        _salida = TextWriter.Synchronized(salida);
    }

    public void Iniciar(int puerto, string clave, string escuchar, string archivoLog, string hosts)
    {
        _puerto = puerto;
        _clave = clave == null ? "" : clave;
        _log = archivoLog == null ? "" : archivoLog;
        _escucha = escuchar == null ? "" : escuchar;
        _hostsTexto = hosts == null ? "" : hosts.Trim();
        if (_hostsTexto.Length > 0)
        {
            string[] crudos = _hostsTexto.Split(new char[] { ',', ';', ' ' }, StringSplitOptions.RemoveEmptyEntries);
            System.Collections.Generic.List<string> limpios = new System.Collections.Generic.List<string>();
            foreach (string c in crudos)
            {
                string h = c.Trim().ToLowerInvariant();
                if (h.Length > 0) limpios.Add(h);
            }
            _hosts = limpios.ToArray();
        }

        IPAddress fija = null;
        if (_escucha.Length > 0 && _escucha != "0.0.0.0")
        {
            fija = IPAddress.Parse(_escucha);
        }

        if (fija == null)
        {
            _escuchas = new TcpListener[] { new TcpListener(IPAddress.Any, puerto) };
        }
        else if (fija.Equals(IPAddress.Loopback))
        {
            _escuchas = new TcpListener[] { new TcpListener(fija, puerto) };
        }
        else
        {
            _escuchas = new TcpListener[] {
                new TcpListener(IPAddress.Loopback, puerto),
                new TcpListener(fija, puerto)
            };
        }

        foreach (TcpListener uno in _escuchas) uno.Start();
        foreach (TcpListener uno in _escuchas)
        {
            TcpListener actual = uno;
            Thread hilo = new Thread(delegate() { Aceptar(actual); });
            hilo.IsBackground = true;
            hilo.Start();
        }
    }

    public void Parar()
    {
        _parado = true;
        foreach (TcpListener uno in _escuchas)
        {
            try { uno.Stop(); } catch { }
        }
    }

    public int Conexiones { get { return _conexiones; } }
    public int Errores { get { return _errores; } }

    private void Escribir(string texto)
    {
        try { _salida.WriteLine(texto); } catch { }
        if (_log.Length == 0) return;
        try
        {
            lock (_candadoLog)
            {
                try
                {
                    FileInfo archivo = new FileInfo(_log);
                    if (archivo.Exists && archivo.Length > 2 * 1024 * 1024)
                    {
                        File.Copy(_log, _log + ".1", true);
                        File.Delete(_log);
                    }
                }
                catch { }
                File.AppendAllText(_log, texto + Environment.NewLine);
            }
        }
        catch { }
    }

    private void Aceptar(TcpListener escucha)
    {
        while (!_parado)
        {
            TcpClient cliente;
            try { cliente = escucha.AcceptTcpClient(); }
            catch { break; }

            if (Interlocked.Increment(ref _activas) > MaxConexiones)
            {
                Interlocked.Decrement(ref _activas);
                try
                {
                    using (cliente)
                    using (NetworkStream lleno = cliente.GetStream())
                        Responder(lleno, "503 Service Unavailable", "Retry-After: 2\r\n");
                }
                catch { }
                continue;
            }

            Interlocked.Increment(ref _conexiones);
            Thread hilo = new Thread(delegate()
            {
                try { Atender(cliente); }
                finally { Interlocked.Decrement(ref _activas); }
            });
            hilo.IsBackground = true;
            hilo.Start();
        }
    }

    private void Atender(TcpClient cliente)
    {
        string de = "?";
        string ip = "?";
        bool local = false;
        try
        {
            IPEndPoint remoto = cliente.Client.RemoteEndPoint as IPEndPoint;
            if (remoto != null)
            {
                ip = remoto.Address.ToString();
                local = IPAddress.IsLoopback(remoto.Address);
            }
            de = cliente.Client.RemoteEndPoint.ToString();
            cliente.NoDelay = true;
            try { cliente.Client.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.KeepAlive, true); } catch { }
            cliente.ReceiveTimeout = 15000;

            using (cliente)
            using (NetworkStream flujo = cliente.GetStream())
            {
                string cabecera = LeerCabecera(flujo);
                if (cabecera == null) return;

                string[] lineas = cabecera.Split(new string[] { "\r\n" }, StringSplitOptions.None);
                string[] partes = lineas[0].Split(' ');
                if (partes.Length < 3) return;

                string metodo = partes[0];
                string destino = partes[1];

                if (Castigado(ip))
                {
                    Escribir("[" + DateTime.Now.ToString("HH:mm:ss") + "] " + de + " bloqueado temporalmente (clave)");
                    Responder(flujo, "429 Too Many Requests", "Retry-After: " + CastigoSegundos + "\r\n");
                    return;
                }

                // Informacion para la prueba. Desde el propio PC (loopback) no
                // hace falta clave; desde la LAN si, para no revelar la IP de
                // salida ni los hosts configurados a cualquiera de la Wi-Fi.
                if (metodo == "GET" && destino.EndsWith("/__proxyinfo"))
                {
                    if (!local && !Autorizado(lineas))
                    {
                        FalloClave(ip, de);
                        Responder(flujo, "407 Proxy Authentication Required",
                            "Proxy-Authenticate: Basic realm=\"AntiGem\"\r\n");
                        return;
                    }
                    string salida = IpPublica();
                    string cuerpo = "{\"ok\":true,\"salida\":\"" + salida + "\",\"puerto\":" + _puerto +
                        ",\"escucha\":\"" + _escucha + "\",\"clave\":" + (_clave.Length > 0 ? "true" : "false") +
                        ",\"hosts\":\"" + _hostsTexto.Replace("\"", "") + "\"" +
                        ",\"conexiones\":" + _conexiones + ",\"activas\":" + _activas +
                        ",\"errores\":" + _errores + ",\"bloqueados\":" + _bloqueados + "}";
                    byte[] bytes = Encoding.UTF8.GetBytes(cuerpo);
                    string cabeza = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n" +
                        "Cache-Control: no-store\r\n" +
                        "Content-Length: " + bytes.Length + "\r\nConnection: close\r\n\r\n";
                    byte[] cb = Encoding.UTF8.GetBytes(cabeza);
                    flujo.Write(cb, 0, cb.Length);
                    flujo.Write(bytes, 0, bytes.Length);
                    flujo.Flush();
                    return;
                }

                if (!Autorizado(lineas))
                {
                    FalloClave(ip, de);
                    Responder(flujo, "407 Proxy Authentication Required",
                        "Proxy-Authenticate: Basic realm=\"AntiGem\"\r\n");
                    return;
                }
                ClaveCorrecta(ip);

                if (metodo == "CONNECT")
                {
                    string host;
                    int puerto;
                    Separar(destino, out host, out puerto);
                    Escribir("[" + DateTime.Now.ToString("HH:mm:ss") + "] " + de + "  CONNECT " + host + ":" + puerto);

                    // Lista opcional de hosts: si se indico, solo se dejan pasar
                    // los dominios de las APIs de modelos (y subdominios con *.).
                    if (!Permitido(host))
                    {
                        Interlocked.Increment(ref _bloqueados);
                        Escribir("[" + DateTime.Now.ToString("HH:mm:ss") + "] " + de + "  BLOQUEADO " + host + " (fuera de -Hosts)");
                        Responder(flujo, "403 Forbidden", "");
                        return;
                    }

                    TcpClient arriba;
                    try { arriba = Conectar(host, puerto, 10000); }
                    catch (Exception e)
                    {
                        Interlocked.Increment(ref _errores);
                        Escribir("  ERROR " + host + ":" + puerto + " -> " + Mensaje(e));
                        Responder(flujo, "502 Bad Gateway", "");
                        return;
                    }

                    using (arriba)
                    {
                        byte[] ok = Encoding.ASCII.GetBytes("HTTP/1.1 200 Connection Established\r\n\r\n");
                        flujo.Write(ok, 0, ok.Length);
                        flujo.Flush();
                        NetworkStream otro = arriba.GetStream();
                        // Un tunel puede estar abierto mucho tiempo: sin tiempo
                        // limite en ambos lados y copia en las dos direcciones.
                        cliente.ReceiveTimeout = 0;
                        arriba.ReceiveTimeout = 0;
                        Task ida = Task.Run(delegate() { Copiar(flujo, otro); });
                        Task vuelta = Task.Run(delegate() { Copiar(otro, flujo); });
                        try { Task.WaitAll(ida, vuelta); } catch { }
                    }
                }
                else if (destino.StartsWith("http://", StringComparison.OrdinalIgnoreCase))
                {
                    Uri uri;
                    if (!Uri.TryCreate(destino, UriKind.Absolute, out uri))
                    {
                        Responder(flujo, "400 Bad Request", "");
                        return;
                    }
                    Escribir("[" + DateTime.Now.ToString("HH:mm:ss") + "] " + de + "  " + metodo + " " + uri.Host);

                    if (!Permitido(uri.Host))
                    {
                        Interlocked.Increment(ref _bloqueados);
                        Escribir("[" + DateTime.Now.ToString("HH:mm:ss") + "] " + de + "  BLOQUEADO " + uri.Host + " (fuera de -Hosts)");
                        Responder(flujo, "403 Forbidden", "");
                        return;
                    }

                    TcpClient arriba;
                    try { arriba = Conectar(uri.Host, uri.Port, 10000); }
                    catch (Exception e)
                    {
                        Interlocked.Increment(ref _errores);
                        Escribir("  ERROR " + uri.Host + " -> " + Mensaje(e));
                        Responder(flujo, "502 Bad Gateway", "");
                        return;
                    }

                    using (arriba)
                    {
                        StringBuilder peticion = new StringBuilder();
                        peticion.Append(metodo + " " + uri.PathAndQuery + " HTTP/1.1\r\n");
                        for (int i = 1; i < lineas.Length; i++)
                        {
                            string l = lineas[i];
                            if (l.Length == 0) continue;
                            string bajo = l.ToLowerInvariant();
                            if (bajo.StartsWith("proxy-")) continue;
                            if (bajo.StartsWith("connection:")) continue;
                            peticion.Append(l + "\r\n");
                        }
                        peticion.Append("Connection: close\r\n\r\n");
                        byte[] bytes = Encoding.UTF8.GetBytes(peticion.ToString());
                        NetworkStream otro = arriba.GetStream();
                        otro.Write(bytes, 0, bytes.Length);

                        // Reenvia el cuerpo de un POST/PUT (Content-Length). Sin
                        // esto, las peticiones HTTP sin TLS se quedarian sin datos.
                        cliente.ReceiveTimeout = 60000;
                        int largo = 0;
                        bool hayCuerpo = false;
                        for (int i = 1; i < lineas.Length; i++)
                        {
                            string l = lineas[i];
                            if (l.StartsWith("Content-Length:", StringComparison.OrdinalIgnoreCase))
                            {
                                int valor;
                                if (int.TryParse(l.Substring(l.IndexOf(':') + 1).Trim(), out valor)) largo = valor;
                                hayCuerpo = true;
                            }
                        }
                        if (hayCuerpo && largo > 0)
                        {
                            byte[] cuerpo = new byte[32768];
                            int leido = 0;
                            while (leido < largo)
                            {
                                int n = flujo.Read(cuerpo, 0, Math.Min(cuerpo.Length, largo - leido));
                                if (n <= 0) break;
                                otro.Write(cuerpo, 0, n);
                                leido += n;
                            }
                        }
                        otro.Flush();
                        arriba.ReceiveTimeout = 60000;
                        Copiar(otro, flujo);
                    }
                }
                else
                {
                    Responder(flujo, "400 Bad Request", "");
                }
            }
        }
        catch (Exception e)
        {
            Interlocked.Increment(ref _errores);
            Escribir("[" + DateTime.Now.ToString("HH:mm:ss") + "] " + de + "  error: " + Mensaje(e));
        }
    }

    private static string Mensaje(Exception e)
    {
        Exception basee = e;
        while (basee.InnerException != null) basee = basee.InnerException;
        return basee.Message;
    }

    private bool Permitido(string host)
    {
        if (_hosts.Length == 0) return true;
        string h = (host == null ? "" : host).Trim().TrimEnd('.').ToLowerInvariant();
        if (h.Length == 0) return false;
        foreach (string patron in _hosts)
        {
            string p = patron.TrimEnd('.');
            if (p.Length == 0) continue;
            if (p.StartsWith("*."))
            {
                string resto = p.Substring(1);
                if (h.EndsWith(resto) || h == p.Substring(2)) return true;
            }
            else if (h == p) return true;
        }
        return false;
    }

    private bool Autorizado(string[] lineas)
    {
        if (_clave.Length == 0) return true;
        for (int i = 0; i < lineas.Length; i++)
        {
            string l = lineas[i];
            if (!l.StartsWith("Proxy-Authorization:", StringComparison.OrdinalIgnoreCase)) continue;
            string valor = l.Substring(l.IndexOf(':') + 1).Trim();
            if (!valor.StartsWith("Basic ", StringComparison.OrdinalIgnoreCase)) return false;
            try
            {
                string claro = Encoding.UTF8.GetString(Convert.FromBase64String(valor.Substring(6).Trim()));
                int dos = claro.IndexOf(':');
                string pass = dos >= 0 ? claro.Substring(dos + 1) : claro;
                return string.Equals(pass, _clave, StringComparison.Ordinal);
            }
            catch { return false; }
        }
        return false;
    }

    private static void Separar(string destino, out string host, out int puerto)
    {
        host = destino;
        puerto = 443;
        if (destino.StartsWith("["))
        {
            int cierre = destino.IndexOf(']');
            if (cierre > 1)
            {
                host = destino.Substring(1, cierre - 1);
                int dos = cierre + 1;
                if (dos < destino.Length && destino[dos] == ':')
                {
                    int p;
                    if (int.TryParse(destino.Substring(dos + 1), out p)) puerto = p;
                }
                return;
            }
        }
        int i = destino.LastIndexOf(':');
        if (i > 0 && i < destino.Length - 1)
        {
            host = destino.Substring(0, i);
            int p;
            if (int.TryParse(destino.Substring(i + 1), out p)) puerto = p;
        }
    }

    private static TcpClient Conectar(string host, int puerto, int ms)
    {
        TcpClient cliente = new TcpClient();
        Task tarea = cliente.ConnectAsync(host, puerto);
        if (!tarea.Wait(ms))
        {
            try { cliente.Close(); } catch { }
            throw new TimeoutException("tiempo agotado");
        }
        if (tarea.IsFaulted && tarea.Exception != null)
        {
            try { cliente.Close(); } catch { }
            throw tarea.Exception.GetBaseException();
        }
        cliente.NoDelay = true;
        return cliente;
    }

    private static void Copiar(NetworkStream origen, NetworkStream destino)
    {
        byte[] buffer = new byte[32768];
        try
        {
            while (true)
            {
                int leidos = origen.Read(buffer, 0, buffer.Length);
                if (leidos <= 0) break;
                destino.Write(buffer, 0, leidos);
                destino.Flush();
            }
        }
        catch { }
        // Avisa del fin de esta direccion sin cerrar la otra: asi una
        // respuesta larga no se corta cuando el otro lado termina antes.
        try { destino.Socket.Shutdown(SocketShutdown.Send); } catch { }
    }

    private bool Castigado(string ip)
    {
        lock (_candadoFallos)
        {
            DateTime hasta;
            if (_castigos.TryGetValue(ip, out hasta))
            {
                if (DateTime.UtcNow < hasta) return true;
                _castigos.Remove(ip);
                _fallos.Remove(ip);
            }
        }
        return false;
    }

    private void FalloClave(string ip, string de)
    {
        int n;
        lock (_candadoFallos)
        {
            _fallos.TryGetValue(ip, out n);
            n++;
            if (n >= FallosMaximos)
            {
                _castigos[ip] = DateTime.UtcNow.AddSeconds(CastigoSegundos);
                _fallos.Remove(ip);
            }
            else
            {
                _fallos[ip] = n;
            }
        }
        Escribir("[" + DateTime.Now.ToString("HH:mm:ss") + "] " + de +
            " rechazado (clave " + n + "/" + FallosMaximos + ")");
    }

    private void ClaveCorrecta(string ip)
    {
        lock (_candadoFallos)
        {
            _fallos.Remove(ip);
            _castigos.Remove(ip);
        }
    }

    private static string LeerCabecera(Stream flujo)
    {
        byte[] uno = new byte[1];
        MemoryStream memoria = new MemoryStream();
        int f1 = 0, f2 = 0, f3 = 0, f4 = 0;
        while (memoria.Length < 32768)
        {
            int n = flujo.Read(uno, 0, 1);
            if (n <= 0) return null;
            byte b = uno[0];
            memoria.WriteByte(b);
            f1 = f2; f2 = f3; f3 = f4; f4 = b;
            if (f1 == 13 && f2 == 10 && f3 == 13 && f4 == 10)
            {
                byte[] todo = memoria.ToArray();
                return Encoding.UTF8.GetString(todo, 0, todo.Length - 4);
            }
        }
        return null;
    }

    private static void Responder(Stream flujo, string estado, string extra)
    {
        string texto = "HTTP/1.1 " + estado + "\r\n" + extra + "Content-Length: 0\r\nConnection: close\r\n\r\n";
        byte[] bytes = Encoding.ASCII.GetBytes(texto);
        flujo.Write(bytes, 0, bytes.Length);
        flujo.Flush();
    }

    public string IpPublica()
    {
        lock (_candado)
        {
            if (_ipCache.Length > 0 && (DateTime.UtcNow - _ipCuando).TotalSeconds < 120)
                return _ipCache;
        }
        string ip = "";
        try { ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12; } catch { }
        string[] urls = new string[] { "https://api.ipify.org", "https://icanhazip.com" };
        foreach (string url in urls)
        {
            try
            {
                HttpWebRequest peticion = (HttpWebRequest)WebRequest.Create(url);
                peticion.Proxy = null;
                peticion.Timeout = 5000;
                peticion.ReadWriteTimeout = 5000;
                peticion.UserAgent = "AntiGem-Proxy";
                using (HttpWebResponse respuesta = (HttpWebResponse)peticion.GetResponse())
                using (StreamReader lector = new StreamReader(respuesta.GetResponseStream()))
                    ip = lector.ReadToEnd().Trim();
                if (ip.Length > 0) break;
            }
            catch { ip = ""; }
        }
        if (ip.Length == 0) ip = "?";
        lock (_candado) { _ipCache = ip; _ipCuando = DateTime.UtcNow; }
        return ip;
    }
}
'@

try {
  Add-Type -TypeDefinition $codigo -Language CSharp -ErrorAction Stop
} catch {
  Write-Host "No se pudo preparar el proxy:" -ForegroundColor Red
  Write-Host $_.Exception.Message -ForegroundColor Red
  exit 1
}

# ---------------------------------------------------------------------------
# Puerto libre
# ---------------------------------------------------------------------------
$ocupado = $false
try {
  $conexiones = Get-NetTCPConnection -LocalPort $Puerto -State Listen -ErrorAction Stop
  if ($conexiones) { $ocupado = $true }
} catch { }
if ($ocupado) {
  Write-Host "El puerto $Puerto ya esta en uso. Prueba otro:" -ForegroundColor Yellow
  Write-Host "  Iniciar-Proxy-VPN.bat -Puerto 8889"
  Write-Host ""
  exit 1
}

# ---------------------------------------------------------------------------
# Firewall de Windows (si se puede, sin pedir permisos)
# ---------------------------------------------------------------------------
$admin = $false
try {
  $identidad = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($identidad)
  $admin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
} catch { }

if ($admin) {
  try {
    & netsh advfirewall firewall delete rule name="AntiGem Proxy VPN" 2>$null | Out-Null
    & netsh advfirewall firewall add rule name="AntiGem Proxy VPN" dir=in action=allow protocol=TCP localport=$Puerto profile=private 2>$null | Out-Null
    Write-Host "Firewall: regla creada para el puerto $Puerto (redes privadas)." -ForegroundColor DarkGray
  } catch { }
} else {
  Write-Host "Firewall: si el telefono no conecta, abre PowerShell como administrador y ejecuta:" -ForegroundColor Yellow
  Write-Host "  netsh advfirewall firewall add rule name=`"AntiGem Proxy VPN`" dir=in action=allow protocol=TCP localport=$Puerto profile=private"
}

# ---------------------------------------------------------------------------
# Direcciones de este PC en la red local
# ---------------------------------------------------------------------------
$ips = @()
try {
  $ips = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop |
    Where-Object {
      $_.IPAddress -notlike "127.*" -and
      $_.IPAddress -notlike "169.254.*" -and
      $_.PrefixOrigin -ne "WellKnown"
    } |
    ForEach-Object {
      $desc = ""
      try { $desc = (Get-NetAdapter -InterfaceIndex $_.InterfaceIndex -ErrorAction Stop).InterfaceDescription } catch { }
      if ($desc -match "(?i)vpn|wireguard|wintun|openvpn|tap|tailscale|zerotier|pia|adguard") { return }
      ([string]$_.IPAddress).Trim()
    })
} catch { }
if ($ips.Count -eq 0) {
  try {
    $ips = @([System.Net.Dns]::GetHostAddresses([System.Net.Dns]::GetHostName()) |
      Where-Object { $_.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetwork } |
      ForEach-Object { $_.IPAddressToString })
  } catch { }
}

# Direccion de escucha: por defecto solo loopback + la red local, nunca
# todas las interfaces. -Escuchar 0.0.0.0 restaura el comportamiento abierto.
$ipEscucha = $Escuchar.Trim()
if ($ipEscucha -eq "0.0.0.0") { $ipEscucha = "" }
if (-not $ipEscucha -and $ips.Count -gt 0) { $ipEscucha = $ips[0] }
if ($ipEscucha) {
  $pruebaIp = $null
  if (-not [System.Net.IPAddress]::TryParse($ipEscucha, [ref]$pruebaIp)) {
    Write-Host "La direccion -Escuchar no es valida: $ipEscucha" -ForegroundColor Red
    exit 1
  }
}

$proxy = New-Object AntiGemProxy -ArgumentList ([Console]::Out)
$proxy.Iniciar($Puerto, $Clave, $ipEscucha, $Log, $Hosts)

Set-Content -Path $pidArchivo -Value $PID -Encoding ASCII

Write-Host ""
Write-Host "Proxy activo en el puerto $Puerto." -ForegroundColor Green
if ($ipEscucha) {
  Write-Host "  Escucha:    127.0.0.1 y $ipEscucha (solo esta red)" -ForegroundColor Cyan
} else {
  Write-Host "  Escucha:    todas las interfaces (0.0.0.0)" -ForegroundColor Yellow
}
if ($ips.Count -gt 0) {
  foreach ($ip in $ips) {
    Write-Host ("  Direccion:  http://{0}:{1}" -f $ip, $Puerto) -ForegroundColor Cyan
  }
} else {
  Write-Host ("  Direccion:  http://IP-DEL-PC:{0}" -f $Puerto) -ForegroundColor Cyan
}
if ($Clave.Length -gt 0) {
  Write-Host "  Clave del proxy: $Clave" -ForegroundColor Yellow
} else {
  Write-Host ""
  Write-Host "  AVISO: el proxy no tiene clave." -ForegroundColor Red
  Write-Host "  Cualquier equipo de tu Wi-Fi puede usarlo. Si la red es compartida:" -ForegroundColor Yellow
  Write-Host "    Iniciar-Proxy-VPN.bat -Clave auto" -ForegroundColor Yellow
  Write-Host "  y despues pasa esa clave al telefono (usar-proxy.sh ... CLAVE)." -ForegroundColor Yellow
}
if ($Log) {
  Write-Host "  Registro:   $Log" -ForegroundColor DarkGray
}
Write-Host ""
Write-Host "Salida a Internet de este PC: $($proxy.IpPublica())"
Write-Host "  (debe ser la IP de la VPN; comprueba que PIA esta conectada)"
Write-Host ""
Write-Host "En el telefono, una vez:"
$ipComando = "IP-DEL-PC"
if ($ips.Count -gt 0) { $ipComando = $ips[0] }
$comandoProxy = "  bash usar-proxy.sh {0} {1}" -f $ipComando, $Puerto
if ($Clave.Length -gt 0) { $comandoProxy = "$comandoProxy $Clave" }
Write-Host $comandoProxy -ForegroundColor Yellow
Write-Host ""
Write-Host "Deja esta ventana abierta mientras uses los modelos."
Write-Host "Para parar: cierra la ventana o ejecuta Detener-Proxy-VPN.bat"
Write-Host ""

try {
  while ($true) { Start-Sleep -Seconds 2 }
} finally {
  $proxy.Parar()
  Remove-Item $pidArchivo -ErrorAction SilentlyContinue
  Write-Host ""
  Write-Host ("Proxy detenido. Conexiones: {0}  Errores: {1}" -f $proxy.Conexiones, $proxy.Errores)
}
