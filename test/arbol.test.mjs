import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  IGNORAR,
  MAX_ARCHIVOS_ARBOL,
  listarArbol,
  hashArchivo,
} from "../lib/arbol.mjs";

function arbolDePrueba() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "antigem-arbol-"));
  fs.writeFileSync(path.join(base, "a.txt"), "uno");
  fs.mkdirSync(path.join(base, "sub"));
  fs.writeFileSync(path.join(base, "sub", "b.txt"), "dos");
  fs.mkdirSync(path.join(base, "node_modules"));
  fs.writeFileSync(path.join(base, "node_modules", "x.js"), "no");
  fs.mkdirSync(path.join(base, ".git"));
  fs.writeFileSync(path.join(base, ".git", "config"), "no");
  fs.writeFileSync(path.join(base, ".gitignore"), "node_modules/");
  fs.writeFileSync(path.join(base, ".oculto.txt"), "visible");
  return base;
}

test("listarArbol lista archivos y omite carpetas ignoradas", async () => {
  const base = arbolDePrueba();
  const { archivos, truncado } = await listarArbol(base);
  const rutas = archivos.map((a) => a.p).sort();

  assert.deepEqual(rutas, [".gitignore", ".oculto.txt", "a.txt", "sub/b.txt"]);
  assert.equal(truncado, false);
  for (const a of archivos) {
    assert.equal(typeof a.s, "number");
    assert.equal(typeof a.m, "number");
    assert.match(a.h, /^[0-9a-f]{40}$/);
  }
  assert.ok(IGNORAR.has("node_modules"));
});

test("listarArbol marca truncado al pasar el limite", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "antigem-arbol-"));
  for (let i = 0; i < MAX_ARCHIVOS_ARBOL + 5; i++) {
    fs.writeFileSync(path.join(base, `f${i}.txt`), "x");
  }
  const { archivos, truncado } = await listarArbol(base);
  assert.equal(archivos.length, MAX_ARCHIVOS_ARBOL);
  assert.equal(truncado, true);
});

test("hashArchivo reutiliza el hash si no cambia el tamano ni la fecha", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "antigem-arbol-"));
  const archivo = path.join(base, "a.txt");
  fs.writeFileSync(archivo, "hola");
  const st1 = fs.statSync(archivo);

  const h1 = await hashArchivo(archivo, st1);
  const h2 = await hashArchivo(archivo, st1);
  assert.equal(h1, h2);
  assert.match(h1, /^[0-9a-f]{40}$/);

  fs.writeFileSync(archivo, "hola mundo");
  const st2 = fs.statSync(archivo);
  const h3 = await hashArchivo(archivo, st2);
  assert.notEqual(h1, h3);
});
