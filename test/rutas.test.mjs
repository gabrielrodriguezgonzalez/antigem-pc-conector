import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { rutaSegura, relativa, realDeRuta } from "../lib/rutas.mjs";

function baseTemporal() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "antigem-rutas-"));
}

test("rutaSegura acepta archivos dentro de la carpeta", () => {
  const base = baseTemporal();
  fs.mkdirSync(path.join(base, "sub"));
  fs.writeFileSync(path.join(base, "sub", "a.txt"), "hola");

  const abs = rutaSegura(base, "sub/a.txt");
  assert.equal(abs, fs.realpathSync(path.join(base, "sub", "a.txt")));

  // Tambien acepta una ruta que aun no existe (se va a crear).
  const nuevo = rutaSegura(base, "sub/nuevo.txt");
  assert.equal(nuevo, path.join(fs.realpathSync(path.join(base, "sub")), "nuevo.txt"));
});

test("rutaSegura rechaza escapes y rutas prohibidas", () => {
  const base = baseTemporal();
  for (const mala of [
    "",
    "..",
    "../fuera.txt",
    "sub/../../fuera.txt",
    "/etc/passwd",
    ".git/config",
    "a\0b",
  ]) {
    assert.equal(rutaSegura(base, mala), null, `deberia rechazar: ${mala}`);
  }
});

test("rutaSegura resuelve symlinks y rechaza los que salen fuera", (t) => {
  const base = baseTemporal();
  const fuera = baseTemporal();
  fs.writeFileSync(path.join(fuera, "secreto.txt"), "no");

  try {
    fs.symlinkSync(fuera, path.join(base, "enlace"), "dir");
  } catch {
    t.skip("este sistema de archivos no permite symlinks");
    return;
  }

  assert.equal(rutaSegura(base, "enlace/secreto.txt"), null);

  // Un symlink que apunta dentro si es valido.
  fs.mkdirSync(path.join(base, "real"));
  fs.writeFileSync(path.join(base, "real", "ok.txt"), "ok");
  try {
    fs.symlinkSync(path.join(base, "real"), path.join(base, "dentro"), "dir");
    assert.equal(
      rutaSegura(base, "dentro/ok.txt"),
      fs.realpathSync(path.join(base, "real", "ok.txt")),
    );
  } catch {
    t.skip("este sistema de archivos no permite symlinks");
  }
});

test("realDeRuta resuelve el ancestro existente de una ruta nueva", () => {
  const base = baseTemporal();
  const nueva = path.join(base, "a", "b", "c.txt");
  assert.equal(realDeRuta(nueva), path.join(fs.realpathSync(base), "a", "b", "c.txt"));
});

test("relativa usa barras normales", () => {
  const base = path.join(path.sep, "tmp", "base");
  const abs = path.join(base, "sub", "a.txt");
  assert.equal(relativa(base, abs), "sub/a.txt");
});
