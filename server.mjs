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
 * - Pregunta en que carpeta del telefono se van a crear los archivos.
 * - Reenvia HTTP y WebSocket al OpenCode real, anadiendo su autenticacion.
 */

import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { VERSION } from "./version.mjs";
import { rutaSegura, relativa } from "./lib/rutas.mjs";
import {
  MAX_TAMANO_TEXTO,
  MAX_TAMANO_SYNC,
  hashArchivo,
  listarArbol,
} from "./lib/arbol.mjs";
import {
  comprobarSistema,
  colaArchivo,
  quitarBloqueProxy as quitarBloquePerfil,
} from "./lib/diagnostico.mjs";

const ejecutar = promisify(execFile);
const BASH = fs.existsSync("/data/user/0/ai.antigem/files/usr/bin/bash")
  ? "/data/user/0/ai.antigem/files/usr/bin/bash"
  : "bash";

// El vigilante (vigilar.sh) reinicia el conector si termina. Estos avisos
// dejan el motivo en pc-conector.log antes de salir.
process.on("uncaughtException", (err) => {
  console.error(`[${new Date().toISOString()}] Error no controlado:`, err);
  process.exit(1);
});
process.on("unhandledRejection", (err) => {
  console.error(`[${new Date().toISOString()}] Promesa rechazada:`, err);
});

const DIR = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.join(DIR, "ui");
const CONFIG_PATH = process.env.AG_CONFIG || path.join(DIR, "config.json");
const COOKIE_NAME = "antigem_pc";
const DIR_COOKIE = "antigem_dir";
const COOKIE_MAX_AGE = 60 * 60 * 24 * 30; // 30 dias
const COOKIE_VALUE = "sesion-lan";
const MAX_CARPETAS = 10;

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

function carpetaExiste(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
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

  // Carpetas recordadas para elegir donde se crean los archivos.
  if (!Array.isArray(cfg.carpetas)) {
    cfg.carpetas = [];
    cambios = true;
  }
  const limpias = cfg.carpetas.filter(
    (c) => typeof c === "string" && c.startsWith("/") && carpetaExiste(c),
  );
  if (limpias.length !== cfg.carpetas.length) cambios = true;
  cfg.carpetas = [...new Set(limpias)].slice(0, MAX_CARPETAS);

  if (cfg.carpetas.length === 0) {
    for (const c of [
      "/storage/emulated/0/Download/AntiGem",
      "/storage/emulated/0/Download",
    ]) {
      if (carpetaExiste(c)) cfg.carpetas.push(c);
    }
    cambios = true;
  }

  // Repositorios de GitHub vinculados a carpetas del telefono.
  if (
    !cfg.repos ||
    typeof cfg.repos !== "object" ||
    Array.isArray(cfg.repos)
  ) {
    cfg.repos = {};
    cambios = true;
  }
  for (const [carpeta, repo] of Object.entries(cfg.repos)) {
    if (
      !carpeta.startsWith("/") ||
      !repo ||
      typeof repo !== "object" ||
      typeof repo.url !== "string"
    ) {
      delete cfg.repos[carpeta];
      cambios = true;
    }
  }

  if (typeof cfg.autoSync !== "boolean") {
    cfg.autoSync = true;
    cambios = true;
  }

  // Modelo con el que empiezan las sesiones creadas desde el PC.
  // Formato: "proveedor/modelo", por ejemplo "opencode/big-pickle".
  if (typeof cfg.modelo === "string") cfg.modelo = cfg.modelo.trim();
  if (!cfg.modelo || !/^[A-Za-z0-9_.-]+\/[^/\s]+$/.test(cfg.modelo)) {
    cfg.modelo = "opencode/big-pickle";
    cambios = true;
  }

  // Carpeta donde se crean los proyectos nuevos del PC.
  if (typeof cfg.proyectosRaiz !== "string" || !cfg.proyectosRaiz.startsWith("/")) {
    const base = "/storage/emulated/0/Download/AntiGem";
    cfg.proyectosRaiz = carpetaExiste(base)
      ? path.join(base, "Proyectos")
      : path.join("/storage/emulated/0/Download", "Proyectos");
    cambios = true;
  }

  if (cambios) {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + "\n", "utf8");
  }
  return cfg;
}

const config = cargarConfig();
const CLAVE = config.clave;
const PUERTO = Number(process.env.AG_PORT || config.puerto);

/** Modelo con el que empiezan las sesiones nuevas del PC. */
function modeloPorDefecto() {
  const texto = String(config.modelo || "opencode/big-pickle").trim();
  const corte = texto.indexOf("/");
  const providerID = corte > 0 ? texto.slice(0, corte) : "opencode";
  const id = corte > 0 ? texto.slice(corte + 1) : "big-pickle";
  return { id, providerID, variant: "default" };
}

function guardarConfig() {
  try {
    fs.writeFileSync(
      CONFIG_PATH,
      JSON.stringify(config, null, 2) + "\n",
      "utf8",
    );
  } catch (err) {
    console.error("No se pudo guardar config.json:", err.message);
  }
}

function recordarCarpeta(p) {
  const lista = config.carpetas.filter((c) => c !== p);
  lista.unshift(p);
  config.carpetas = lista.slice(0, MAX_CARPETAS);
  guardarConfig();
}

// Cookie = HMAC de la clave. Si se cambia la clave, las sesiones caducan.
const COOKIE_FIRMA = crypto
  .createHmac("sha256", CLAVE)
  .update(COOKIE_VALUE)
  .digest("hex");

function leerCookie(req, nombre) {
  const raw = req.headers.cookie || "";
  for (const parte of raw.split(";")) {
    const i = parte.indexOf("=");
    if (i < 0) continue;
    if (parte.slice(0, i).trim() !== nombre) continue;
    return parte.slice(i + 1).trim();
  }
  return null;
}

function cookieValida(req) {
  const valor = leerCookie(req, COOKIE_NAME);
  if (!valor) return false;
  const a = Buffer.from(valor);
  const b = Buffer.from(COOKIE_FIRMA);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function crearCookie(req) {
  // Si la pagina se abrio por HTTPS (no es el caso normal) no se puede marcar
  // Secure aqui porque el conector habla HTTP en la LAN.
  return `${COOKIE_NAME}=${COOKIE_FIRMA}; Path=/; Max-Age=${COOKIE_MAX_AGE}; HttpOnly; SameSite=Lax`;
}

function codificarCarpeta(p) {
  return Buffer.from(p, "utf8").toString("base64url");
}

function decodificarCarpeta(valor) {
  try {
    return Buffer.from(valor, "base64url").toString("utf8");
  } catch {
    return null;
  }
}

function crearCookieCarpeta(p) {
  // Sin Max-Age: es una cookie de sesion. Al cerrar el navegador se olvida y
  // la proxima vez vuelve a preguntar en que carpeta crear los archivos.
  return `${DIR_COOKIE}=${codificarCarpeta(p)}; Path=/; HttpOnly; SameSite=Lax`;
}

function borrarCookieCarpeta() {
  return `${DIR_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`;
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

/**
 * Peticion interna al OpenCode del telefono (no pasa por el navegador).
 * Sirve para registrar la carpeta elegida como proyecto antes de abrir la UI.
 */
function peticionInterna(metodo, ruta, cuerpo) {
  const target = objetivoActual();
  if (!target) return Promise.reject(new Error("OpenCode no disponible"));

  return new Promise((resolve, reject) => {
    const datos = cuerpo ? Buffer.from(JSON.stringify(cuerpo), "utf8") : null;
    const solicitud = http.request(
      {
        host: "127.0.0.1",
        port: target.puerto,
        method: metodo,
        path: ruta,
        headers: {
          authorization: credenciales(target),
          "content-type": "application/json",
          ...(datos ? { "content-length": datos.length } : {}),
        },
        timeout: 2000,
      },
      (respuesta) => {
        let texto = "";
        respuesta.setEncoding("utf8");
        respuesta.on("data", (t) => (texto += t));
        respuesta.on("end", () =>
          resolve({ status: respuesta.statusCode || 0, texto }),
        );
      },
    );
    solicitud.on("timeout", () =>
      solicitud.destroy(new Error("OpenCode no respondio a tiempo")),
    );
    solicitud.on("error", reject);
    solicitud.end(datos || undefined);
  });
}

/**
 * Crea y borra una sesion minima para que la carpeta quede registrada como
 * proyecto y aparezca en la pantalla de inicio de OpenCode.
 */
async function registrarProyecto(carpeta) {
  try {
    const creada = await peticionInterna("POST", "/api/session", {
      title: "Espacio de trabajo (PC)",
      location: { directory: carpeta },
    });
    if (creada.status < 200 || creada.status >= 300) return;
    const datos = JSON.parse(creada.texto);
    const id = datos && datos.data && datos.data.id;
    if (!id) return;
    await peticionInterna(
      "DELETE",
      `/api/session/${encodeURIComponent(id)}`,
    );
  } catch (err) {
    console.error("No se pudo registrar la carpeta:", err.message);
  }
}

// ---------------------------------------------------------------------------
// Carpetas de trabajo (donde se crean los archivos)
// ---------------------------------------------------------------------------

function raicesPermitidas() {
  const lista = [
    "/storage/emulated/0",
    os.homedir(),
    process.env.TMPDIR || "/data/user/0/ai.antigem/files/usr/tmp",
  ];
  const reales = [];
  for (const r of lista) {
    try {
      reales.push(fs.realpathSync(r));
    } catch {
      // Si la raiz no existe en este telefono, se ignora.
    }
  }
  return [...new Set(reales)];
}

function dentroDeRaiz(real) {
  return raicesPermitidas().some(
    (r) => real === r || real.startsWith(r + path.sep),
  );
}

/** Devuelve la ruta real si existe, es una carpeta permitida y se puede leer. */
function rutaExistente(p) {
  if (typeof p !== "string" || !p.startsWith("/")) return null;
  let real;
  try {
    real = fs.realpathSync(p);
  } catch {
    return null;
  }
  if (!dentroDeRaiz(real)) return null;
  try {
    if (!fs.statSync(real).isDirectory()) return null;
    fs.accessSync(real, fs.constants.R_OK);
  } catch {
    return null;
  }
  return real;
}

/** Como rutaExistente, pero ademas exige permiso de escritura. */
function rutaUsable(p) {
  const real = rutaExistente(p);
  if (!real) return null;
  try {
    fs.accessSync(real, fs.constants.W_OK);
  } catch {
    return null;
  }
  return real;
}

function carpetaDeCookie(req) {
  const valor = leerCookie(req, DIR_COOKIE);
  if (!valor) return null;
  return rutaUsable(decodificarCarpeta(valor));
}

function raizDe(p) {
  const raices = raicesPermitidas()
    .filter((r) => p === r || p.startsWith(r + path.sep))
    .sort((a, b) => b.length - a.length);
  return raices[0] || p;
}

function nombreRaiz(raiz) {
  if (raiz === os.homedir()) return "Inicio del telefono";
  if (raiz === "/storage/emulated/0") return "Almacenamiento del telefono";
  if (raiz.startsWith("/data/user/")) return "Datos de AntiGem";
  return raiz;
}

function navegar(p) {
  for (const c of [
    p,
    config.carpetas[0],
    "/storage/emulated/0/Download/AntiGem",
    "/storage/emulated/0/Download",
    "/storage/emulated/0",
    os.homedir(),
  ]) {
    const real = rutaExistente(c);
    if (real) return real;
  }
  return os.homedir();
}

function subcarpetas(p) {
  let entradas = [];
  try {
    entradas = fs.readdirSync(p, { withFileTypes: true });
  } catch {
    return [];
  }
  return entradas
    .filter((e) => e.isDirectory() && !e.name.startsWith("."))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b, "es"))
    .slice(0, 400);
}

function crearCarpeta(padre, nombre) {
  const base = rutaUsable(padre);
  if (!base) throw new Error("La carpeta base no es valida.");

  const limpio = String(nombre || "")
    .trim()
    .replace(/[\/\\]/g, "")
    .replace(/^[\s.]+/, "")
    .replace(/[\s.]+$/, "");
  if (!limpio) throw new Error("Escribe un nombre para la carpeta.");
  if (limpio === "." || limpio === "..") {
    throw new Error("Ese nombre no es valido.");
  }
  if (limpio.length > 80) throw new Error("El nombre es demasiado largo.");

  const destino = path.join(base, limpio);
  fs.mkdirSync(destino, { recursive: true });
  const real = rutaUsable(destino);
  if (!real) throw new Error("No se pudo usar esa carpeta.");
  return real;
}

// ---------------------------------------------------------------------------
// Archivos del proyecto (arbol, lectura y escritura)
// ---------------------------------------------------------------------------

/* El arbol, los limites y la cache de hashes viven en lib/arbol.mjs. */

function esBinario(buffer) {
  const limite = Math.min(buffer.length, 8000);
  for (let i = 0; i < limite; i++) if (buffer[i] === 0) return true;
  return false;
}

function leerArchivo(carpeta, rel) {
  const abs = rutaSegura(carpeta, rel);
  if (!abs) throw new Error("Ruta no valida.");
  const st = fs.statSync(abs);
  if (!st.isFile()) throw new Error("No es un archivo.");
  if (st.size > MAX_TAMANO_TEXTO) throw new Error("El archivo es demasiado grande.");
  const buffer = fs.readFileSync(abs);
  return {
    p: rel,
    s: st.size,
    m: Math.trunc(st.mtimeMs),
    binario: esBinario(buffer),
    texto: esBinario(buffer) ? null : buffer.toString("utf8"),
    b64: buffer.toString("base64"),
  };
}

function escribirArchivo(carpeta, rel, buffer) {
  const abs = rutaSegura(carpeta, rel);
  if (!abs) throw new Error("Ruta no valida.");
  if (buffer.length > MAX_TAMANO_SYNC) throw new Error("El archivo supera 8 MB.");
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const temporal = `${abs}.antigem-tmp-${process.pid}`;
  fs.writeFileSync(temporal, buffer);
  fs.renameSync(temporal, abs);
  return abs;
}

// ---------------------------------------------------------------------------
// Git y GitHub (repositorio del proyecto)
// ---------------------------------------------------------------------------

const ghCache = { cuando: 0, datos: null };

async function usuarioGitHub() {
  if (Date.now() - ghCache.cuando < 60_000) return ghCache.datos;
  let datos = { ok: false, usuario: "", error: "" };
  try {
    const { stdout } = await ejecutar("gh", ["api", "user", "--jq", ".login"], {
      timeout: 12_000,
      env: { ...process.env, GH_PROMPT_DISABLED: "1" },
    });
    const usuario = String(stdout || "").trim();
    if (usuario) datos = { ok: true, usuario, error: "" };
  } catch (err) {
    datos.error = String(err.stderr || err.message || "").trim().slice(0, 300);
  }
  ghCache.cuando = Date.now();
  ghCache.datos = datos;
  return datos;
}

async function gitEn(carpeta, args, timeout = 40_000) {
  try {
    const { stdout, stderr } = await ejecutar("git", args, {
      cwd: carpeta,
      timeout,
      maxBuffer: 8 * 1024 * 1024,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: "0",
        GIT_ASKPASS: "/bin/true",
      },
    });
    return { ok: true, salida: String(stdout || ""), error: String(stderr || "") };
  } catch (err) {
    return {
      ok: false,
      salida: String(err.stdout || ""),
      error: String(err.stderr || err.message || ""),
    };
  }
}

let credencialesGit = null;
function asegurarCredencialesGit() {
  if (!credencialesGit) {
    credencialesGit = (async () => {
      const actual = await gitEn(os.homedir(), [
        "config",
        "--global",
        "--get",
        "credential.https://github.com.helper",
      ]);
      if (actual.ok && actual.salida.trim()) return true;
      try {
        await ejecutar("gh", ["auth", "setup-git"], {
          timeout: 20_000,
          env: { ...process.env, GH_PROMPT_DISABLED: "1" },
        });
        return true;
      } catch {
        return false;
      }
    })();
  }
  return credencialesGit;
}

// Nombre del repositorio: el que escribe el usuario, sin prefijos ni sufijos.
// Solo se cambian espacios y caracteres que GitHub no acepta.
function nombreRepo(texto) {
  const limpio = String(texto || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+/, "")
    .slice(0, 90)
    .replace(/[-.]+$/, "");
  return limpio || "proyecto";
}

async function identidadGit(carpeta, usuario) {
  const nombre = await gitEn(carpeta, ["config", "user.name"]);
  if (!nombre.ok || !nombre.salida.trim()) {
    await gitEn(carpeta, ["config", "user.name", usuario || "AntiGem"]);
  }
  const correo = await gitEn(carpeta, ["config", "user.email"]);
  if (!correo.ok || !correo.salida.trim()) {
    await gitEn(carpeta, [
      "config",
      "user.email",
      `${usuario || "antigem"}@users.noreply.github.com`,
    ]);
  }
}

async function estadoRepo(carpeta) {
  const github = await usuarioGitHub();
  const guardado = config.repos[carpeta];
  if (!guardado) {
    return {
      configurado: false,
      carpeta,
      github,
      autoSync: config.autoSync,
    };
  }

  let rama = "main";
  let cambios = 0;
  let ultimo = null;
  let esRepo = false;
  try {
    esRepo = carpetaExiste(path.join(carpeta, ".git"));
  } catch {
    esRepo = false;
  }

  if (esRepo) {
    const r = await gitEn(carpeta, ["rev-parse", "--abbrev-ref", "HEAD"]);
    if (r.ok && r.salida.trim()) rama = r.salida.trim();
    const st = await gitEn(carpeta, ["status", "--porcelain"]);
    if (st.ok) {
      cambios = st.salida.split("\n").filter((x) => x.trim()).length;
    }
    const lg = await gitEn(carpeta, [
      "log",
      "-1",
      "--format=%h%x1f%s%x1f%ct",
    ]);
    if (lg.ok && lg.salida.trim()) {
      const [hash, mensaje, cuando] = lg.salida.trim().split("\x1f");
      ultimo = { hash, mensaje, cuando: Number(cuando) * 1000 };
    }
  }

  return {
    configurado: true,
    carpeta,
    nombre: guardado.nombre,
    url: guardado.url,
    auto: guardado.auto !== false,
    autoSync: config.autoSync,
    rama,
    cambios,
    ultimo,
    esRepo,
    github,
  };
}

async function repoDisponible(usuario, nombre) {
  try {
    await ejecutar("gh", ["repo", "view", `${usuario}/${nombre}`, "--json", "name"], {
      timeout: 15_000,
      env: { ...process.env, GH_PROMPT_DISABLED: "1" },
    });
    return true;
  } catch {
    return false;
  }
}

const repoEnCurso = new Set();

async function crearRepo(carpeta, nombrePedido) {
  if (repoEnCurso.has(carpeta)) throw new Error("El repositorio se esta creando.");
  repoEnCurso.add(carpeta);
  try {
    const base = rutaUsable(carpeta);
    if (!base) throw new Error("La carpeta no se puede usar.");
    const github = await usuarioGitHub();
    if (!github.ok) {
      throw new Error(
        "GitHub no esta disponible en el telefono. Ejecuta 'gh auth login' en AntiGem.",
      );
    }

    const yaEsRepo = carpetaExiste(path.join(base, ".git"));
    if (!yaEsRepo) {
      const init = await gitEn(base, ["init", "-b", "main"]);
      if (!init.ok && !/already exists/i.test(init.error)) {
        throw new Error(`No se pudo iniciar git: ${init.error.slice(0, 200)}`);
      }
    }

    await identidadGit(base, github.usuario);

    const ignorar = path.join(base, ".gitignore");
    if (!fs.existsSync(ignorar)) {
      fs.writeFileSync(
        ignorar,
        [
          "node_modules/",
          ".next/",
          "dist/",
          "build/",
          ".cache/",
          "__pycache__/",
          ".venv/",
          "*.log",
          ".DS_Store",
          "Thumbs.db",
          "",
        ].join("\n"),
        "utf8",
      );
    }

    let rama = "main";
    const r = await gitEn(base, ["rev-parse", "--abbrev-ref", "HEAD"]);
    if (r.ok && r.salida.trim()) rama = r.salida.trim();

    const add = await gitEn(base, ["add", "-A"]);
    if (!add.ok) throw new Error(`No se pudo preparar git: ${add.error.slice(0, 200)}`);
    const hayHead = await gitEn(base, ["rev-parse", "--verify", "HEAD"]);
    const commit = await gitEn(base, [
      "commit",
      "-m",
      "Proyecto creado desde AntiGem",
      "--no-gpg-sign",
    ]);
    const salidaCommit = `${commit.salida || ""}\n${commit.error || ""}`;
    if (!commit.ok && !/nothing to commit|nothing added to commit|no changes added/i.test(salidaCommit)) {
      throw new Error(`No se pudo crear el commit: ${salidaCommit.trim().slice(0, 300)}`);
    }

    let url = "";
    const remoto = await gitEn(base, ["remote", "get-url", "origin"]);
    if (remoto.ok && remoto.salida.trim()) {
      url = remoto.salida.trim();
    } else {
      const baseNombre = nombreRepo(nombrePedido || path.basename(base));
      let elegido = baseNombre;
      for (let i = 2; i <= 25; i++) {
        if (!(await repoDisponible(github.usuario, elegido))) break;
        elegido = `${baseNombre}-${i}`;
      }
      if (await repoDisponible(github.usuario, elegido)) {
        throw new Error(
          `Ya existe un repositorio llamado ${github.usuario}/${baseNombre}. Elige otro nombre de proyecto.`,
        );
      }
      await asegurarCredencialesGit();
      const creado = await ejecutar(
        "gh",
        [
          "repo",
          "create",
          `${github.usuario}/${elegido}`,
          "--public",
          "--source",
          base,
          "--remote",
          "origin",
          "--description",
          "Proyecto creado con AntiGem",
          "--push",
        ],
        {
          cwd: base,
          timeout: 90_000,
          maxBuffer: 8 * 1024 * 1024,
          env: { ...process.env, GH_PROMPT_DISABLED: "1" },
        },
      );
      url =
        String(creado.stdout || "")
          .split("\n")
          .map((x) => x.trim())
          .find((x) => x.startsWith("https://github.com/")) ||
        `https://github.com/${github.usuario}/${elegido}`;
    }

    await asegurarCredencialesGit();
    const push = await gitEn(base, ["push", "-u", "origin", rama], 90_000);
    if (!push.ok) {
      throw new Error(
        `El repositorio se creo pero no se pudo subir: ${push.error.slice(0, 240)}`,
      );
    }

    config.repos[base] = {
      nombre: path.basename(base),
      url,
      auto: true,
      cuando: Date.now(),
    };
    config.carpetas = [base, ...config.carpetas.filter((c) => c !== base)];
    guardarConfig();
    return await estadoRepo(base);
  } finally {
    repoEnCurso.delete(carpeta);
  }
}

const commitsEnCurso = new Set();

async function commitYEmpuje(carpeta) {
  if (commitsEnCurso.has(carpeta)) return;
  const repo = config.repos[carpeta];
  if (!repo) return;
  commitsEnCurso.add(carpeta);
  const fallar = (mensaje) => {
    repo.error = String(mensaje || "").trim().slice(0, 300);
    guardarConfig();
  };
  try {
    const github = await usuarioGitHub();
    await identidadGit(carpeta, github.usuario);

    const add = await gitEn(carpeta, ["add", "-A"]);
    if (!add.ok) {
      fallar(`No se pudo preparar git: ${add.error}`);
      return;
    }

    const hora = new Date().toLocaleTimeString("es", {
      hour: "2-digit",
      minute: "2-digit",
    });
    const commit = await gitEn(carpeta, [
      "commit",
      "-m",
      `AntiGem: cambios automaticos (${hora})`,
      "--no-gpg-sign",
    ]);
    const salidaCommit = `${commit.salida || ""}\n${commit.error || ""}`;
    if (!commit.ok && !/nothing to commit|nothing added to commit|no changes added/i.test(salidaCommit)) {
      fallar(`No se pudo crear el commit: ${salidaCommit}`);
      return;
    }

    const rama = await gitEn(carpeta, ["rev-parse", "--abbrev-ref", "HEAD"]);
    const nombreRama = rama.ok && rama.salida.trim() ? rama.salida.trim() : "main";

    await asegurarCredencialesGit();
    let push = await gitEn(carpeta, ["push", "origin", nombreRama], 90_000);
    if (!push.ok && /has no upstream|no upstream branch/i.test(push.error)) {
      push = await gitEn(carpeta, ["push", "-u", "origin", nombreRama], 90_000);
    }
    if (push.ok) {
      const lg = await gitEn(carpeta, ["log", "-1", "--format=%h%x1f%s%x1f%ct"]);
      if (lg.ok && lg.salida.trim()) {
        const [hash, mensaje, cuando] = lg.salida.trim().split("\x1f");
        repo.ultimo = { hash, mensaje, cuando: Number(cuando) * 1000 };
        repo.error = "";
        guardarConfig();
      }
    } else if (push.error) {
      fallar(push.error);
    }
  } catch (err) {
    fallar(err && err.message ? err.message : err);
  } finally {
    commitsEnCurso.delete(carpeta);
  }
}

const esperaRepo = new Map();

async function revisarRepos() {
  if (!config.autoSync) return;
  for (const [carpeta, repo] of Object.entries(config.repos)) {
    if (!repo || repo.auto === false || !carpetaExiste(carpeta)) continue;
    const st = await gitEn(carpeta, ["status", "--porcelain"]);
    if (!st.ok) {
      if (/not a git repository/i.test(st.error)) {
        delete config.repos[carpeta];
        guardarConfig();
      }
      continue;
    }
    if (!st.salida.trim()) continue;
    clearTimeout(esperaRepo.get(carpeta));
    esperaRepo.set(
      carpeta,
      setTimeout(() => {
        esperaRepo.delete(carpeta);
        commitYEmpuje(carpeta).catch((err) =>
          console.error("Repo:", err.message),
        );
      }, 6000),
    );
  }
}

const intervaloRepos = setInterval(() => {
  revisarRepos().catch(() => {});
}, 8000);
intervaloRepos.unref();


// ---------------------------------------------------------------------------
// Paginas propias (login, trabajo y errores) - todo incrustado, sin internet
// ---------------------------------------------------------------------------

function txt(s) {
  return String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
}

function paginaBase(titulo, contenido, ancho = 430) {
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
    width: 100%; max-width: ${ancho}px; background: #1e293b;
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
  .aviso {
    margin: 0 0 16px; padding: 12px 14px; border-radius: 10px; font-size: 13px;
    line-height: 1.5; background: #083344; color: #a5f3fc; border: 1px solid #155e75;
  }
  .pie { margin-top: 20px; font-size: 12px; color: #64748b; line-height: 1.5; }
  code { background: #0f172a; padding: 2px 6px; border-radius: 6px; color: #7dd3fc; }
  a { color: #7dd3fc; }

  .rutas { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 14px; font-size: 13px; }
  .rutas a {
    color: #7dd3fc; text-decoration: none; background: #0f172a;
    padding: 5px 9px; border-radius: 8px; border: 1px solid #334155;
  }
  .rutas a:hover { border-color: #38bdf8; }
  .rutas .actual { color: #f8fafc; background: #0c4a6e; border-color: #0ea5e9; }
  .lista { display: flex; flex-direction: column; gap: 6px; max-height: 290px; overflow: auto; margin: 10px 0 18px; }
  .fila {
    display: flex; align-items: center; gap: 10px; width: 100%; text-align: left;
    text-decoration: none; color: #e2e8f0; background: #0f172a;
    border: 1px solid #334155; border-radius: 10px; padding: 10px 12px;
    font: inherit; font-size: 14px; cursor: pointer;
  }
  .fila:hover { border-color: #38bdf8; }
  .fila .icono { font-size: 16px; }
  .fila .nombre { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .fila .detalle { margin-left: auto; color: #64748b; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 55%; }
  .fila .flecha { margin-left: auto; color: #64748b; font-size: 20px; line-height: 1; }
  .seccion { margin: 22px 0 8px; font-size: 13px; font-weight: 700; color: #cbd5e1; letter-spacing: .04em; text-transform: uppercase; }
  .crear { display: flex; gap: 8px; margin-top: 6px; }
  .crear input { flex: 1; padding: 12px; font-size: 15px; letter-spacing: 0; text-transform: none; font-weight: 500; }
  .crear button { width: auto; margin: 0; padding: 12px 16px; white-space: nowrap; font-size: 14px; }
  .suave { color: #64748b; font-size: 13px; margin: 0; }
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
     <p class="suave">Despues eliges en que carpeta del telefono se crearan los archivos.</p>
     <form method="post" action="/__login">
       <input type="hidden" name="destino" value="${txt(destino).replace(/"/g, "&quot;")}">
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

function formatoLibre(p) {
  try {
    const s = fs.statfsSync(p);
    const bytes = s.bavail * s.bsize;
    if (!Number.isFinite(bytes) || bytes <= 0) return "";
    const gb = bytes / 1024 / 1024 / 1024;
    return gb >= 1 ? `${gb.toFixed(1)} GB libres` : `${Math.round(bytes / 1024 / 1024)} MB libres`;
  } catch {
    return "";
  }
}

function paginaTrabajo(actual, mensaje = "") {
  const p = navegar(actual);
  const raiz = raizDe(p);
  const nivel = p.slice(raiz.length).split("/").filter(Boolean);
  const hijos = subcarpetas(p);
  const libre = formatoLibre(p);

  let acumulado = raiz;
  const migas = [
    `<a href="/__work?p=${encodeURIComponent(raiz)}">${txt(nombreRaiz(raiz))}</a>`,
  ];
  for (const parte of nivel) {
    acumulado += path.sep + parte;
    const esActual = acumulado === p;
    migas.push(
      `<a class="${esActual ? "actual" : ""}" href="/__work?p=${encodeURIComponent(acumulado)}">${txt(parte)}</a>`,
    );
  }

  const guardadas = config.carpetas
    .filter((c) => carpetaExiste(c))
    .map(
      (c) => `<form method="post" action="/__work">
        <input type="hidden" name="accion" value="usar">
        <input type="hidden" name="dir" value="${txt(c)}">
        <button class="fila" type="submit">
          <span class="icono">&#128193;</span>
          <span class="nombre">${txt(path.basename(c) || c)}</span>
          <span class="detalle">${txt(c)}</span>
        </button>
      </form>`,
    )
    .join("");

  const filas = hijos.length
    ? hijos
        .map((nombre) => {
          const ruta = path.join(p, nombre);
          return `<a class="fila" href="/__work?p=${encodeURIComponent(ruta)}">
            <span class="icono">&#128193;</span>
            <span class="nombre">${txt(nombre)}</span>
            <span class="flecha">&rsaquo;</span>
          </a>`;
        })
        .join("")
    : `<p class="suave">No hay subcarpetas aqui.</p>`;

  return paginaBase(
    "Carpeta de trabajo - AntiGem PC Connector",
    `<h1>Donde se crean los archivos</h1>
     <p>Elige la carpeta del telefono que usara el agente en esta sesion de trabajo.
     Se vuelve a preguntar cada vez que entras desde el PC.</p>
     ${mensaje ? `<div class="error">${txt(mensaje)}</div>` : ""}
     ${guardadas ? `<div class="seccion">Carpetas recientes</div><div class="lista">${guardadas}</div>` : ""}
     <div class="seccion">Explorar el telefono</div>
     <div class="rutas">${migas.join("")}</div>
     <form method="post" action="/__work">
       <input type="hidden" name="accion" value="usar">
       <input type="hidden" name="dir" value="${txt(p)}">
       <button type="submit">Usar esta carpeta</button>
     </form>
     <p class="suave" style="margin-top:8px">${txt(p)}${libre ? ` &middot; ${libre}` : ""}</p>
     <div class="lista">${filas}</div>
     <div class="seccion">Nueva carpeta aqui</div>
     <form method="post" action="/__work" class="crear">
       <input type="hidden" name="accion" value="crear">
       <input type="hidden" name="padre" value="${txt(p)}">
       <input name="nombre" placeholder="nombre de la carpeta" maxlength="80"
              autocomplete="off" required>
       <button type="submit">Crear y usar</button>
     </form>
     <div class="aviso">Los archivos se guardan en el telefono. Desde el PC los ves y
     editas a traves de OpenCode, como si estuvieras en la app.</div>`,
    720,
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

function leerCuerpoBinario(req, limite = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const trozos = [];
    let tam = 0;
    req.on("data", (trozo) => {
      tam += trozo.length;
      if (tam > limite) {
        reject(new Error("Cuerpo demasiado grande"));
        req.destroy();
        return;
      }
      trozos.push(trozo);
    });
    req.on("end", () => resolve(Buffer.concat(trozos)));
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
// Elegir carpeta de trabajo
// ---------------------------------------------------------------------------

async function manejarTrabajo(req, res, url) {
  if (req.method === "GET" || req.method === "HEAD") {
    const p = url.searchParams.get("p") || "";
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-frame-options": "DENY",
    });
    res.end(req.method === "HEAD" ? "" : paginaTrabajo(p));
    return;
  }

  if (req.method !== "POST") {
    res.writeHead(405, { "content-type": "text/plain; charset=utf-8" });
    res.end("Metodo no permitido");
    return;
  }

  let cuerpo = "";
  try {
    cuerpo = await leerCuerpo(req, 16384);
  } catch {
    res.writeHead(413, { "content-type": "text/plain; charset=utf-8" });
    res.end("Solicitud demasiado grande");
    return;
  }

  const params = new URLSearchParams(cuerpo);
  const accion = params.get("accion") || "usar";

  let elegida = null;
  let error = "";
  let volver = params.get("padre") || params.get("dir") || "";

  if (accion === "crear") {
    try {
      elegida = crearCarpeta(
        params.get("padre") || "",
        params.get("nombre") || "",
      );
      volver = elegida;
    } catch (err) {
      error = err.message;
    }
  } else {
    elegida = rutaUsable(params.get("dir") || "");
    if (!elegida) error = "Esa carpeta no se puede usar. Elige otra.";
  }

  if (!elegida || error) {
    res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
    res.end(paginaTrabajo(volver, error || "Elige una carpeta valida."));
    return;
  }

  recordarCarpeta(elegida);
  await registrarProyecto(elegida);
  console.log(`Carpeta de trabajo del PC: ${elegida}`);

  res.writeHead(303, {
    "set-cookie": crearCookieCarpeta(elegida),
    location: "/",
    "cache-control": "no-store",
  });
  res.end();
}

// ---------------------------------------------------------------------------
// API propia de la interfaz de escritorio
// ---------------------------------------------------------------------------

function enviarJson(res, estado, datos) {
  const cuerpo = Buffer.from(JSON.stringify(datos), "utf8");
  res.writeHead(estado, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(cuerpo.length),
    "cache-control": "no-store",
  });
  res.end(cuerpo);
}

function leerJson(req, limite = 26 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const trozos = [];
    let tam = 0;
    req.on("data", (t) => {
      tam += t.length;
      if (tam > limite) {
        reject(new Error("Cuerpo demasiado grande"));
        req.destroy();
        return;
      }
      trozos.push(t);
    });
    req.on("end", () => {
      try {
        const texto = Buffer.concat(trozos).toString("utf8");
        resolve(texto ? JSON.parse(texto) : {});
      } catch {
        reject(new Error("JSON no valido"));
      }
    });
    req.on("error", reject);
  });
}

function usuarioGitHubRapido() {
  if (ghCache.datos && Date.now() - ghCache.cuando < 60_000) return ghCache.datos;
  usuarioGitHub().catch(() => {});
  return ghCache.datos || { ok: false, usuario: "", pendiente: true };
}

async function estadoRepoRapido(carpeta) {
  const github = usuarioGitHubRapido();
  const guardado = config.repos[carpeta];
  if (!guardado) return { configurado: false, carpeta, github, autoSync: config.autoSync };

  let rama = "main";
  let cambios = 0;
  let ultimo = null;
  const esRepo = carpetaExiste(path.join(carpeta, ".git"));
  if (esRepo) {
    const r = await gitEn(carpeta, ["rev-parse", "--abbrev-ref", "HEAD"], 8000);
    if (r.ok && r.salida.trim()) rama = r.salida.trim();
    const st = await gitEn(carpeta, ["status", "--porcelain"], 8000);
    if (st.ok) cambios = st.salida.split("\n").filter((x) => x.trim()).length;
    const lg = await gitEn(carpeta, ["log", "-1", "--format=%h%x1f%s%x1f%ct"], 8000);
    if (lg.ok && lg.salida.trim()) {
      const [hash, mensaje, cuando] = lg.salida.trim().split("\x1f");
      ultimo = { hash, mensaje, cuando: Number(cuando) * 1000 };
    }
  }
  return {
    configurado: true,
    carpeta,
    nombre: guardado.nombre,
    url: guardado.url,
    auto: guardado.auto !== false,
    autoSync: config.autoSync,
    rama,
    cambios,
    ultimo,
    esRepo,
    error: guardado.error || "",
    github,
  };
}

// Comprueba si la VPN del telefono esta desviando el trafico de la red local.
// Si es asi, ningun otro equipo puede cargar la pagina, aunque el puerto
// escuche: las respuestas salen por el tunel.
async function diagnosticoRedLocal() {
  const ifaces = os.networkInterfaces();
  let interfaz = "";
  let ip = "";
  for (const [nombre, lista] of Object.entries(ifaces)) {
    if (/^(dummy|p2p|ip6tnl|lo|rmnet|ccmni|pdp|clat|v4-)/i.test(nombre)) continue;
    if (!/^(wlan|eth|ap|rndis|usb)/i.test(nombre)) continue;
    for (const i of lista || []) {
      if (i.family === "IPv4" && !i.internal) {
        interfaz = nombre;
        ip = i.address;
        break;
      }
    }
    if (ip) break;
  }
  if (!ip) return { ok: true, detalle: "No hay red local activa." };

  // Destino de prueba: un equipo vecino de esa red o, si no hay, la puerta.
  let destino = "";
  try {
    const { stdout } = await ejecutar("ip", ["-4", "neigh", "show", "dev", interfaz], {
      timeout: 3000,
    });
    for (const linea of stdout.split("\n")) {
      if (!/(REACHABLE|STALE|DELAY|PROBE)/.test(linea)) continue;
      const partes = linea.trim().split(/\s+/);
      if (/^\d+\.\d+\.\d+\.\d+$/.test(partes[0])) {
        destino = partes[0];
        break;
      }
    }
  } catch {}
  if (!destino) {
    const oct = ip.split(".");
    destino = `${oct[0]}.${oct[1]}.${oct[2]}.1`;
  }

  try {
    const { stdout } = await ejecutar("ip", ["route", "get", destino], { timeout: 3000 });
    const linea = (stdout.split("\n")[0] || "").trim();
    if (/\bdev\s+(tun|tap|wg|ppp|utun)\w*/.test(linea)) {
      return {
        ok: false,
        ip,
        interfaz,
        destino,
        detalle: `La VPN envia el trafico hacia ${destino} por el tunel, no por ${interfaz}.`,
      };
    }
    return { ok: true, ip, interfaz, destino };
  } catch {
    return { ok: true, ip, interfaz, destino, detalle: "No se pudo comprobar la ruta." };
  }
}

async function estadoCompleto(req) {
  const carpeta = carpetaDeCookie(req);
  const datos = {
    ok: true,
    version: 3,
    appVersion: VERSION,
    carpeta,
    nombre: carpeta ? path.basename(carpeta) : "",
    opencode: Boolean(objetivoActual()),
    recientes: config.carpetas.filter((c) => carpetaExiste(c)).map((c) => ({
      ruta: c,
      nombre: path.basename(c) || c,
    })),
    proyectosRaiz: config.proyectosRaiz,
    autoSync: config.autoSync,
    modelo: config.modelo,
    puerto: config.puerto,
    redLocal: await diagnosticoRedLocal(),
    github: usuarioGitHubRapido(),
  };
  if (carpeta) datos.repo = await estadoRepoRapido(carpeta);
  return datos;
}

const PROXY_CONFIG = path.join(DIR, "proxy-modelos.json");
const PERFIL_PROXY = path.join(process.env.HOME || os.homedir(), ".zprofile");
const REGISTROS = {
  conector: "pc-conector.log",
  relay: "proxy-modelos.log",
  mcp: "mcp-conector.log",
};

function jsonLocal(url, ms = 900) {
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
        respuesta.on("data", (t) => (datos += t));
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

function pasarProxyADirecto(motivo) {
  let actual = {};
  try {
    actual = JSON.parse(fs.readFileSync(PROXY_CONFIG, "utf8")) || {};
  } catch {}
  actual.activo = false;
  actual.autocorte = { cuando: new Date().toISOString(), motivo };
  try {
    fs.writeFileSync(PROXY_CONFIG + ".tmp", JSON.stringify(actual, null, 2) + "\n");
    fs.renameSync(PROXY_CONFIG + ".tmp", PROXY_CONFIG);
    return true;
  } catch {
    return false;
  }
}

async function asegurarRelayLocal() {
  let estado = await jsonLocal("http://127.0.0.1:8898/__estado", 700);
  if (estado && estado.ok) return estado;
  try {
    const hijo = spawn(process.execPath, [path.join(DIR, "proxy-modelos.mjs")], {
      cwd: DIR,
      detached: true,
      stdio: "ignore",
    });
    hijo.unref();
  } catch {}
  for (let i = 0; i < 25; i++) {
    await new Promise((listo) => setTimeout(listo, 150));
    estado = await jsonLocal("http://127.0.0.1:8898/__estado", 600);
    if (estado && estado.ok) return estado;
  }
  return null;
}

function quitarProxyDelPerfil() {
  try {
    const texto = fs.readFileSync(PERFIL_PROXY, "utf8");
    const limpio = quitarBloquePerfil(texto);
    if (limpio !== texto) {
      fs.writeFileSync(PERFIL_PROXY, limpio);
      return true;
    }
  } catch {}
  return false;
}

async function manejarApi(req, res, url) {
  const ruta = url.pathname;
  const metodo = req.method || "GET";

  try {
    if (ruta === "/__api/estado" && (metodo === "GET" || metodo === "HEAD")) {
      enviarJson(res, 200, await estadoCompleto(req));
      return true;
    }

    // Consola de depuracion: veredicto y comprobaciones del relay, del
    // entorno del agente y del proxy del PC.
    if (ruta === "/__api/diagnostico" && (metodo === "GET" || metodo === "HEAD")) {
      const informe = await comprobarSistema({ dir: DIR });
      enviarJson(res, 200, { ok: true, ...informe });
      return true;
    }

    // Ultimas lineas de los registros (conector, relay, MCP).
    if (ruta === "/__api/logs" && (metodo === "GET" || metodo === "HEAD")) {
      const nombre = String(url.searchParams.get("nombre") || "conector");
      const lineas = Math.min(
        800,
        Math.max(20, Number(url.searchParams.get("lineas")) || 200),
      );
      if (nombre === "todo") {
        const partes = [];
        for (const [clave, archivo] of Object.entries(REGISTROS)) {
          partes.push(`===== ${clave} (${archivo}) =====`);
          partes.push(colaArchivo(path.join(DIR, archivo), Math.min(lineas, 200)) || "(vacio)");
        }
        enviarJson(res, 200, { ok: true, nombre, texto: partes.join("\n") });
        return true;
      }
      const archivo = REGISTROS[nombre];
      if (!archivo) {
        enviarJson(res, 400, { ok: false, error: "Registro desconocido" });
        return true;
      }
      enviarJson(res, 200, {
        ok: true,
        nombre,
        lineas,
        texto: colaArchivo(path.join(DIR, archivo), lineas),
      });
      return true;
    }

    // El boton "Modelos directos": deja el relay sin depender del PC y se
    // asegura de que siga escuchando (si no, el agente se queda sin salida).
    if (ruta === "/__api/directo" && metodo === "POST") {
      const proxy = pasarProxyADirecto("consola: modelos directos");
      const relay = await asegurarRelayLocal();
      enviarJson(res, 200, {
        ok: true,
        proxy,
        relay: Boolean(relay),
        mensaje: relay
          ? "Modelos en directo: el relay sigue escuchando y ya no depende del PC."
          : "Modo directo guardado, pero el relay no respondio. Usa el kill switch desde el terminal.",
      });
      return true;
    }

    // Kill switch: corta el conector, deja los modelos en directo y quita el
    // proxy del perfil. El relay se queda vivo para no dejar al agente sin
    // Internet (el proceso actual de OpenCode aun apunta a el).
    if (ruta === "/__api/killswitch" && metodo === "POST") {
      pasarProxyADirecto("kill switch desde la consola");
      const perfil = quitarProxyDelPerfil();
      const relay = await asegurarRelayLocal();
      enviarJson(res, 200, {
        ok: true,
        perfil,
        relay: Boolean(relay),
        detenido: true,
        mensaje:
          "Kill switch activado: conector detenido, modelos en directo y proxy quitado del perfil. " +
          (relay
            ? "El relay sigue vivo para que este AntiGem no pierda la conexion."
            : "El relay no respondio; revisa proxy-modelos.log."),
      });
      // Se responde primero y se para despues, para que el navegador reciba
      // el mensaje aunque el conector desaparezca.
      setTimeout(() => {
        ejecutar(BASH, [path.join(DIR, "detener.sh")], {
          cwd: DIR,
          timeout: 20000,
        }).catch(() => {});
      }, 1200);
      return true;
    }

    if (ruta === "/__api/red" && (metodo === "GET" || metodo === "HEAD")) {
      enviarJson(res, 200, { ok: true, redLocal: await diagnosticoRedLocal() });
      return true;
    }

    if (ruta === "/__api/carpetas" && (metodo === "GET" || metodo === "HEAD")) {
      const p = navegar(url.searchParams.get("p") || "");
      const raiz = raizDe(p);
      const nivel = p.slice(raiz.length).split("/").filter(Boolean);
      let acumulado = raiz;
      const migas = [{ nombre: nombreRaiz(raiz), ruta: raiz }];
      for (const parte of nivel) {
        acumulado += path.sep + parte;
        migas.push({ nombre: parte, ruta: acumulado });
      }
      enviarJson(res, 200, {
        ok: true,
        p,
        raiz,
        migas,
        libres: formatoLibre(p),
        hijos: subcarpetas(p).map((n) => ({ nombre: n, ruta: path.join(p, n) })),
        recientes: config.carpetas
          .filter((c) => carpetaExiste(c))
          .map((c) => ({ ruta: c, nombre: path.basename(c) || c })),
      });
      return true;
    }

    if (ruta === "/__api/carpeta" && metodo === "POST") {
      const cuerpo = await leerJson(req, 64 * 1024);
      let elegida = null;
      if (cuerpo.accion === "crear") {
        let padre = cuerpo.padre ? rutaUsable(String(cuerpo.padre)) : null;
        if (!padre) {
          const raizProyectos = config.proyectosRaiz;
          fs.mkdirSync(raizProyectos, { recursive: true });
          padre = rutaUsable(raizProyectos);
        }
        if (!padre) throw new Error("Elige una carpeta padre valida.");
        elegida = crearCarpeta(padre, String(cuerpo.nombre || ""));
      } else {
        elegida = rutaUsable(String(cuerpo.carpeta || ""));
        if (!elegida) throw new Error("Esa carpeta no se puede usar.");
      }
      recordarCarpeta(elegida);
      await registrarProyecto(elegida);
      res.setHeader("set-cookie", crearCookieCarpeta(elegida));
      enviarJson(res, 200, {
        ok: true,
        carpeta: elegida,
        nombre: path.basename(elegida),
      });
      return true;
    }

    if (ruta === "/__api/fs/lista" && (metodo === "GET" || metodo === "HEAD")) {
      const carpeta = carpetaDeCookie(req);
      if (!carpeta) {
        enviarJson(res, 409, { ok: false, error: "Elige una carpeta de trabajo." });
        return true;
      }
      const { archivos, truncado } = await listarArbol(carpeta);
      enviarJson(res, 200, {
        ok: true,
        carpeta,
        nombre: path.basename(carpeta),
        archivos,
        truncado,
      });
      return true;
    }

    if (ruta === "/__api/fs/archivo" && metodo === "GET") {
      const carpeta = carpetaDeCookie(req);
      if (!carpeta) {
        enviarJson(res, 409, { ok: false, error: "Elige una carpeta de trabajo." });
        return true;
      }
      const archivo = leerArchivo(carpeta, url.searchParams.get("p") || "");
      enviarJson(res, 200, { ok: true, archivo });
      return true;
    }

    if (ruta === "/__api/fs/archivo" && metodo === "PUT") {
      const carpeta = carpetaDeCookie(req);
      if (!carpeta) {
        enviarJson(res, 409, { ok: false, error: "Elige una carpeta de trabajo." });
        return true;
      }
      const cuerpo = await leerJson(req);
      const buffer =
        typeof cuerpo.b64 === "string"
          ? Buffer.from(cuerpo.b64, "base64")
          : Buffer.from(String(cuerpo.texto ?? ""), "utf8");
      const abs = escribirArchivo(carpeta, String(cuerpo.p || ""), buffer);
      const st = fs.statSync(abs);
      enviarJson(res, 200, {
        ok: true,
        p: relativa(carpeta, abs),
        s: st.size,
        m: Math.trunc(st.mtimeMs),
        h: await hashArchivo(abs, st),
      });
      return true;
    }

    if (ruta === "/__api/fs/borrar" && metodo === "POST") {
      const carpeta = carpetaDeCookie(req);
      if (!carpeta) {
        enviarJson(res, 409, { ok: false, error: "Elige una carpeta de trabajo." });
        return true;
      }
      const cuerpo = await leerJson(req, 64 * 1024);
      const abs = rutaSegura(carpeta, String(cuerpo.p || ""));
      if (!abs) throw new Error("Ruta no valida.");
      fs.unlinkSync(abs);
      enviarJson(res, 200, { ok: true, p: cuerpo.p });
      return true;
    }

    if (ruta === "/__api/fs/descargar" && metodo === "GET") {
      const carpeta = carpetaDeCookie(req);
      if (!carpeta) {
        enviarJson(res, 409, { ok: false, error: "Elige una carpeta de trabajo." });
        return true;
      }
      const abs = rutaSegura(carpeta, url.searchParams.get("p") || "");
      if (!abs || !fs.existsSync(abs)) {
        res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
        res.end("No existe");
        return true;
      }
      const nombre = path.basename(abs);
      res.writeHead(200, {
        "content-type": "application/octet-stream",
        "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(nombre)}`,
        "cache-control": "no-store",
      });
      fs.createReadStream(abs).pipe(res);
      return true;
    }

    if (ruta === "/__api/pc/subir" && metodo === "POST") {
      const carpeta = carpetaDeCookie(req);
      if (!carpeta) {
        enviarJson(res, 409, { ok: false, error: "Elige una carpeta de trabajo." });
        return true;
      }
      const cuerpo = await leerJson(req);
      const archivos = Array.isArray(cuerpo.archivos) ? cuerpo.archivos : [];
      const escritos = [];
      const errores = [];
      for (const a of archivos.slice(0, 200)) {
        try {
          const buffer = Buffer.from(String(a.b64 || ""), "base64");
          const abs = escribirArchivo(carpeta, String(a.p || ""), buffer);
          const st = fs.statSync(abs);
          escritos.push({
            p: relativa(carpeta, abs),
            h: await hashArchivo(abs, st),
          });
        } catch (err) {
          errores.push({ p: a.p, error: err.message });
        }
      }
      enviarJson(res, 200, { ok: true, escritos, errores });
      return true;
    }

    if (ruta === "/__api/pc/borrar" && metodo === "POST") {
      const carpeta = carpetaDeCookie(req);
      if (!carpeta) {
        enviarJson(res, 409, { ok: false, error: "Elige una carpeta de trabajo." });
        return true;
      }
      const cuerpo = await leerJson(req, 256 * 1024);
      const borrados = [];
      for (const p of (Array.isArray(cuerpo.archivos) ? cuerpo.archivos : []).slice(0, 200)) {
        try {
          const abs = rutaSegura(carpeta, String(p || ""));
          if (abs && fs.existsSync(abs) && fs.statSync(abs).isFile()) fs.unlinkSync(abs);
          borrados.push(p);
        } catch {
          // Se ignora: puede que ya no exista.
        }
      }
      enviarJson(res, 200, { ok: true, borrados });
      return true;
    }

    if (ruta === "/__api/repo" && (metodo === "GET" || metodo === "HEAD")) {
      const carpeta = carpetaDeCookie(req);
      if (!carpeta) {
        enviarJson(res, 409, { ok: false, error: "Elige una carpeta de trabajo." });
        return true;
      }
      enviarJson(res, 200, { ok: true, repo: await estadoRepoRapido(carpeta) });
      return true;
    }

    if (ruta === "/__api/repo" && metodo === "POST") {
      const carpeta = carpetaDeCookie(req);
      if (!carpeta) {
        enviarJson(res, 409, { ok: false, error: "Elige una carpeta de trabajo." });
        return true;
      }
      const cuerpo = await leerJson(req, 64 * 1024);
      const accion = String(cuerpo.accion || "estado");

      if (accion === "crear") {
        const repo = await crearRepo(carpeta, cuerpo.nombre || path.basename(carpeta));
        enviarJson(res, 200, { ok: true, repo });
        return true;
      }
      if (accion === "sincronizar") {
        await commitYEmpuje(carpeta);
        enviarJson(res, 200, { ok: true, repo: await estadoRepoRapido(carpeta) });
        return true;
      }
      if (accion === "auto") {
        if (config.repos[carpeta]) {
          config.repos[carpeta].auto = Boolean(cuerpo.auto);
          guardarConfig();
        }
        enviarJson(res, 200, { ok: true, repo: await estadoRepoRapido(carpeta) });
        return true;
      }
      if (accion === "olvidar") {
        delete config.repos[carpeta];
        guardarConfig();
        enviarJson(res, 200, { ok: true, repo: await estadoRepoRapido(carpeta) });
        return true;
      }
      throw new Error("Accion desconocida.");
    }

    return false;
  } catch (err) {
    enviarJson(res, 400, { ok: false, error: err.message || "Error" });
    return true;
  }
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

/**
 * Barra flotante con la carpeta elegida y un enlace para cambiarla.
 * Va como archivo aparte por la politica CSP de OpenCode.
 */
const BARRA_JS = `(function () {
  var s = document.currentScript;
  var dir = "";
  try {
    var d = new URL(s.src).searchParams.get("d") || "";
    if (d) {
      var b = d.replace(/-/g, "+").replace(/_/g, "/");
      while (b.length % 4) b += "=";
      var bin = atob(b);
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      dir = new TextDecoder().decode(bytes);
    }
  } catch (e) {}
  function crear() {
    if (!document.body || document.getElementById("ag-ws")) return;
    var nombre = dir.split("/").filter(Boolean).pop() || "carpeta";
    var a = document.createElement("a");
    a.id = "ag-ws";
    a.href = "/__work";
    a.textContent = "\\ud83d\\udcc1 " + nombre + " \\u00b7 cambiar";
    a.title = "Carpeta de trabajo: " + dir;
    var est = {
      position: "fixed", left: "12px", bottom: "12px", zIndex: "2147483646",
      font: "600 12px/1.2 system-ui, -apple-system, Segoe UI, Roboto, sans-serif",
      background: "rgba(15,23,42,.92)", color: "#e2e8f0",
      border: "1px solid #334155", borderRadius: "999px",
      padding: "8px 14px", textDecoration: "none",
      boxShadow: "0 8px 24px rgba(0,0,0,.35)",
      maxWidth: "60vw", overflow: "hidden", textOverflow: "ellipsis",
      whiteSpace: "nowrap"
    };
    for (var k in est) a.style[k] = est[k];
    document.body.appendChild(a);
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", crear);
  } else {
    crear();
  }
})();`;

function inyectarCompatibilidad(html, carpeta) {
  let etiqueta = '<script src="/__polyfill.js?v=5"></script>';
  if (carpeta) {
    etiqueta += `<script src="/__bar.js?d=${codificarCarpeta(carpeta)}&v=1"></script>`;
  }
  const apertura = html.search(/<head[^>]*>/i);
  if (apertura >= 0) {
    const fin = html.indexOf(">", apertura) + 1;
    return html.slice(0, fin) + etiqueta + html.slice(fin);
  }
  const cierre = html.search(/<\/head\s*>/i);
  if (cierre >= 0) return html.slice(0, cierre) + etiqueta + html.slice(cierre);
  return etiqueta + html;
}

/** Fija la carpeta elegida en las consultas y cuerpos que acepta OpenCode. */
function urlConCarpeta(urlBruta, carpeta) {
  try {
    const u = new URL(urlBruta, "http://localhost");
    let cambio = false;

    if (u.searchParams.has("directory")) {
      u.searchParams.set("directory", carpeta);
      cambio = true;
    }
    if (u.searchParams.has("location[directory]")) {
      u.searchParams.set("location[directory]", carpeta);
      cambio = true;
    }
    // La lista de sesiones sin filtro mostraria sesiones de otros proyectos.
    if (u.pathname === "/api/session" && !u.searchParams.has("directory")) {
      u.searchParams.set("directory", carpeta);
      cambio = true;
    }

    return cambio ? u.pathname + u.search : urlBruta;
  } catch {
    return urlBruta;
  }
}

const MAX_HTML = 8 * 1024 * 1024;

function responderHtml(respuesta, res, carpeta) {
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
    const salida = Buffer.from(
      inyectarCompatibilidad(html, carpeta),
      "utf8",
    );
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

function esCrearSesion(req, ruta) {
  return req.method === "POST" && /^\/api\/session\/?$/.test(ruta);
}

function esMoverSesion(req, ruta) {
  return req.method === "POST" && /^\/api\/session\/[^/]+\/move\/?$/.test(ruta);
}

async function reenviar(req, res, carpeta, reintentar = true) {
  const target = objetivoActual();
  if (!target) {
    errorOpenCode(res, "");
    return;
  }

  const ruta = new URL(req.url || "/", "http://localhost").pathname;
  const destino = carpeta ? urlConCarpeta(req.url || "/", carpeta) : req.url;
  const headers = cabecerasHaciaOpenCode(req, target);

  let cuerpo = null;
  if (carpeta && (esCrearSesion(req, ruta) || esMoverSesion(req, ruta))) {
    try {
      cuerpo = await leerCuerpoBinario(req);
    } catch {
      res.writeHead(413, { "content-type": "text/plain; charset=utf-8" });
      res.end("Solicitud demasiado grande");
      return;
    }

    let datos = {};
    try {
      datos = cuerpo.length ? JSON.parse(cuerpo.toString("utf8")) : {};
    } catch {
      datos = null;
    }

    if (datos && typeof datos === "object" && !Array.isArray(datos)) {
      if (esCrearSesion(req, ruta)) {
        datos.location = { directory: carpeta };
        // Sin modelo, OpenCode usa el primero de la lista, que puede no estar
        // disponible en el pais. Las sesiones del PC empiezan con uno que si.
        if (!datos.model || !datos.model.providerID || !datos.model.id) {
          datos.model = modeloPorDefecto();
        }
      } else {
        datos.directory = carpeta;
      }
      cuerpo = Buffer.from(JSON.stringify(datos), "utf8");
    }
  }

  if (cuerpo) {
    headers["content-length"] = String(cuerpo.length);
    delete headers["transfer-encoding"];
  }

  const upstream = http.request(
    {
      host: "127.0.0.1",
      port: target.puerto,
      method: req.method,
      path: destino,
      headers,
    },
    (respuesta) => {
      const tipo = String(respuesta.headers["content-type"] || "");
      if (req.method !== "HEAD" && tipo.includes("text/html")) {
        responderHtml(respuesta, res, carpeta);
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
      setTimeout(() => reenviar(req, res, carpeta, false), 250);
      return;
    }
    errorOpenCode(res, `(${err.code || err.message})`);
  });

  if (cuerpo) {
    upstream.end(cuerpo);
  } else {
    req.pipe(upstream);
  }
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

function tipoInterfaz(nombre) {
  if (/^(wlan|eth|ap|rndis|usb|wifi)/i.test(nombre)) return "red";
  if (/^(tun|tap|wg|ppp|utun|vpn)/i.test(nombre)) return "vpn";
  return "otra";
}

function ipsLocales() {
  const todas = [];
  const ifaces = os.networkInterfaces();
  for (const [nombre, lista] of Object.entries(ifaces)) {
    // dummy, p2p y similares no llevan a ninguna parte desde el PC.
    // Los datos moviles (rmnet) no son alcanzables desde otros equipos.
    if (/^(dummy|p2p|ip6tnl|lo|rmnet|ccmni|pdp|clat|v4-)/i.test(nombre)) continue;
    for (const iface of lista || []) {
      if (iface.family === "IPv4" && !iface.internal) {
        todas.push({ nombre, ip: iface.address, tipo: tipoInterfaz(nombre) });
      }
    }
  }

  // Primero la red normal (Wi-Fi, Ethernet, punto de acceso), luego la VPN y
  // al final cualquier otra. Asi el PC ve las dos opciones si hay VPN.
  const orden = { red: 0, vpn: 1, otra: 2 };
  const prioridad = (nombre) => {
    const m = nombre.match(/^(wlan|eth|ap|rndis|usb)/i);
    if (!m) return 9;
    return ["wlan", "eth", "ap", "rndis", "usb"].indexOf(m[1].toLowerCase());
  };

  return todas.sort(
    (a, b) =>
      orden[a.tipo] - orden[b.tipo] ||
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
    const ips = ipsLocales();
    res.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    });
    res.end(
      JSON.stringify({
        conector: true,
        opencode: Boolean(target),
        version: 3,
        appVersion: VERSION,
        interfaz: "escritorio",
        vpn: ips.some((x) => x.tipo === "vpn"),
        ips: ips.map(({ nombre, ip, tipo }) => ({ nombre, ip, tipo })),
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

  if (ruta === "/__bar.js") {
    res.writeHead(200, {
      "content-type": "application/javascript; charset=utf-8",
      "cache-control": "public, max-age=86400",
    });
    res.end(BARRA_JS);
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
      "set-cookie": [
        `${COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`,
        borrarCookieCarpeta(),
      ],
      location: "/",
    });
    res.end();
    return;
  }

  if (!cookieValida(req)) {
    // Las rutas /__api/* siempre hablan JSON: nunca devuelven la pagina de
    // login (asi un cliente no confunde HTML con una respuesta valida).
    if (ruta.startsWith("/__api/")) {
      res.writeHead(401, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end(JSON.stringify({ ok: false, error: "Clave requerida" }));
      return;
    }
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
      res.end(JSON.stringify({ ok: false, error: "Clave requerida" }));
    }
    return;
  }

  // Preguntar la carpeta cada vez que el lanzador del PC abre el conector.
  if (
    ruta === "/" &&
    url.searchParams.get("preguntar") === "1" &&
    (req.method === "GET" || req.method === "HEAD")
  ) {
    res.writeHead(303, {
      "set-cookie": borrarCookieCarpeta(),
      location: "/",
      "cache-control": "no-store",
    });
    res.end();
    return;
  }

  // La pantalla antigua de carpetas ahora es la misma interfaz nueva.
  if (ruta === "/__work") {
    res.writeHead(303, { location: "/", "cache-control": "no-store" });
    res.end();
    return;
  }

  if (ruta.startsWith("/__api/")) {
    const manejado = await manejarApi(req, res, url);
    if (manejado) return;
    enviarJson(res, 404, { ok: false, error: "No existe" });
    return;
  }

  if (ruta.startsWith("/__ui/")) {
    const nombre = ruta.slice("/__ui/".length);
    if (!/^[A-Za-z0-9._-]+$/.test(nombre)) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("No existe");
      return;
    }
    const abs = path.join(UI_DIR, nombre);
    let st = null;
    try {
      st = fs.statSync(abs);
    } catch {
      st = null;
    }
    if (!st || !st.isFile()) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("No existe");
      return;
    }
    const tipos = {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".js": "application/javascript; charset=utf-8",
      ".svg": "image/svg+xml",
      ".png": "image/png",
      ".ico": "image/x-icon",
      ".json": "application/json; charset=utf-8",
    };
    res.writeHead(200, {
      "content-type": tipos[path.extname(nombre)] || "application/octet-stream",
      "content-length": String(st.size),
      "cache-control": "no-store",
      "x-frame-options": "DENY",
    });
    fs.createReadStream(abs).pipe(res);
    return;
  }

  if (ruta === "/favicon.ico") {
    res.writeHead(204);
    res.end();
    return;
  }

  const carpeta = carpetaDeCookie(req);
  const esDocumento =
    (req.headers.accept || "").includes("text/html") ||
    req.headers["sec-fetch-dest"] === "document";

  // La interfaz de escritorio se sirve siempre; si no hay carpeta, la propia
  // pagina muestra el selector de proyectos.
  if (
    ruta === "/" &&
    esDocumento &&
    (req.method === "GET" || req.method === "HEAD")
  ) {
    let html = "";
    try {
      html = fs.readFileSync(path.join(UI_DIR, "index.html"), "utf8");
    } catch {
      res.writeHead(500, { "content-type": "text/html; charset=utf-8" });
      res.end(paginaError("Falta la interfaz", "No se encontro la carpeta <code>ui/</code> del conector."));
      return;
    }
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-frame-options": "DENY",
    });
    res.end(req.method === "HEAD" ? "" : html);
    return;
  }

  reenviar(req, res, carpeta);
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
    for (const { nombre, ip, tipo } of ips) {
      const etiqueta =
        tipo === "vpn" ? "  (VPN)" : tipo === "otra" ? "  (otra red)" : "";
      console.log(`  En el PC abre:  http://${ip}:${PUERTO}${etiqueta}`);
      console.log(`  (interfaz ${nombre})`);
      console.log("");
    }
    if (ips.some((x) => x.tipo === "vpn")) {
      console.log("  Hay una VPN activa: usa la direccion de la VPN solo si el PC");
      console.log("  tambien esta dentro de esa VPN. Si no, usa la de la Wi-Fi.");
      console.log("");
    }
  }
  console.log(`  Clave de acceso:  ${CLAVE}`);
  console.log("");
  console.log("  Al entrar desde el PC se pregunta donde crear los archivos.");
  console.log("  Deja AntiGem abierto. Para apagar: bash detener.sh");
  console.log("==============================================");
  console.log("");
});

// Limites de HTTP: evita conexiones lentas que nunca acaban de enviar las
// cabeceras (slowloris) y deja acotado el tiempo de cada peticion.
servidor.requestTimeout = 120_000;
servidor.headersTimeout = 30_000;
servidor.keepAliveTimeout = 10_000;
servidor.maxHeadersCount = 100;

// Al cerrar, terminar limpio.
for (const senal of ["SIGINT", "SIGTERM"]) {
  process.on(senal, () => {
    console.log("\nConector detenido.");
    servidor.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000).unref();
  });
}
