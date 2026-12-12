/**
 * Rutas seguras del conector.
 *
 * rutaSegura() resuelve enlaces simbolicos antes de comprobar el prefijo, de
 * modo que un symlink dentro del proyecto no pueda apuntar fuera de la carpeta
 * de trabajo. Si el destino aun no existe (se va a crear), resuelve el primer
 * ancestro que si existe.
 */

import fs from "node:fs";
import path from "node:path";

/** Resuelve la ruta real aunque el destino final aun no exista. */
export function realDeRuta(abs) {
  let actual = abs;
  const resto = [];
  for (;;) {
    try {
      return path.join(fs.realpathSync(actual), ...resto);
    } catch {
      const padre = path.dirname(actual);
      if (padre === actual) return null;
      resto.unshift(path.basename(actual));
      actual = padre;
    }
  }
}

export function rutaSegura(carpeta, rel) {
  if (typeof rel !== "string" || !rel || rel.includes("\0")) return null;
  // Las rutas del API son siempre relativas a la carpeta de trabajo.
  if (/^[\\/]/.test(rel) || /^[A-Za-z]:/.test(rel)) return null;
  const limpio = rel.replace(/\\/g, "/").replace(/^\/+/, "");
  const partes = limpio.split("/").filter(Boolean);
  if (partes.length === 0) return null;
  if (partes.some((p) => p === ".." || p === ".git")) return null;

  let base;
  try {
    base = fs.realpathSync(carpeta);
  } catch {
    base = path.resolve(carpeta);
  }

  const abs = path.resolve(base, partes.join("/"));
  if (abs !== base && !abs.startsWith(base + path.sep)) return null;

  const real = realDeRuta(abs);
  if (!real) return null;
  if (real !== base && !real.startsWith(base + path.sep)) return null;
  return real;
}

export function relativa(carpeta, abs) {
  return path.relative(carpeta, abs).split(path.sep).join("/");
}
