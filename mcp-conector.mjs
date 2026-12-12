#!/usr/bin/env node
/*
 * Servidor MCP del conector de AntiGem (telefono).
 *
 * AntiGem lo arranca solo al abrir la app (esta en mcp_servers.json), y al
 * empezar:
 *   1. levanta el conector (127.0.0.1:PUERTO) si no estaba;
 *   2. levanta el relay de modelos (127.0.0.1:8898) si no estaba.
 *
 * Asi no hay que abrir el terminal ni ejecutar nada a mano.
 *
 * Herramientas que ofrece al agente:
 *   conector_estado    estado del conector, del relay y del modo proxy
 *   conector_iniciar   arranca el conector (iniciar.sh)
 *   conector_detener   lo para (detener.sh)
 *   probar_modelo      pide una respuesta minima al modelo
 *   usar_proxy         activa los modelos por la VPN del PC: ip, puerto, clave
 *
 * Habla MCP por stdin/stdout. Los mensajes de log van a mcp-conector.log;
 * stdout queda solo para el protocolo.
 */

import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { spawn, execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { VERSION } from "./version.mjs";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const LOG = path.join(DIR, "mcp-conector.log");
const NODE = process.execPath;
// AntiGem arranca este servidor sin el PATH del terminal: se usa la ruta
// completa de bash para que iniciar.sh siempre se encuentre.
const BASH = fs.existsSync("/data/user/0/ai.antigem/files/usr/bin/bash")
  ? "/data/user/0/ai.antigem/files/usr/bin/bash"
  : "bash";

function log(texto) {
  try {
    fs.appendFileSync(LOG, "[" + new Date().toISOString() + "] " + texto + "\n");
  } catch { }
}

function leerConfig() {
  try {
    return JSON.parse(fs.readFileSync(path.join(DIR, "config.json"), "utf8"));
  } catch {
    return {};
  }
}

const CONFIG = leerConfig();
const PUERTO = Number(CONFIG.puerto) || 4096;
const PUERTO_RELAY = 8898;

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

function pedirJson(url, ms = 1500) {
  return new Promise((listo) => {
    let hecho = false;
    const fin = (valor) => {
      if (hecho) return;
      hecho = true;
      listo(valor);
    };
    try {
      const peticion = http.get(url, { timeout: ms }, (respuesta) => {
        let datos = "";
        respuesta.setEncoding("utf8");
        respuesta.on("data", (trozo) => (datos += trozo));
        respuesta.on("end", () => {
          try { fin(JSON.parse(datos)); } catch { fin(null); }
        });
      });
      peticion.on("timeout", () => { peticion.destroy(); fin(null); });
      peticion.on("error", () => fin(null));
    } catch {
      fin(null);
    }
  });
}

function dormir(ms) {
  return new Promise((listo) => setTimeout(listo, ms));
}

function correr(script, argumentos = [], ms = 180000) {
  return new Promise((listo) => {
    execFile(
      BASH,
      [path.join(DIR, script), ...argumentos],
      { timeout: ms, cwd: DIR, maxBuffer: 16 * 1024 * 1024 },
      (error, salida, errores) => {
        listo({
          ok: !error,
          codigo: error ? (typeof error.code === "number" ? error.code : 1) : 0,
          texto: String(salida || "") + String(errores || ""),
        });
      }
    );
  });
}

/* ------------------------------------------------------------------ */
/* Arranque automatico                                                 */
/* ------------------------------------------------------------------ */

async function asegurarConector() {
  const salud = await pedirJson(`http://127.0.0.1:${PUERTO}/__health`, 800);
  if (salud && salud.conector) {
    log("conector ya activo");
    return;
  }
  log("arrancando conector");
  try {
    const hijo = spawn(BASH, [path.join(DIR, "iniciar.sh")], {
      cwd: DIR,
      detached: true,
      stdio: "ignore",
    });
    hijo.unref();
  } catch (e) {
    log("no se pudo arrancar: " + e.message);
    return;
  }
  for (let i = 0; i < 50; i++) {
    await dormir(400);
    const otra = await pedirJson(`http://127.0.0.1:${PUERTO}/__health`, 700);
    if (otra && otra.conector) {
      log("conector activo");
      return;
    }
  }
  log("el conector no respondio a tiempo");
}

async function asegurarRelay() {
  const estado = await pedirJson(`http://127.0.0.1:${PUERTO_RELAY}/__estado`, 800);
  if (estado && estado.ok) {
    log("relay ya activo");
    return;
  }
  log("arrancando relay de modelos");
  try {
    const hijo = spawn(NODE, [path.join(DIR, "proxy-modelos.mjs")], {
      cwd: DIR,
      detached: true,
      stdio: "ignore",
    });
    hijo.unref();
  } catch (e) {
    log("no se pudo arrancar el relay: " + e.message);
  }
}

function arrancarTodo() {
  asegurarConector()
    .then(asegurarRelay)
    .catch((e) => log("error al arrancar: " + e.message));
  vigilarRelay();
  vigilarConector();
}

/*
 * El relay es la salida a Internet del agente (HTTP(S)_PROXY apunta a el):
 * si se cae, toda peticion falla con "no tiene acceso a la URL". El
 * vigilante lo levanta otra vez.
 */
function vigilarRelay() {
  const temporizador = setInterval(async () => {
    const estado = await pedirJson(`http://127.0.0.1:${PUERTO_RELAY}/__estado`, 1200);
    if (estado && estado.ok) return;
    log("vigilante: el relay no responde; lo reinicio");
    await asegurarRelay();
  }, 15000);
  if (typeof temporizador.unref === "function") temporizador.unref();
}

/*
 * Mantiene el conector vivo mientras AntiGem este abierto (este proceso MCP
 * corre dentro de AntiGem). No lo reinicia si el usuario lo paro a mano
 * (detener.sh / kill switch): en ese caso existe .detenido-manual.
 */
function vigilarConector() {
  const temporizador = setInterval(async () => {
    const salud = await pedirJson(`http://127.0.0.1:${PUERTO}/__health`, 1200);
    if (salud && salud.conector) return;
    if (fs.existsSync(path.join(DIR, ".detenido-manual"))) return;
    log("vigilante: el conector no responde; lo reinicio");
    await asegurarConector();
  }, 15000);
  if (typeof temporizador.unref === "function") temporizador.unref();
}

/* ------------------------------------------------------------------ */
/* Herramientas                                                        */
/* ------------------------------------------------------------------ */

const HERRAMIENTAS = [
  {
    name: "conector_estado",
    description:
      "Estado del conector del telefono y del relay de modelos: si responden, " +
      "la IP del telefono, la clave de acceso y si los modelos van por la VPN del PC.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "conector_iniciar",
    description: "Arranca el conector del telefono si no estaba corriendo.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "conector_detener",
    description:
      "Para el conector del telefono (el puerto 4096). El relay de modelos " +
      "sigue vivo en modo directo para no dejar al agente sin Internet.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "diagnostico",
    description:
      "Revisa relay, entorno, perfil, proceso del agente, salida directa y " +
      "proxy del PC; devuelve un informe con veredicto. Usalo cuando aparezca " +
      "«esta PC no tiene acceso a la URL» o las peticiones fallen.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "modelos_directos",
    description:
      "Deja los modelos en directo (sin el proxy del PC) y asegura el relay. " +
      "Cambio inmediato, sin reiniciar AntiGem.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "kill_switch",
    description:
      "Corta el conector, pasa los modelos a directo y quita el proxy de " +
      "~/.zprofile. El relay queda vivo para que el AntiGem actual no pierda " +
      "la conexion. Usalo ante errores de conexion inesperados.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "probar_modelo",
    description:
      "Pide una respuesta minima al modelo para comprobar que funciona " +
      "(errores de pais incluidos).",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "usar_proxy",
    description:
      "Activa los modelos por la VPN del PC. Necesita la IP del PC en la red " +
      "local (por ejemplo 192.168.1.102) y, si la tiene, la clave del proxy.",
    inputSchema: {
      type: "object",
      properties: {
        ip: { type: "string", description: "IP del PC en la red local." },
        puerto: { type: "number", description: "Puerto del proxy del PC (8888)." },
        clave: { type: "string", description: "Clave del proxy del PC, si tiene." },
      },
      required: ["ip"],
    },
  },
];

async function ejecutar(nombre, argumentos) {
  if (nombre === "conector_estado") {
    const [salud, relay] = await Promise.all([
      pedirJson(`http://127.0.0.1:${PUERTO}/__health`, 1500),
      pedirJson(`http://127.0.0.1:${PUERTO_RELAY}/__estado`, 1500),
    ]);
    return JSON.stringify(
      {
        conector: salud || "sin respuesta",
        relay: relay || "sin respuesta",
        puerto: PUERTO,
      },
      null,
      2
    );
  }

  if (nombre === "conector_iniciar") {
    const r = await correr("iniciar.sh");
    return r.texto.trim() || "Hecho.";
  }

  if (nombre === "conector_detener") {
    const r = await correr("detener.sh");
    return r.texto.trim() || "Hecho.";
  }

  if (nombre === "diagnostico") {
    const r = await correr("diagnostico.sh", [], 60000);
    return r.texto.trim() || "Sin salida.";
  }

  if (nombre === "modelos_directos") {
    const r = await correr("quitar-proxy.sh");
    return r.texto.trim() || "Hecho.";
  }

  if (nombre === "kill_switch") {
    const r = await correr("kill-switch.sh", [], 60000);
    return r.texto.trim() || "Hecho.";
  }

  if (nombre === "probar_modelo") {
    const r = await correr("probar-modelo.sh");
    return r.texto.trim() || "Sin salida.";
  }

  if (nombre === "usar_proxy") {
    const ip = String((argumentos || {}).ip || "").trim();
    if (!ip) return "Falta la IP del PC.";
    const puerto = Number((argumentos || {}).puerto) || 8888;
    const clave = String((argumentos || {}).clave || "").trim();
    const lista = [ip, String(puerto)];
    if (clave) lista.push(clave);
    const r = await correr("usar-proxy.sh", lista);
    return r.texto.trim() || "Hecho.";
  }

  return "Herramienta desconocida: " + nombre;
}

/* ------------------------------------------------------------------ */
/* Protocolo MCP (stdio, un JSON por linea)                            */
/* ------------------------------------------------------------------ */

function responder(mensaje) {
  try {
    process.stdout.write(JSON.stringify(mensaje) + "\n");
  } catch { }
}

async function atender(linea) {
  let peticion;
  try {
    peticion = JSON.parse(linea);
  } catch {
    return;
  }
  if (!peticion || typeof peticion.method !== "string") return;

  const id = peticion.id;
  const params = peticion.params || {};

  if (peticion.method === "initialize") {
    responder({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: params.protocolVersion || "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "antigem-pc-conector", version: VERSION },
      },
    });
    return;
  }

  if (peticion.method === "notifications/initialized") return;

  if (peticion.method === "ping") {
    if (id !== undefined) responder({ jsonrpc: "2.0", id, result: {} });
    return;
  }

  if (peticion.method === "tools/list") {
    responder({ jsonrpc: "2.0", id, result: { tools: HERRAMIENTAS } });
    return;
  }

  if (peticion.method === "tools/call") {
    const nombre = params.name;
    try {
      const texto = await ejecutar(nombre, params.arguments || {});
      responder({
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: texto }], isError: false },
      });
    } catch (e) {
      responder({
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: String(e.message) }], isError: true },
      });
    }
    return;
  }

  if (id !== undefined) {
    responder({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: "Metodo no soportado: " + peticion.method },
    });
  }
}

let pendiente = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (trozo) => {
  pendiente += trozo;
  let corte;
  while ((corte = pendiente.indexOf("\n")) >= 0) {
    const linea = pendiente.slice(0, corte).trim();
    pendiente = pendiente.slice(corte + 1);
    if (linea) atender(linea);
  }
});
process.stdin.on("end", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));
process.on("SIGINT", () => process.exit(0));

log("servidor MCP iniciado (pid " + process.pid + ")");
arrancarTodo();
