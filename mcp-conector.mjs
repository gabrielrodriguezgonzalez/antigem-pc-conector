#!/usr/bin/env node
/**
 * Servidor MCP del AntiGem PC Connector v2.
 *
 * AntiGem lo arranca al abrir la app (registrado con instalar-mcp.sh). Al
 * empezar levanta el conector si no estaba, sin duplicar supervisores:
 * iniciar.sh se encarga de todo (un solo vigilar.sh + un solo server.mjs).
 *
 * Herramientas:
 *   conector_estado_v2    estado del conector, IP y puerto
 *   conector_iniciar_v2   lo arranca (o confirma que ya esta)
 *   conector_detener_v2   lo detiene hasta el proximo inicio manual
 *   diagnostico_v2        informe de conector, relay, proxy del PC y red
 *   kill_switch_v2        corta el conector y deja los modelos en directo
 *   vpn_activar_v2        activa modelos por la VPN del PC (opt-in)
 *   vpn_desactivar_v2     vuelve a los modelos directos
 *   vpn_estado_v2         estado del modo VPN
 *
 * Habla MCP por stdin/stdout (un JSON por linea). Los mensajes de log van a
 * mcp-conector.log: stdout queda limpio para el protocolo.
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const VERSION = "2.0.0";
const DIR = path.dirname(fileURLToPath(import.meta.url));
const LOG = path.join(DIR, "mcp-conector.log");
const STOP = path.join(DIR, ".detenido");
const PIDFILE = path.join(DIR, "pc-conector.pid");
const LOCKFILE = path.join(DIR, ".vigilante.pid");

const BASH = fs.existsSync("/data/user/0/ai.antigem/files/usr/bin/bash")
  ? "/data/user/0/ai.antigem/files/usr/bin/bash"
  : "bash";

function log(texto) {
  try {
    fs.appendFileSync(LOG, `[${new Date().toISOString()}] ${texto}\n`);
  } catch {}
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

function dormir(ms) {
  return new Promise((listo) => setTimeout(listo, ms));
}

function pedirJson(url, ms = 2000) {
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
          try {
            fin(JSON.parse(datos));
          } catch {
            fin(null);
          }
        });
      });
      peticion.on("timeout", () => {
        peticion.destroy();
        fin(null);
      });
      peticion.on("error", () => fin(null));
    } catch {
      fin(null);
    }
  });
}

function correr(script, argumentos = [], ms = 60000) {
  return new Promise((listo) => {
    execFile(
      BASH,
      [path.join(DIR, script), ...argumentos],
      { timeout: ms, cwd: DIR, maxBuffer: 4 * 1024 * 1024 },
      (error, salida, errores) => {
        listo({
          ok: !error,
          texto: `${salida || ""}${errores || ""}`.trim(),
        });
      },
    );
  });
}

function pidVivo(archivo) {
  try {
    const pid = Number(fs.readFileSync(archivo, "utf8").trim());
    if (!pid) return 0;
    process.kill(pid, 0);
    return pid;
  } catch {
    return 0;
  }
}

function estadoTexto(salud) {
  const partes = [];
  const detenido = fs.existsSync(STOP);
  partes.push(`Conector: ${salud?.conector ? "activo" : "sin respuesta"}`);
  if (salud) {
    partes.push(`OpenCode: ${salud.opencode ? "activo" : "no detectado"}`);
    partes.push(`Puerto: ${salud.puerto || PUERTO}`);
    const ips = (salud.ips || []).filter((x) => x.tipo === "red");
    if (ips.length) {
      partes.push(`PC: ${ips.map((x) => `http://${x.ip}:${salud.puerto || PUERTO}`).join(" · ")}`);
    }
  }
  partes.push(`Supervisor: ${pidVivo(LOCKFILE) ? "activo" : "no"}`);
  partes.push(`Servidor: ${pidVivo(PIDFILE) ? "activo" : "no"}`);
  partes.push(`Parada manual: ${detenido ? "si (no arranca solo)" : "no"}`);
  return partes.join("\n");
}

/* ------------------------------------------------------------------ */
/* Arranque automatico al abrir AntiGem                                */
/* ------------------------------------------------------------------ */

async function arrancarAlInicio() {
  if (fs.existsSync(STOP)) {
    log("Parada manual activa: no arranco solo.");
    return;
  }
  const salud = await pedirJson(`http://127.0.0.1:${PUERTO}/__health`, 1000);
  if (salud?.conector) {
    log(`Conector ya activo en el puerto ${PUERTO}.`);
    return;
  }
  log("Arrancando conector al inicio de AntiGem...");
  const r = await correr("iniciar.sh", [], 60000);
  log(`iniciar.sh: ${r.ok ? "ok" : "fallo"}\n${r.texto}`);
}

/* ------------------------------------------------------------------ */
/* Herramientas MCP                                                    */
/* ------------------------------------------------------------------ */

const HERRAMIENTAS = [
  {
    name: "conector_estado_v2",
    description:
      "Estado del AntiGem PC Connector: activo, puerto, IP para el PC, OpenCode y supervisores.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "conector_iniciar_v2",
    description: "Arranca el conector del telefono si no estaba corriendo.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "conector_detener_v2",
    description:
      "Detiene el conector hasta que se vuelva a iniciar a mano o se abra AntiGem de nuevo.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "diagnostico_v2",
    description:
      "Revisa conector, relay, proxy del PC, entorno y salida a Internet. Devuelve un veredicto y acciones.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "kill_switch_v2",
    description:
      "Corta el conector y deja los modelos en directo. El relay sigue vivo para no dejar sin Internet al agente actual. No toca ~/.zprofile.",
    inputSchema: {
      type: "object",
      properties: {
        directo: {
          type: "boolean",
          description:
            "Si es true, solo pasa los modelos a directo y no detiene el conector.",
        },
        relay: {
          type: "boolean",
          description:
            "Si es true, detiene tambien el relay (solo si vas a reiniciar AntiGem).",
        },
      },
    },
  },
  {
    name: "vpn_activar_v2",
    description:
      "Activa el modo modelos por la VPN del PC. Requiere la IP del PC y, si aplica, el puerto (8888 por defecto). No modifica ~/.zprofile.",
    inputSchema: {
      type: "object",
      properties: {
        ip: {
          type: "string",
          description: "IP del PC en la red local, por ejemplo 192.168.1.100.",
        },
        puerto: {
          type: "string",
          description: "Puerto del proxy del PC (por defecto 8888).",
        },
        clave: {
          type: "string",
          description: "Clave del proxy del PC, si usa autenticacion.",
        },
      },
      required: ["ip"],
    },
  },
  {
    name: "vpn_desactivar_v2",
    description:
      "Desactiva el modo modelos por la VPN del PC. El relay sigue vivo en directo salvo que pidas --todo.",
    inputSchema: {
      type: "object",
      properties: {
        todo: {
          type: "boolean",
          description: "Si es true, para tambien el relay.",
        },
      },
    },
  },
  {
    name: "vpn_estado_v2",
    description:
      "Muestra la configuracion del modo VPN, si el relay responde y si esta sesion tiene proxy.",
    inputSchema: { type: "object", properties: {} },
  },
];

async function ejecutar(nombre, argumentos = {}) {
  if (nombre === "conector_estado_v2") {
    const salud = await pedirJson(`http://127.0.0.1:${PUERTO}/__health`, 2000);
    return estadoTexto(salud);
  }

  if (nombre === "conector_iniciar_v2") {
    const r = await correr("iniciar.sh", [], 60000);
    await dormir(300);
    const salud = await pedirJson(`http://127.0.0.1:${PUERTO}/__health`, 2000);
    return `${r.texto}\n\n${estadoTexto(salud)}`.trim();
  }

  if (nombre === "conector_detener_v2") {
    const r = await correr("detener.sh", [], 30000);
    return `${r.texto || "Conector detenido."}\n\nNo se reiniciara solo hasta ejecutar iniciar.sh.`.trim();
  }

  if (nombre === "diagnostico_v2") {
    const r = await correr("diagnostico.sh", [], 60000);
    return (r.texto || "Sin salida.").trim();
  }

  if (nombre === "kill_switch_v2") {
    const args = [];
    if (argumentos.directo) args.push("--directo");
    if (argumentos.relay) args.push("--relay");
    const r = await correr("kill-switch.sh", args, 60000);
    return (r.texto || "Kill switch ejecutado.").trim();
  }

  if (nombre === "vpn_activar_v2") {
    const ip = String(argumentos.ip || "").trim();
    if (!ip) return "Falta la IP del PC.";
    const args = [ip];
    if (argumentos.puerto) args.push(String(argumentos.puerto));
    if (argumentos.clave) {
      if (!argumentos.puerto) args.push("8888");
      args.push(String(argumentos.clave));
    }
    const r = await correr("usar-vpn-pc.sh", args, 60000);
    return (r.texto || "Modo VPN activado.").trim();
  }

  if (nombre === "vpn_desactivar_v2") {
    const args = argumentos.todo ? ["--todo"] : [];
    const r = await correr("quitar-vpn-pc.sh", args, 60000);
    return (r.texto || "Modo VPN desactivado.").trim();
  }

  if (nombre === "vpn_estado_v2") {
    const r = await correr("estado-vpn.sh", [], 30000);
    return (r.texto || "Sin salida.").trim();
  }

  return `Herramienta desconocida: ${nombre}`;
}

/* ------------------------------------------------------------------ */
/* Protocolo MCP (stdio, un JSON por linea)                            */
/* ------------------------------------------------------------------ */

function responder(mensaje) {
  try {
    process.stdout.write(JSON.stringify(mensaje) + "\n");
  } catch {}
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
        serverInfo: { name: "antigem-pc-conector-v2", version: VERSION },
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
    try {
      const texto = await ejecutar(params.name, params.arguments || {});
      responder({
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: texto }], isError: false },
      });
    } catch (err) {
      responder({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: String(err.message) }],
          isError: true,
        },
      });
    }
    return;
  }

  if (id !== undefined) {
    responder({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Metodo no soportado: ${peticion.method}` },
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
    if (linea) atender(linea).catch((err) => log("Error: " + err.message));
  }
});
process.stdin.on("end", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));
process.on("SIGINT", () => process.exit(0));

// Arrancar sin bloquear el handshake MCP.
setTimeout(() => {
  arrancarAlInicio().catch((err) => log("Error al arrancar: " + err.message));
}, 100);
