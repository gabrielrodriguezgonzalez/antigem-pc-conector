#!/usr/bin/env node
/**
 * AntiGem PC Connector - servidor del telefono
 *
 * Publica en la Wi-Fi el servidor OpenCode que ya esta corriendo dentro de
 * AntiGem, sin SSH ni VS Code. El PC solo abre el navegador.
 *
 * - Descubre solo el puerto y la contrasena del OpenCode activo (via /proc).
 * - Escucha en 0.0.0.0 (toda la red local).
 * - Pide una clave propia antes de dejar entrar.
 * - Reenvia HTTP y WebSocket al OpenCode real, anadiendo su autenticacion.
 */

import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(DIR, "config.json");
const COOKIE_NAME = "antigem_pc";
const COOKIE_MAX_AGE = 60 * 60 * 24 * 30; // 30 dias
const COOKIE_VALUE = "sesion-lan";

// ---------------------------------------------------------------------------
// Configuracion
// ---------------------------------------------------------------------------

const KEY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function nuevaClave(largo = 8) {
  let out = "";
  for (let i = 0; i < largo; i++) {
    out += KEY_ALPHABET[crypto.randomInt(0, KEY_ALPHABET.length)];
  }
  return out;
}

function cargarConfig() {
  let cfg = {};
  try {
    cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
  } catch {
    // Primera ejecucion o archivo invalido: se crea de cero.
  }

  let cambios = false;
  if (!Number.isInteger(cfg.puerto) || cfg.puerto < 1 || cfg.puerto > 65535) {
    cfg.puerto = 4096;
    cambios = true;
  }

  const claveOriginal = cfg.clave;
  if (typeof cfg.clave !== "string") cfg.clave = "";
  cfg.clave = cfg.clave.trim().toUpperCase();
  if (cfg.clave.length < 4) {
    cfg.clave = nuevaClave();
    cambios = true;
  } else if (cfg.clave !== claveOriginal) {
    cambios = true;
  }

  if ("soloEstaRed" in cfg) {
    delete cfg.soloEstaRed;
    cambios = true;
  }

  if (cambios) {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + "\n", "utf8");
  }
  return cfg;
}

const config = cargarConfig();
const CLAVE = config.clave;
const PUERTO = config.puerto;

// Cookie = HMAC de la clave. Si se cambia la clave, las sesiones caducan.
const COOKIE_FIRMA = crypto
  .createHmac("sha256", CLAVE)
  .update(COOKIE_VALUE)
  .digest("hex");

function cookieValida(req) {
  const raw = req.headers.cookie || "";
  for (const parte of raw.split(";")) {
    const i = parte.indexOf("=");
    if (i < 0) continue;
    if (parte.slice(0, i).trim() !== COOKIE_NAME) continue;
    const valor = parte.slice(i + 1).trim();
    const a = Buffer.from(valor);
    const b = Buffer.from(COOKIE_FIRMA);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  return false;
}

function crearCookie(req) {
  // Si la pagina se abrio por HTTPS (no es el caso normal) no se puede marcar
  // Secure aqui porque el conector habla HTTP en la LAN.
  return `${COOKIE_NAME}=${COOKIE_FIRMA}; Path=/; Max-Age=${COOKIE_MAX_AGE}; HttpOnly; SameSite=Lax`;
}

// ---------------------------------------------------------------------------
// Descubrir el OpenCode que AntiGem tiene corriendo
// ---------------------------------------------------------------------------

let cacheObjetivo = null;

function leerEnv(pid) {
  try {
    return fs
      .readFileSync(`/proc/${pid}/environ`, "utf8")
      .split("\0")
      .filter(Boolean);
  } catch {
    return [];
  }
}

function leerCmd(pid) {
  try {
    return fs
      .readFileSync(`/proc/${pid}/cmdline`, "utf8")
      .split("\0")
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Busca procesos `opencode serve` con OPENCODE_SERVER_PASSWORD.
 * Devuelve el mas probable: el que escucha en un puerto y sigue vivo.
 */
function descubrirOpenCode() {
  let candidatos = [];
  let pids = [];
  try {
    pids = fs.readdirSync("/proc").filter((p) => /^\d+$/.test(p));
  } catch {
    return null;
  }

  for (const pid of pids) {
    const cmd = leerCmd(pid);
    if (cmd.length === 0) continue;

    const esOpenCode = cmd.some(
      (x) => x === "opencode" || x.endsWith("/opencode"),
    );
    if (!esOpenCode) continue;
    if (!cmd.includes("serve")) continue;

    const iPuerto = cmd.indexOf("--port");
    if (iPuerto < 0 || !cmd[iPuerto + 1]) continue;
    const puerto = Number(cmd[iPuerto + 1]);
    if (!Number.isInteger(puerto) || puerto < 1) continue;

    const env = leerEnv(pid);
    const lineaPass = env.find((x) =>
      x.startsWith("OPENCODE_SERVER_PASSWORD="),
    );
    if (!lineaPass) continue;
    const pass = lineaPass.slice("OPENCODE_SERVER_PASSWORD=".length);
    if (!pass) continue;

    // Solo se aceptan servidores que escuchan en localhost (es lo normal).
    const iHost = cmd.indexOf("--hostname");
    const host = iHost >= 0 ? cmd[iHost + 1] : "127.0.0.1";
    if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") {
      continue;
    }

    candidatos.push({ pid, puerto, pass, host });
  }

  if (candidatos.length === 0) return null;

  // Si hay varios, preferir el mas antiguo (el que abrio AntiGem primero).
  candidatos.sort((a, b) => Number(a.pid) - Number(b.pid));
  return candidatos[0];
}

function objetivoActual() {
  const ahora = Date.now();
  if (cacheObjetivo && ahora - cacheObjetivo.cuando < 3000) {
    return cacheObjetivo.datos;
  }
  const datos = descubrirOpenCode();
  cacheObjetivo = { cuando: ahora, datos };
  return datos;
}

function invalidarObjetivo() {
  cacheObjetivo = null;
}

function credenciales(target) {
  return (
    "Basic " +
    Buffer.from(`opencode:${target.pass}`, "utf8").toString("base64")
  );
}

// ---------------------------------------------------------------------------
// Paginas propias (login y errores) - todo incrustado, sin internet
// ---------------------------------------------------------------------------

function paginaBase(titulo, contenido) {
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${titulo}</title>
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: grid; place-items: center;
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    background: #0f172a; color: #e2e8f0; padding: 24px;
  }
  .tarjeta {
    width: 100%; max-width: 430px; background: #1e293b;
    border: 1px solid #334155; border-radius: 18px; padding: 28px;
    box-shadow: 0 24px 60px rgba(0,0,0,.45);
  }
  h1 { margin: 0 0 6px; font-size: 24px; letter-spacing: -.02em; }
  p { margin: 0 0 18px; color: #94a3b8; line-height: 1.5; font-size: 15px; }
  label { display: block; font-size: 13px; font-weight: 600; margin: 18px 0 8px; color: #cbd5e1; }
  input {
    width: 100%; padding: 14px 16px; font-size: 20px; letter-spacing: .18em;
    text-transform: uppercase; border-radius: 12px; border: 1px solid #475569;
    background: #0f172a; color: #f8fafc; outline: none; font-weight: 700;
  }
  input:focus { border-color: #38bdf8; box-shadow: 0 0 0 3px rgba(56,189,248,.18); }
  button {
    width: 100%; margin-top: 16px; padding: 14px 16px; font-size: 16px;
    font-weight: 700; border: 0; border-radius: 12px; cursor: pointer;
    background: #38bdf8; color: #082f49;
  }
  button:active { transform: translateY(1px); }
  .error {
    margin-top: 16px; padding: 12px 14px; border-radius: 10px; font-size: 14px;
    background: #7f1d1d; color: #fecaca; border: 1px solid #991b1b;
  }
  .pie { margin-top: 20px; font-size: 12px; color: #64748b; line-height: 1.5; }
  code { background: #0f172a; padding: 2px 6px; border-radius: 6px; color: #7dd3fc; }
  a { color: #7dd3fc; }
</style>
</head>
<body>
  <main class="tarjeta">
    ${contenido}
    <p class="pie">AntiGem PC Connector &middot; conexion local, sin internet.</p>
  </main>
</body>
</html>`;
}

function paginaLogin(error = "", destino = "/") {
  return paginaBase(
    "Entrar - AntiGem PC Connector",
    `<h1>Entrar a OpenCode</h1>
     <p>Escribe la clave que muestra la terminal del telefono al iniciar el conector.
     Si no la ves, en el telefono ejecuta <code>bash estado.sh</code>.</p>
     <form method="post" action="/__login">
       <input type="hidden" name="destino" value="${destino.replace(/"/g, "&quot;")}">
       <label for="clave">Clave de acceso</label>
       <input id="clave" name="clave" autocomplete="off" autocapitalize="characters"
              spellcheck="false" autofocus required maxlength="32"
              placeholder="ABCD2345">
       <button type="submit">Conectar</button>
     </form>
     ${error ? `<div class="error">${error}</div>` : ""}`,
  );
}

function paginaError(titulo, detalle) {
  return paginaBase(
    titulo,
    `<h1>${titulo}</h1>
     <p>${detalle}</p>
     <p class="pie">Si el problema sigue, en el telefono ejecuta
     <code>bash estado.sh</code> o vuelve a iniciar con <code>bash iniciar.sh</code>.</p>`,
  );
}

// ---------------------------------------------------------------------------
// Limitar intentos de clave
// ---------------------------------------------------------------------------

const intentos = new Map(); // ip -> { n, hasta }

function puedeIntentar(ip) {
  const ahora = Date.now();
  const e = intentos.get(ip);
  if (!e || ahora > e.hasta) {
    intentos.set(ip, { n: 0, hasta: ahora + 60_000 });
    return true;
  }
  return e.n < 10;
}

function anotarIntentoFallido(ip) {
  const ahora = Date.now();
  const e = intentos.get(ip) || { n: 0, hasta: ahora + 60_000 };
  e.n += 1;
  intentos.set(ip, e);
}

// ---------------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------------

function leerCuerpo(req, limite = 8192) {
  return new Promise((resolve, reject) => {
    let datos = "";
    let tam = 0;
    req.setEncoding("utf8");
    req.on("data", (trozo) => {
      tam += Buffer.byteLength(trozo);
      if (tam > limite) {
        reject(new Error("Cuerpo demasiado grande"));
        req.destroy();
        return;
      }
      datos += trozo;
    });
    req.on("end", () => resolve(datos));
    req.on("error", reject);
  });
}

function destinoSeguro(valor) {
  if (typeof valor !== "string") return "/";
  if (!valor.startsWith("/")) return "/";
  if (valor.startsWith("//")) return "/";
  if (valor.startsWith("/__")) return "/";
  return valor;
}

async function manejarLogin(req, res) {
  const ip = req.socket.remoteAddress || "?";
  if (!puedeIntentar(ip)) {
    res.writeHead(429, { "content-type": "text/html; charset=utf-8" });
    res.end(
      paginaError(
        "Demasiados intentos",
        "Espera un minuto antes de volver a probar la clave.",
      ),
    );
    return;
  }

  let cuerpo = "";
  try {
    cuerpo = await leerCuerpo(req);
  } catch {
    res.writeHead(413, { "content-type": "text/plain; charset=utf-8" });
    res.end("Solicitud demasiado grande");
    return;
  }

  const params = new URLSearchParams(cuerpo);
  const clave = (params.get("clave") || "").trim().toUpperCase();
  const destino = destinoSeguro(params.get("destino"));

  const a = Buffer.from(clave);
  const b = Buffer.from(CLAVE);
  const correcta =
    a.length === b.length && crypto.timingSafeEqual(a, b);

  if (!correcta) {
    anotarIntentoFallido(ip);
    res.writeHead(401, { "content-type": "text/html; charset=utf-8" });
    res.end(paginaLogin("La clave no es correcta. Revisa la terminal del telefono.", destino));
    return;
  }

  intentos.delete(ip);
  res.writeHead(303, {
    "set-cookie": crearCookie(req),
    location: destino,
    "cache-control": "no-store",
  });
  res.end();
}

// ---------------------------------------------------------------------------
// Proxy
// ---------------------------------------------------------------------------

function cabecerasHaciaOpenCode(req, target) {
  const headers = { ...req.headers };
  delete headers.authorization;
  delete headers.cookie;
  headers.host = `${target.host}:${target.puerto}`;
  headers.authorization = credenciales(target);
  headers["x-forwarded-for"] = req.socket.remoteAddress || "";
  headers["x-forwarded-proto"] = "http";

  // Sin compresion: asi podemos modificar el HTML de la interfaz.
  delete headers["accept-encoding"];

  // Evitar respuestas 304 de HTML: el navegador guardaria una copia sin el
  // pequeno reemplazo que inyectamos mas abajo.
  const aceptaHtml = String(headers.accept || "").includes("text/html");
  if (aceptaHtml || headers["sec-fetch-dest"] === "document") {
    delete headers["if-none-match"];
    delete headers["if-modified-since"];
  }

  return headers;
}

/**
 * OpenCode usa crypto.randomUUID(), que el navegador solo ofrece en HTTPS o
 * localhost. Como el PC entra por http://IP, se sirve este reemplazo como
 * archivo aparte (la politica CSP de OpenCode permite scripts del mismo sitio).
 */
const POLYFILL_JS = `(function () {
  var g = typeof globalThis !== "undefined" ? globalThis : self;
  var c = g.crypto || g.msCrypto;
  if (!c || typeof c.randomUUID === "function") return;
  function uuid() {
    var b = new Uint8Array(16);
    c.getRandomValues(b);
    b[6] = (b[6] & 15) | 64;
    b[8] = (b[8] & 63) | 128;
    var h = "";
    for (var i = 0; i < 16; i++) h += (b[i] + 256).toString(16).slice(1);
    return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) +
      "-" + h.slice(16, 20) + "-" + h.slice(20);
  }
  try {
    Object.defineProperty(c, "randomUUID", { value: uuid, configurable: true });
  } catch (e) {
    try { c.randomUUID = uuid; } catch (e2) {}
  }
})();`;

function inyectarCompatibilidad(html) {
  const etiqueta = '<script src="/__polyfill.js?v=4"></script>';
  const apertura = html.search(/<head[^>]*>/i);
  if (apertura >= 0) {
    const fin = html.indexOf(">", apertura) + 1;
    return html.slice(0, fin) + etiqueta + html.slice(fin);
  }
  const cierre = html.search(/<\/head\s*>/i);
  if (cierre >= 0) return html.slice(0, cierre) + etiqueta + html.slice(cierre);
  return etiqueta + html;
}

const MAX_HTML = 8 * 1024 * 1024;

function responderHtml(respuesta, res) {
  const partes = [];
  let total = 0;
  let pasado = false;

  const cabeceras = { ...respuesta.headers };
  delete cabeceras["content-encoding"];
  delete cabeceras["content-length"];
  delete cabeceras["etag"];
  delete cabeceras["last-modified"];
  cabeceras["cache-control"] = "no-store";

  respuesta.on("data", (trozo) => {
    if (pasado) return;
    total += trozo.length;
    if (total > MAX_HTML) {
      pasado = true;
      res.writeHead(respuesta.statusCode || 200, cabeceras);
      for (const p of partes) res.write(p);
      partes.length = 0;
      res.write(trozo);
      respuesta.pipe(res);
      return;
    }
    partes.push(trozo);
  });

  respuesta.on("end", () => {
    if (pasado) return;
    const html = Buffer.concat(partes).toString("utf8");
    const salida = Buffer.from(inyectarCompatibilidad(html), "utf8");
    cabeceras["content-length"] = String(salida.length);
    res.writeHead(respuesta.statusCode || 200, cabeceras);
    res.end(salida);
  });

  respuesta.on("error", () => res.destroy());
}

function errorOpenCode(res, detalle) {
  if (res.headersSent) {
    res.end();
    return;
  }
  res.writeHead(503, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(
    paginaError(
      "OpenCode no esta disponible",
      `No se encontro el servidor OpenCode dentro de AntiGem. ${detalle || ""}<br><br>
       Abre AntiGem, entra a OpenCode y deja la app abierta. Luego vuelve a cargar esta pagina.`,
    ),
  );
}

function reenviar(req, res, reintentar = true) {
  const target = objetivoActual();
  if (!target) {
    errorOpenCode(res, "");
    return;
  }

  const headers = cabecerasHaciaOpenCode(req, target);
  const upstream = http.request(
    {
      host: "127.0.0.1",
      port: target.puerto,
      method: req.method,
      path: req.url,
      headers,
    },
    (respuesta) => {
      const tipo = String(respuesta.headers["content-type"] || "");
      if (req.method !== "HEAD" && tipo.includes("text/html")) {
        responderHtml(respuesta, res);
        return;
      }
      res.writeHead(respuesta.statusCode || 502, respuesta.headers);
      respuesta.pipe(res);
      respuesta.on("error", () => res.destroy());
    },
  );

  upstream.on("error", (err) => {
    invalidarObjetivo();
    if (reintentar) {
      // Puede que AntiGem haya reiniciado OpenCode con otro puerto.
      setTimeout(() => reenviar(req, res, false), 250);
      return;
    }
    errorOpenCode(res, `(${err.code || err.message})`);
  });

  req.pipe(upstream);
}

function reenviarWebSocket(req, socket, head) {
  const target = objetivoActual();
  if (!target) {
    socket.end("HTTP/1.1 503 Service Unavailable\r\n\r\n");
    return;
  }

  const destino = net.connect(target.puerto, "127.0.0.1", () => {
    let bruto = `${req.method} ${req.url} HTTP/1.1\r\n`;
    for (const [k, v] of Object.entries(req.headers)) {
      if (k.toLowerCase() === "authorization") continue;
      if (k.toLowerCase() === "host") continue;
      bruto += `${k}: ${Array.isArray(v) ? v.join(", ") : v}\r\n`;
    }
    bruto += `host: ${target.host}:${target.puerto}\r\n`;
    bruto += `authorization: ${credenciales(target)}\r\n`;
    bruto += "\r\n";
    destino.write(bruto);
    if (head && head.length) destino.write(head);
    socket.pipe(destino);
    destino.pipe(socket);
  });

  destino.on("error", () => socket.destroy());
  socket.on("error", () => destino.destroy());
}

// ---------------------------------------------------------------------------
// Servidor principal
// ---------------------------------------------------------------------------

function ipsLocales() {
  const todas = [];
  const ifaces = os.networkInterfaces();
  for (const [nombre, lista] of Object.entries(ifaces)) {
    for (const iface of lista || []) {
      if (iface.family === "IPv4" && !iface.internal) {
        todas.push({ nombre, ip: iface.address });
      }
    }
  }

  // Priorizar la Wi-Fi y las redes pensadas para compartir; si no hay,
  // mostrar cualquier interfaz que no sea claramente virtual (VPN, etc.).
  const principales = todas.filter((x) =>
    /^(wlan|eth|ap|rndis|usb)/i.test(x.nombre),
  );
  const utiles = principales.length
    ? principales
    : todas.filter(
        (x) => !/^(tun|tap|rmnet|dummy|p2p|ip6tnl|lo)/i.test(x.nombre),
      );
  const base = utiles.length ? utiles : todas;

  const prioridad = (nombre) => {
    const m = nombre.match(/^(wlan|eth|ap|rndis|usb)/i);
    if (!m) return 9;
    return ["wlan", "eth", "ap", "rndis", "usb"].indexOf(m[1].toLowerCase());
  };

  return base.sort(
    (a, b) =>
      prioridad(a.nombre) - prioridad(b.nombre) ||
      a.nombre.localeCompare(b.nombre) ||
      a.ip.localeCompare(b.ip),
  );
}

const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://localhost");
  const ruta = url.pathname;

  // Salud: publica lo minimo para que el lanzador del PC compruebe si hay enlace.
  if (ruta === "/__health") {
    const target = objetivoActual();
    res.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    });
    res.end(
      JSON.stringify({
        conector: true,
        opencode: Boolean(target),
        version: 1,
      }),
    );
    return;
  }

  // Compatibilidad para navegadores que entran por http://IP (sin HTTPS).
  if (ruta === "/__polyfill.js") {
    res.writeHead(200, {
      "content-type": "application/javascript; charset=utf-8",
      "cache-control": "public, max-age=86400",
    });
    res.end(POLYFILL_JS);
    return;
  }

  if (ruta === "/__login") {
    if (req.method === "POST") {
      await manejarLogin(req, res);
      return;
    }
    res.writeHead(303, { location: "/" });
    res.end();
    return;
  }

  if (ruta === "/__logout") {
    res.writeHead(303, {
      "set-cookie": `${COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`,
      location: "/",
    });
    res.end();
    return;
  }

  if (!cookieValida(req)) {
    if (req.method === "GET" || req.method === "HEAD") {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "x-frame-options": "DENY",
      });
      res.end(paginaLogin("", req.url && req.url !== "/" ? req.url : "/"));
    } else {
      res.writeHead(401, {
        "content-type": "application/json; charset=utf-8",
      });
      res.end(JSON.stringify({ error: "Clave requerida" }));
    }
    return;
  }

  reenviar(req, res);
});

servidor.on("upgrade", (req, socket, head) => {
  if (!cookieValida(req)) {
    socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
    return;
  }
  reenviarWebSocket(req, socket, head);
});

servidor.on("error", (err) => {
  if (err.code === "EADDRINUSE") {
    console.error(
      `\nEl puerto ${PUERTO} ya esta ocupado. Cambia "puerto" en config.json o cierra el otro programa.`,
    );
  } else {
    console.error("\nError del conector:", err.message);
  }
  process.exit(1);
});

servidor.listen(PUERTO, "0.0.0.0", () => {
  const ips = ipsLocales();
  console.log("");
  console.log("==============================================");
  console.log("  AntiGem PC Connector iniciado");
  console.log("==============================================");
  console.log("");
  if (ips.length === 0) {
    console.log("  No se detecto una red Wi-Fi. Conecta el telefono a la Wi-Fi.");
  } else {
    for (const { nombre, ip } of ips) {
      console.log(`  En el PC abre:  http://${ip}:${PUERTO}`);
      console.log(`  (interfaz ${nombre})`);
      console.log("");
    }
  }
  console.log(`  Clave de acceso:  ${CLAVE}`);
  console.log("");
  console.log("  Deja AntiGem abierto. Para apagar: bash detener.sh");
  console.log("==============================================");
  console.log("");
});

// Al cerrar, terminar limpio.
for (const senal of ["SIGINT", "SIGTERM"]) {
  process.on(senal, () => {
    console.log("\nConector detenido.");
    servidor.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000).unref();
  });
}
