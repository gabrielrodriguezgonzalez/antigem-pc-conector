#!/usr/bin/env node
/*
 * Relay de modelos de AntiGem (v2).
 *
 * OpenCode (dentro del telefono) puede usar este relay como proxy HTTPS. El
 * relay reenvia cada peticion al proxy del PC, que sale a Internet por su VPN.
 * Si el PC no esta disponible, conecta directo para no dejar al agente sin
 * salida.
 *
 * Escucha SOLO en 127.0.0.1:8899. La configuracion esta en relay-modelos.json
 * y se relee sola: no hace falta reiniciar nada.
 *
 * Uso: node relay-modelos.mjs
 */

import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const CONFIG = path.join(DIR, "relay-modelos.json");
const LOG = path.join(DIR, "relay-modelos.log");

const PUERTO_LOCAL = 8899;
const ESPERA_PC = 4000; // ms para intentar el PC antes de ir directo
const ESPERA_CONEXION = 8000;
// Kill switch automatico del modo PC: tras varios fallos seguidos se apaga
// solo y el relay queda en directo. Asi el PC no bloquea las peticiones.
const MAX_FALLOS_PC = 3;

process.on("uncaughtException", (e) => {
  log(`ERROR no controlado: ${e && e.stack ? e.stack : e}`);
  process.exit(1);
});
process.on("unhandledRejection", (e) => {
  log(`PROMESA rechazada: ${e instanceof Error ? e.message : e}`);
});

/* ------------------------------------------------------------------ */
/* Configuracion                                                       */
/* ------------------------------------------------------------------ */

let cache = { cuando: 0, mtime: 0, datos: null };
let pcCaidoHasta = 0; // evita esperar al PC en cada peticion si esta apagado
let fallosPc = 0; // fallos seguidos hablando con el proxy del PC

/**
 * Kill switch automatico: apaga el modo PC y deja el relay en directo.
 * Se escribe en relay-modelos.json para que se vea tambien desde el panel,
 * desde estado-vpn.sh y para que un reinicio no vuelva a activarlo.
 */
function desactivarPc(motivo) {
  const cuando = new Date().toISOString();
  try {
    const actual = JSON.parse(fs.readFileSync(CONFIG, "utf8"));
    actual.activo = false;
    delete actual.manual;
    actual.autocorte = { cuando, motivo };
    fs.writeFileSync(CONFIG + ".tmp", JSON.stringify(actual, null, 2) + "\n");
    fs.renameSync(CONFIG + ".tmp", CONFIG);
    cache = { cuando: 0, mtime: 0, datos: null };
  } catch (e) {
    log(`AUTOCORTE no pudo escribir la configuracion: ${e.message}`);
  }
  fallosPc = 0;
  pcCaidoHasta = 0;
  log(`AUTOCORTE modo directo: ${motivo}`);
}

function config() {
  let st;
  try {
    st = fs.statSync(CONFIG);
  } catch {
    return { activo: false, pc: "", clave: "", autocorte: "", manual: "" };
  }
  if (cache.mtime === st.mtimeMs && Date.now() - cache.cuando < 1000) {
    return cache.datos;
  }
  const describir = (valor) =>
    valor && typeof valor === "object"
      ? String(valor.motivo || "") +
        (valor.cuando ? ` (${valor.cuando})` : "")
      : "";
  let datos = { activo: false, pc: "", clave: "", autocorte: "", manual: "" };
  try {
    const leido = JSON.parse(fs.readFileSync(CONFIG, "utf8"));
    datos = {
      activo: Boolean(leido.activo),
      pc: String(leido.pc || "").replace(/\/+$/, ""),
      clave: String(leido.clave || ""),
      autocorte: describir(leido.autocorte),
      manual: describir(leido.manual),
    };
  } catch {}
  cache = { cuando: Date.now(), mtime: st.mtimeMs, datos };
  return datos;
}

function partirPc(texto) {
  try {
    const u = new URL(texto);
    return { host: u.hostname, puerto: Number(u.port || 80) };
  } catch {
    return null;
  }
}

function basic(clave) {
  return `Basic ${Buffer.from(`antigem:${clave}`, "utf8").toString("base64")}`;
}

/* ------------------------------------------------------------------ */
/* Registro                                                            */
/* ------------------------------------------------------------------ */

function log(linea) {
  const texto = `${new Date().toISOString()} ${linea}\n`;
  try {
    const st = fs.statSync(LOG);
    if (st.size > 512 * 1024) {
      try {
        fs.renameSync(LOG, `${LOG}.1`);
      } catch {}
    }
  } catch {}
  try {
    fs.appendFileSync(LOG, texto);
  } catch {}
}

/* ------------------------------------------------------------------ */
/* Sockets                                                             */
/* ------------------------------------------------------------------ */

function separar(destino) {
  if (destino.startsWith("[")) {
    const i = destino.indexOf("]");
    const host = destino.slice(1, i);
    const resto = destino.slice(i + 1);
    return { host, puerto: Number(resto.replace(/^:/, "") || 443) };
  }
  const i = destino.lastIndexOf(":");
  if (i < 0) return { host: destino, puerto: 443 };
  return { host: destino.slice(0, i), puerto: Number(destino.slice(i + 1)) };
}

function conectar(host, puerto, ms = ESPERA_CONEXION) {
  return new Promise((resolve, reject) => {
    const s = net.connect({ host, port: puerto });
    s.setNoDelay(true);
    const t = setTimeout(() => {
      s.destroy();
      reject(new Error("tiempo agotado"));
    }, ms);
    s.once("connect", () => {
      clearTimeout(t);
      resolve(s);
    });
    s.once("error", (e) => {
      clearTimeout(t);
      s.destroy();
      reject(e);
    });
  });
}

/**
 * Abre un tunel CONNECT a traves del proxy del PC.
 * Devuelve el socket ya conectado al destino real.
 */
function tunelPorPc(cfg, host, puerto) {
  return new Promise((resolve, reject) => {
    const pc = partirPc(cfg.pc);
    if (!pc || !pc.host) return reject(new Error("PC sin configurar"));

    const s = net.connect({ host: pc.host, port: pc.puerto });
    s.setNoDelay(true);
    let recibido = Buffer.alloc(0);
    let listo = false;
    const temporizador = setTimeout(() => {
      s.destroy();
      reject(new Error("PC sin respuesta"));
    }, ESPERA_PC);

    const fallar = (e) => {
      if (listo) return;
      listo = true;
      clearTimeout(temporizador);
      s.destroy();
      reject(e instanceof Error ? e : new Error(String(e)));
    };

    s.on("error", fallar);
    s.on("connect", () => {
      const cabeceras = [
        `CONNECT ${host}:${puerto} HTTP/1.1`,
        `Host: ${host}:${puerto}`,
      ];
      if (cfg.clave) cabeceras.push(`Proxy-Authorization: ${basic(cfg.clave)}`);
      s.write(cabeceras.join("\r\n") + "\r\n\r\n");
    });

    s.on("data", (trozo) => {
      if (listo) return;
      recibido = Buffer.concat([recibido, trozo]);
      const fin = recibido.indexOf("\r\n\r\n");
      if (fin < 0) {
        if (recibido.length > 16 * 1024) fallar(new Error("respuesta invalida"));
        return;
      }
      const linea = recibido.slice(0, fin).toString("latin1").split("\r\n")[0];
      if (!/^HTTP\/1\.[01] 200/.test(linea)) {
        return fallar(new Error(`el PC rechazo: ${linea}`));
      }
      listo = true;
      clearTimeout(temporizador);
      s.removeAllListeners("data");
      const sobrante = recibido.slice(fin + 4);
      s.pause();
      if (sobrante.length) s.unshift(sobrante);
      resolve(s);
    });
  });
}

/* ------------------------------------------------------------------ */
/* Servidor                                                            */
/* ------------------------------------------------------------------ */

const servidor = http.createServer((req, res) => {
  const cfg = config();

  if (req.url === "/__estado" || req.url === "/__estado/") {
    const pc = cfg.pc ? partirPc(cfg.pc) : null;
    const probar = pc
      ? conectar(pc.host, pc.puerto, 900).then(
          (s) => {
            s.destroy();
            return true;
          },
          () => false,
        )
      : Promise.resolve(false);
    probar.then((pcOk) => {
      const cuerpo = JSON.stringify({
        ok: true,
        activo: cfg.activo,
        pc: cfg.pc,
        pcOk,
        relay: PUERTO_LOCAL,
        autocorte: cfg.autocorte,
        manual: cfg.manual,
        fallosPcSeguidos: fallosPc,
      });
      res.writeHead(200, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end(cuerpo);
    });
    return;
  }

  // Peticion HTTP normal (no CONNECT). Se reenvia al PC si esta activo.
  const destino = (() => {
    try {
      return new URL(req.url);
    } catch {
      return null;
    }
  })();

  const irDirecto = () => {
    if (!destino) {
      res.writeHead(400).end("Peticion invalida");
      return;
    }
    if (res.headersSent || res.writableEnded) return;
    const peticion = http.request(
      {
        host: destino.hostname,
        port: destino.port || 80,
        path: destino.pathname + destino.search,
        method: req.method,
        headers: limpiarCabeceras(req.headers),
      },
      (respuesta) => {
        res.writeHead(respuesta.statusCode || 502, respuesta.headers);
        respuesta.pipe(res);
      },
    );
    peticion.on("error", () => {
      if (!res.headersSent) res.writeHead(502);
      res.end("Sin conexion");
    });
    req.pipe(peticion);
  };

  if (!cfg.activo || !cfg.pc) return irDirecto();
  const pc = partirPc(cfg.pc);
  if (!pc) return irDirecto();

  const cabeceras = limpiarCabeceras(req.headers);
  if (cfg.clave) cabeceras["proxy-authorization"] = basic(cfg.clave);

  const peticion = http.request(
    {
      host: pc.host,
      port: pc.puerto,
      path: req.url,
      method: req.method,
      headers: cabeceras,
    },
    (respuesta) => {
      res.writeHead(respuesta.statusCode || 502, respuesta.headers);
      respuesta.pipe(res);
    },
  );
  peticion.setTimeout(ESPERA_PC, () => {
    peticion.destroy(new Error("PC lento"));
  });
  peticion.on("error", () => irDirecto());
  req.pipe(peticion);
});

servidor.on("connect", async (req, socket, cabeza) => {
  socket.on("error", () => {});
  const { host, puerto } = separar(req.url);
  const cfg = config();

  let arriba = null;
  let modo = "directo";

  if (cfg.activo && cfg.pc) {
    if (Date.now() >= pcCaidoHasta) {
      try {
        arriba = await tunelPorPc(cfg, host, puerto);
        modo = "pc";
        fallosPc = 0;
      } catch (e) {
        pcCaidoHasta = Date.now() + 30 * 1000;
        fallosPc += 1;
        log(
          `PC no disponible (${e.message}); voy directo a ${host}:${puerto} ` +
            `[fallo ${fallosPc}/${MAX_FALLOS_PC}]`,
        );
        arriba = null;
        if (fallosPc >= MAX_FALLOS_PC) {
          desactivarPc(`${fallosPc} fallos seguidos con el PC: ${e.message}`);
        }
      }
    } else {
      // El PC sigue marcado como caido: no se espera otra vez, pero cuenta
      // como fallo para que el autocorte no tarde una eternidad.
      fallosPc += 1;
      if (fallosPc >= MAX_FALLOS_PC) {
        desactivarPc(`${fallosPc} intentos seguidos sin el PC`);
      }
    }
  }

  if (!arriba) {
    try {
      arriba = await conectar(host, puerto);
    } catch (e) {
      log(`ERROR no puedo conectar a ${host}:${puerto}: ${e.message}`);
      socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
      return;
    }
  }

  log(`CONNECT ${host}:${puerto} via ${modo}`);

  try {
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
  } catch {}
  if (cabeza && cabeza.length) arriba.write(cabeza);
  arriba.on("error", () => socket.destroy());
  socket.on("close", () => arriba.destroy());
  arriba.pipe(socket);
  socket.pipe(arriba);
});

servidor.on("clientError", (err, socket) => {
  try {
    socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
  } catch {}
});

// Limites del relay: nada de conexiones que se quedan enviando cabeceras.
servidor.requestTimeout = 120_000;
servidor.headersTimeout = 30_000;
servidor.keepAliveTimeout = 10_000;

function limpiarCabeceras(cabeceras) {
  const salida = { ...cabeceras };
  delete salida["proxy-connection"];
  delete salida["proxy-authorization"];
  delete salida.connection;
  for (const k of Object.keys(salida)) {
    if (k.toLowerCase().startsWith("proxy-")) delete salida[k];
  }
  return salida;
}

servidor.on("error", (e) => {
  if (e.code === "EADDRINUSE") {
    // Ya hay otro relay: no es un error.
    process.exit(0);
  }
  console.error(`Relay: ${e.message}`);
  process.exit(1);
});

servidor.listen(PUERTO_LOCAL, "127.0.0.1", () => {
  console.log(`Relay de modelos escuchando en http://127.0.0.1:${PUERTO_LOCAL}`);
  const cfg = config();
  console.log(
    cfg.pc
      ? `Modo PC: ${cfg.pc} (${cfg.activo ? "activo" : "desactivado, va directo"})`
      : "Sin PC configurado: todas las peticiones van directas.",
  );
  if (cfg.autocorte) {
    console.log(`Aviso: el modo PC se desactivo solo: ${cfg.autocorte}`);
  } else if (cfg.manual) {
    console.log(`Modo PC desactivado a mano: ${cfg.manual}`);
  }
});

for (const senal of ["SIGTERM", "SIGINT"]) {
  process.on(senal, () => {
    servidor.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 800);
  });
}
