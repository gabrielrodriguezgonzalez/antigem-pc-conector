/**
 * Arbol de archivos del proyecto.
 *
 * Todo es asincrono (fs.promises) para no bloquear el bucle de eventos con
 * carpetas grandes. Los hashes se calculan en lotes de 8 y se reutilizan si el
 * tamano y la fecha no cambiaron.
 */

import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { relativa } from "./rutas.mjs";

export const IGNORAR = new Set([
  ".git",
  "node_modules",
  ".next",
  "dist",
  "build",
  ".cache",
  "__pycache__",
  ".gradle",
  ".dart_tool",
  ".idea",
  ".venv",
  "venv",
  "Pods",
  "vendor",
  "target",
  ".expo",
]);

export const MAX_ARCHIVOS_ARBOL = 2500;
export const MAX_PROFUNDIDAD = 14;
export const MAX_TAMANO_TEXTO = 12 * 1024 * 1024;
export const MAX_TAMANO_SYNC = 8 * 1024 * 1024;

const cacheHash = new Map();
const LOTE_HASH = 8;

export async function hashArchivo(abs, stats) {
  const clave = `${stats.size}:${Math.trunc(stats.mtimeMs)}`;
  const guardado = cacheHash.get(abs);
  if (guardado && guardado.clave === clave) return guardado.hash;
  try {
    const buffer = await fsp.readFile(abs);
    const h = crypto.createHash("sha1").update(buffer).digest("hex");
    cacheHash.set(abs, { clave, hash: h });
    if (cacheHash.size > 6000) cacheHash.clear();
    return h;
  } catch {
    return "";
  }
}

export async function listarArbol(carpeta) {
  const pendientes = [];
  let truncado = false;
  const pila = [{ abs: carpeta, nivel: 0 }];

  while (pila.length && pendientes.length < MAX_ARCHIVOS_ARBOL) {
    const { abs, nivel } = pila.pop();
    if (nivel > MAX_PROFUNDIDAD) {
      truncado = true;
      continue;
    }

    let entradas;
    try {
      entradas = await fsp.readdir(abs, { withFileTypes: true });
    } catch {
      continue;
    }

    entradas.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name, "es");
    });

    for (const e of entradas) {
      if (pendientes.length >= MAX_ARCHIVOS_ARBOL) {
        truncado = true;
        break;
      }
      if (
        e.name.startsWith(".") &&
        e.name !== ".gitignore" &&
        e.name !== ".env.example"
      ) {
        if (e.isDirectory() || IGNORAR.has(e.name)) continue;
      }
      if (IGNORAR.has(e.name)) continue;

      const hijo = path.join(abs, e.name);
      if (e.isDirectory()) {
        pila.push({ abs: hijo, nivel: nivel + 1 });
        continue;
      }
      if (!e.isFile()) continue;

      try {
        const st = await fsp.stat(hijo);
        pendientes.push({ hijo, st });
      } catch {
        // El archivo pudo desaparecer mientras se recorria.
      }
    }
  }

  // Si quedo alguna carpeta sin abrir (se alcanzo el limite justo al final de
  // otra), el arbol esta incompleto: hay que avisarlo para que la interfaz no
  // interprete como borrados los archivos que no aparecen.
  if (pila.length > 0) truncado = true;

  const archivos = [];
  for (let i = 0; i < pendientes.length; i += LOTE_HASH) {
    const lote = pendientes.slice(i, i + LOTE_HASH);
    const hechos = await Promise.all(
      lote.map(async ({ hijo, st }) => {
        const grande = st.size > 4 * 1024 * 1024;
        return {
          p: relativa(carpeta, hijo),
          s: st.size,
          m: Math.trunc(st.mtimeMs),
          h: grande ? `g:${st.size}` : await hashArchivo(hijo, st),
          g: grande,
        };
      }),
    );
    archivos.push(...hechos);
  }

  archivos.sort((a, b) => a.p.localeCompare(b.p, "es"));
  return { archivos, truncado };
}
