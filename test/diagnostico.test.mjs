import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  analizar,
  colaArchivo,
  leerBloqueProxy,
  ponerBloqueProxy,
  quitarBloqueProxy,
  ultimoErrorRelay,
} from "../lib/diagnostico.mjs";

const PERFIL = [
  "export PATH=/usr/bin",
  "",
  "# >>> AntiGem proxy de modelos >>>",
  "export HTTPS_PROXY=http://127.0.0.1:8898",
  "export https_proxy=http://127.0.0.1:8898",
  "fi",
  "# <<< AntiGem proxy de modelos <<<",
  "",
  "alias ll=ls",
].join("\n");

function base(extra = {}) {
  return {
    relay: { ok: true, activo: false, pc: "", autocorte: "" },
    configRelay: { activo: false, pc: "" },
    perfil: { presente: false, vars: {} },
    entorno: { https: "http://127.0.0.1:8898" },
    agente: {
      encontrado: true,
      pids: [123],
      usaProxy: true,
      proxy: "http://127.0.0.1:8898",
    },
    directo: { ok: true, host: "models.opencode.ai", ms: 40, error: "" },
    porRelay: { ok: true, host: "models.opencode.ai", ms: 80 },
    pc: { configurado: false },
    ...extra,
  };
}

function buscar(informe, id) {
  return informe.comprobaciones.find((c) => c.id === id);
}

test("leerBloqueProxy detecta el bloque y sus variables", () => {
  const bloque = leerBloqueProxy(PERFIL);
  assert.equal(bloque.presente, true);
  assert.equal(bloque.vars.HTTPS_PROXY, "http://127.0.0.1:8898");

  const sin = leerBloqueProxy("export PATH=/usr/bin\n");
  assert.equal(sin.presente, false);
  assert.deepEqual(sin.vars, {});
});

test("quitarBloqueProxy deja el perfil limpio y es idempotente", () => {
  const limpio = quitarBloqueProxy(PERFIL);
  assert.equal(limpio.includes("AntiGem proxy de modelos"), false);
  assert.match(limpio, /alias ll=ls/);
  assert.equal(quitarBloqueProxy(limpio), limpio);
});

test("ponerBloqueProxy instala el bloque una sola vez", () => {
  const uno = ponerBloqueProxy("export PATH=/usr/bin\n", { dir: "/x", node: "node" });
  const dos = ponerBloqueProxy(uno, { dir: "/x", node: "node" });
  assert.equal((dos.match(/AntiGem proxy de modelos >>>/g) || []).length, 1);
  assert.match(dos, /export HTTPS_PROXY=http:\/\/127\.0\.0\.1:8898/);
  assert.match(dos, /proxy-modelos\.mjs/);
});

test("analizar: todo correcto", () => {
  const informe = analizar(base());
  assert.equal(informe.estado, "ok");
  assert.match(informe.resumen, /Todo correcto/);
  assert.equal(buscar(informe, "relay").estado, "ok");
});

test("analizar: relay caido con el entorno apuntando a el es critico", () => {
  const informe = analizar(
    base({
      relay: null,
      porRelay: null,
      perfil: { presente: true, vars: { HTTPS_PROXY: "http://127.0.0.1:8898" } },
    }),
  );
  assert.equal(informe.estado, "error");
  assert.equal(buscar(informe, "relay").estado, "error");
  assert.equal(buscar(informe, "entorno").estado, "error");
  assert.equal(buscar(informe, "agente").estado, "error");
  assert.equal(buscar(informe, "perfil").estado, "error");
  assert.match(buscar(informe, "entorno").detalle, /ECONNREFUSED/);
});

test("analizar: relay caido sin proxy en el entorno no es error", () => {
  const informe = analizar(
    base({
      relay: null,
      porRelay: null,
      entorno: {},
      agente: { encontrado: true, pids: [1], usaProxy: false, proxy: "" },
    }),
  );
  // El relay caido sigue siendo un error operativo del conector...
  assert.equal(buscar(informe, "relay").estado, "error");
  // ...pero el agente y el terminal no dependen de el.
  assert.equal(buscar(informe, "entorno").estado, "ok");
  assert.equal(buscar(informe, "agente").estado, "ok");
});

test("analizar: modo PC activo y PC apagado es un aviso", () => {
  const informe = analizar(
    base({
      relay: { ok: true, activo: true, pc: "http://192.168.1.102:8888", autocorte: "" },
      configRelay: { activo: true, pc: "http://192.168.1.102:8888" },
      pc: {
        configurado: true,
        host: "192.168.1.102",
        puerto: 8888,
        tcp: { ok: false, error: "EHOSTUNREACH" },
      },
    }),
  );
  assert.equal(informe.estado, "aviso");
  assert.equal(buscar(informe, "pc").estado, "aviso");
  assert.match(buscar(informe, "pc").detalle, /sale directo/);
});

test("analizar: el relay responde pero no puede abrir el HTTPS", () => {
  const informe = analizar(
    base({
      porRelay: { ok: false, host: "models.opencode.ai", error: "ECONNRESET" },
    }),
  );
  assert.equal(informe.estado, "error");
  assert.match(buscar(informe, "porRelay").detalle, /no tiene acceso a la URL/);
});

test("analizar: autocorte del modo PC se muestra como aviso", () => {
  const informe = analizar(
    base({
      relay: {
        ok: true,
        activo: false,
        pc: "http://192.168.1.102:8888",
        autocorte: "3 fallos seguidos con el PC (2026-12-12T15:00:00.000Z)",
      },
      configRelay: { activo: false, pc: "http://192.168.1.102:8888" },
    }),
  );
  assert.equal(informe.estado, "aviso");
  assert.match(buscar(informe, "relay").detalle, /desactivo solo/);
});

test("ultimoErrorRelay ignora errores viejos y devuelve los recientes", () => {
  const ahora = Date.parse("2026-12-12T15:05:00.000Z");
  const log = [
    "2026-12-12T14:50:00.000Z PC no disponible (viejo)",
    "2026-12-12T15:04:00.000Z PC no disponible (PC sin respuesta); voy directo",
    "2026-12-12T15:04:30.000Z CONNECT models.opencode.ai:443 via directo",
  ].join("\n");
  assert.match(ultimoErrorRelay(log, ahora), /15:04:00/);
  assert.equal(
    ultimoErrorRelay("2026-12-12T14:00:00.000Z PC no disponible", ahora),
    "",
  );
});

test("colaArchivo devuelve las ultimas lineas", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "antigem-diag-"));
  const archivo = path.join(dir, "log.txt");
  fs.writeFileSync(archivo, Array.from({ length: 50 }, (_, i) => `linea ${i}`).join("\n"));
  const cola = colaArchivo(archivo, 5);
  assert.equal(cola.split("\n").length, 5);
  assert.match(cola, /linea 49$/);
  fs.rmSync(dir, { recursive: true, force: true });
});
