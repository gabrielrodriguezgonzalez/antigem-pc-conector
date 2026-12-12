#!/usr/bin/env node
/*
 * Diagnostico del conector, del relay y del entorno del agente.
 *
 * Uso:
 *   node diagnostico.mjs           Informe legible
 *   node diagnostico.mjs --json    Informe en JSON
 *   bash diagnostico.sh            Lo mismo, desde el terminal
 *
 * Sale con codigo 2 si hay un problema critico (por ejemplo, el relay caido
 * con HTTP(S)_PROXY apuntando a el), y con 0 en cualquier otro caso.
 */

import { comprobarSistema, informeTexto } from "./lib/diagnostico.mjs";

const JSON_SALIDA = process.argv.includes("--json");

try {
  const informe = await comprobarSistema();
  if (JSON_SALIDA) {
    console.log(JSON.stringify(informe, null, 2));
  } else {
    console.log(informeTexto(informe));
  }
  process.exit(informe.estado === "error" ? 2 : 0);
} catch (e) {
  if (JSON_SALIDA) {
    console.log(JSON.stringify({ estado: "error", resumen: e.message, comprobaciones: [] }, null, 2));
  } else {
    console.error(`No se pudo completar el diagnostico: ${e.message}`);
  }
  process.exit(2);
}
