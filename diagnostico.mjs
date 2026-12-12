#!/usr/bin/env node
/**
 * Informe de diagnostico del conector y del relay de modelos.
 *
 * Uso:
 *   node diagnostico.mjs           informe legible
 *   node diagnostico.mjs --json    JSON completo (para el panel o scripts)
 *
 * No cambia nada: solo lee archivos, procesos y hace sondas de red.
 */

import { comprobarSistema, informeTexto } from "./lib/diagnostico.mjs";

const JSON_SALIDA = process.argv.includes("--json");

try {
  const informe = await comprobarSistema();
  if (JSON_SALIDA) {
    process.stdout.write(JSON.stringify({ ok: true, ...informe }, null, 2) + "\n");
  } else {
    process.stdout.write(informeTexto(informe));
  }
  process.exit(informe.estado === "error" ? 1 : 0);
} catch (err) {
  const mensaje = err instanceof Error ? err.stack || err.message : String(err);
  if (JSON_SALIDA) {
    process.stdout.write(
      JSON.stringify({ ok: false, error: mensaje }, null, 2) + "\n",
    );
  } else {
    console.error("No se pudo completar el diagnostico:");
    console.error(mensaje);
  }
  process.exit(2);
}
