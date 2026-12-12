/**
 * Panel web de diagnostico del conector v2.
 *
 * Se sirve solo con la cookie de sesion ya validada. Todo va incrustado (sin
 * CDN): funciona en la red local aunque el telefono no tenga Internet.
 */

export function paginaPanel({ version = "2.0.0", puerto = 4096 } = {}) {
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Panel · AntiGem PC Connector</title>
<style>
  :root { color-scheme: dark; --fondo:#070b13; --panel:#101a2b; --panel2:#0b1321;
    --borde:#243550; --texto:#e6edf7; --suave:#9db0c9; --azul:#38bdf8; --ok:#34d399;
    --aviso:#fbbf24; --error:#fb7185; }
  * { box-sizing: border-box; }
  body { margin:0; background: radial-gradient(120% 80% at 50% 0%, #142138 0%, #0b1220 55%, #070b13 100%);
    color:var(--texto); font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    min-height:100vh; padding:20px; }
  a { color:var(--azul); }
  header { max-width:1040px; margin:0 auto 18px; display:flex; flex-wrap:wrap; gap:12px;
    align-items:center; justify-content:space-between; }
  .marca { display:flex; align-items:center; gap:10px; }
  .punto { width:11px; height:11px; border-radius:50%; background:var(--azul);
    box-shadow:0 0 0 5px rgba(56,189,248,.14); }
  .marca b { font-size:18px; letter-spacing:-.02em; }
  .marca small { color:var(--suave); display:block; font-weight:400; margin-top:2px; }
  nav { display:flex; gap:10px; flex-wrap:wrap; }
  nav a { text-decoration:none; padding:8px 12px; border:1px solid var(--borde);
    border-radius:9px; background:var(--panel2); font-size:14px; }
  nav a:hover { border-color:var(--azul); }
  main { max-width:1040px; margin:0 auto; display:grid; gap:18px; }
  .tarjetas { display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:10px; }
  .tarjeta { background:var(--panel); border:1px solid var(--borde); border-radius:14px;
    padding:14px 16px; }
  .tarjeta .nombre { color:var(--suave); font-size:12px; text-transform:uppercase;
    letter-spacing:.08em; margin-bottom:6px; }
  .tarjeta .valor { font-size:16px; font-weight:650; overflow-wrap:anywhere; }
  .tarjeta .extra { color:var(--suave); font-size:12.5px; margin-top:5px; overflow-wrap:anywhere; }
  .ok { color:var(--ok); } .aviso { color:var(--aviso); } .error { color:var(--error); }
  .apagado { color:var(--suave); }
  section { background:var(--panel); border:1px solid var(--borde); border-radius:16px; padding:18px; }
  section h2 { margin:0 0 12px; font-size:16px; letter-spacing:-.01em; }
  .barra { display:flex; flex-wrap:wrap; gap:10px; margin-bottom:14px; }
  button { padding:10px 14px; border-radius:9px; border:1px solid var(--borde);
    background:#16243a; color:var(--texto); font-size:14px; font-weight:600; cursor:pointer; }
  button:hover { border-color:var(--azul); }
  button.primario { background:var(--azul); border-color:var(--azul); color:#04121f; }
  button.peligro { background:#3a1620; border-color:#67242f; color:#ffb8c2; }
  button:disabled { opacity:.55; cursor:wait; }
  .veredicto { padding:12px 14px; border-radius:11px; margin-bottom:14px; font-size:14px;
    background:var(--panel2); border:1px solid var(--borde); line-height:1.5; }
  .veredicto.ok { border-color:#14532d; background:#0b1f16; color:#bbf7d0; }
  .veredicto.aviso { border-color:#78350f; background:#211405; color:#fde68a; }
  .veredicto.error { border-color:#7f1d1d; background:#240c10; color:#fecdd3; }
  .comprobacion { border-top:1px solid var(--borde); padding:12px 0; }
  .comprobacion:first-of-type { border-top:0; }
  .comprobacion .titulo { font-weight:650; font-size:14.5px; display:flex; gap:8px;
    align-items:baseline; }
  .comprobacion .estado { font-size:11px; text-transform:uppercase; letter-spacing:.06em; }
  .comprobacion p { margin:5px 0 0; color:var(--suave); font-size:13.5px; line-height:1.55; }
  .comprobacion .accion { color:#b9d9ee; }
  .fila { display:flex; flex-wrap:wrap; gap:10px; align-items:center; margin-bottom:10px; }
  select { padding:9px 11px; border-radius:8px; border:1px solid var(--borde);
    background:var(--panel2); color:var(--texto); font-size:14px; }
  pre { margin:0; padding:13px; background:#060a11; border:1px solid var(--borde);
    border-radius:10px; font-size:12.5px; line-height:1.5; overflow:auto; max-height:420px;
    white-space:pre-wrap; word-break:break-word; }
  .nota { color:var(--suave); font-size:12.5px; line-height:1.55; margin:10px 0 0; }
  .aviso-accion { margin-top:12px; font-size:13.5px; color:var(--suave); }
  @media (max-width:520px) {
    body { padding:14px; }
    header { align-items:flex-start; }
    section { padding:14px; }
  }
</style>
</head>
<body>
<header>
  <div class="marca">
    <span class="punto"></span>
    <div>
      <b>AntiGem PC Connector</b>
      <small>v${version} · puerto ${puerto} · solo red local</small>
    </div>
  </div>
  <nav>
    <a href="/">Abrir OpenCode</a>
    <a href="/__logout">Salir</a>
  </nav>
</header>

<main>
  <div class="tarjetas" id="tarjetas"></div>

  <section>
    <h2>Acciones</h2>
    <div class="barra">
      <button class="primario" id="btnActualizar">Actualizar todo</button>
      <button id="btnDirecto">Modelos directos</button>
      <button class="peligro" id="btnKill">Kill switch</button>
    </div>
    <p class="nota">
      <b>Modelos directos</b> quita el modo “PC” del relay sin cortar el conector.
      <b>Kill switch</b> detiene el conector, deja los modelos en directo y
      mantiene vivo el relay para que el agente actual no pierda Internet.
      Ninguno de los dos modifica <code>~/.zprofile</code>.
    </p>
    <div class="aviso-accion" id="mensajeAccion"></div>
  </section>

  <section>
    <h2>Diagnóstico</h2>
    <div id="veredicto" class="veredicto">Cargando…</div>
    <div id="comprobaciones"></div>
  </section>

  <section>
    <h2>Registros</h2>
    <div class="fila">
      <select id="selLog">
        <option value="conector">Conector</option>
        <option value="relay">Relay de modelos</option>
        <option value="mcp">MCP</option>
        <option value="todo">Todos</option>
      </select>
      <button id="btnLogs">Ver registro</button>
      <label class="nota" style="margin:0"><input type="checkbox" id="chkSeguir"> actualizar cada 5 s</label>
    </div>
    <pre id="logs">(pulsa “Ver registro”)</pre>
  </section>
</main>

<script>
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var seguimiento = null;

  function texto(nodo, valor) { nodo.textContent = valor == null ? "" : String(valor); }

  function tarjeta(nombre, valor, clase, extra) {
    var d = document.createElement("div");
    d.className = "tarjeta";
    var n = document.createElement("div"); n.className = "nombre"; texto(n, nombre);
    var v = document.createElement("div"); v.className = "valor " + (clase || ""); texto(v, valor);
    d.appendChild(n); d.appendChild(v);
    if (extra) { var e = document.createElement("div"); e.className = "extra"; texto(e, extra); d.appendChild(e); }
    return d;
  }

  function pintarEstado(d) {
    var c = d.conector || {};
    var r = d.relay || null;
    var rc = d.relayConfig || {};
    var tarjetas = $("tarjetas");
    tarjetas.textContent = "";

    tarjetas.appendChild(tarjeta(
      "Conector",
      c.conector ? "Activo" : "Sin respuesta",
      c.conector ? "ok" : "error",
      "Puerto " + (c.puerto || d.puerto || "?")
    ));
    tarjetas.appendChild(tarjeta(
      "OpenCode",
      c.opencode ? "Activo" : "No detectado",
      c.opencode ? "ok" : "aviso",
      c.opencode ? "Listo para el PC" : "Abre OpenCode en AntiGem"
    ));
    tarjetas.appendChild(tarjeta(
      "Supervisor",
      d.supervisor ? "PID " + d.supervisor : "No",
      d.supervisor ? "ok" : (d.detenido ? "apagado" : "aviso"),
      "Responsable de reiniciar el servidor"
    ));
    tarjetas.appendChild(tarjeta(
      "Servidor",
      d.servidor ? "PID " + d.servidor : "No",
      d.servidor ? "ok" : (d.detenido ? "apagado" : "aviso"),
      "Expone la interfaz al PC"
    ));
    tarjetas.appendChild(tarjeta(
      "Relay de modelos",
      r && r.ok ? (r.activo ? "Por el PC" : "Directo") : "Apagado",
      r && r.ok ? "ok" : "apagado",
      r && r.ok ? (r.pc || "sin PC") : "No hace falta si no usas la VPN del PC"
    ));
    var vpn = rc.activo ? ("Activado · " + (rc.pc || "sin PC")) : "Directo";
    var notaVpn = "";
    if (rc.activo) notaVpn = "";
    else if (rc.autocorte && rc.autocorte.motivo) notaVpn = "Autocorte: " + rc.autocorte.motivo;
    else if (rc.manual && rc.manual.motivo) notaVpn = "Desactivado: " + rc.manual.motivo;
    tarjetas.appendChild(tarjeta(
      "Modelos por VPN del PC",
      vpn,
      rc.activo ? (r && r.ok ? "ok" : "error") : "apagado",
      notaVpn
    ));
    tarjetas.appendChild(tarjeta(
      "Parada manual",
      d.detenido ? "Sí" : "No",
      d.detenido ? "aviso" : "ok",
      d.detenido ? "Ejecuta iniciar.sh para volver" : "Arranca con AntiGem"
    ));

    var ips = (c.ips || []).filter(function (x) { return x.tipo === "red"; });
    if (ips.length) {
      tarjetas.appendChild(tarjeta(
        "URL para el PC",
        ips.map(function (x) { return "http://" + x.ip + ":" + (c.puerto || d.puerto); }).join("  ·  "),
        "ok",
        ips.map(function (x) { return x.nombre; }).join(", ")
      ));
    }
  }

  function pintarDiagnostico(d) {
    var veredicto = $("veredicto");
    veredicto.className = "veredicto " + (d.estado || "");
    texto(veredicto, (d.estado ? d.estado.toUpperCase() + " · " : "") + (d.resumen || "Sin datos"));
    var caja = $("comprobaciones");
    caja.textContent = "";
    (d.comprobaciones || []).forEach(function (c) {
      var div = document.createElement("div");
      div.className = "comprobacion";
      var t = document.createElement("div");
      t.className = "titulo";
      var e = document.createElement("span");
      e.className = "estado " + c.estado;
      texto(e, c.estado === "ok" ? "OK" : c.estado);
      var titulo = document.createElement("span");
      texto(titulo, c.titulo || "");
      t.appendChild(e); t.appendChild(titulo);
      div.appendChild(t);
      var p = document.createElement("p"); texto(p, c.detalle || ""); div.appendChild(p);
      if (c.accion) {
        var a = document.createElement("p"); a.className = "accion";
        texto(a, "→ " + c.accion); div.appendChild(a);
      }
      caja.appendChild(div);
    });
  }

  function aviso(textoMensaje, esError) {
    var m = $("mensajeAccion");
    m.className = "aviso-accion " + (esError ? "error" : "ok");
    texto(m, textoMensaje);
  }

  function pedir(url, opciones) {
    return fetch(url, Object.assign({ cache: "no-store" }, opciones || {}))
      .then(function (r) {
        return r.json().then(function (d) {
          if (!r.ok || d.ok === false) throw new Error(d.error || ("HTTP " + r.status));
          return d;
        });
      });
  }

  function cargarEstado() {
    return pedir("/__api/estado").then(pintarEstado).catch(function (e) {
      aviso("No se pudo leer el estado: " + e.message, true);
    });
  }

  function cargarDiagnostico() {
    $("veredicto").className = "veredicto";
    texto($("veredicto"), "Analizando…");
    return pedir("/__api/diagnostico").then(pintarDiagnostico).catch(function (e) {
      $("veredicto").className = "veredicto error";
      texto($("veredicto"), "No se pudo completar el diagnóstico: " + e.message);
    });
  }

  function cargarLogs() {
    var nombre = $("selLog").value;
    var lineas = nombre === "todo" ? 120 : 250;
    var pre = $("logs");
    texto(pre, "Leyendo…");
    return pedir("/__api/logs?nombre=" + encodeURIComponent(nombre) + "&lineas=" + lineas)
      .then(function (d) { texto(pre, d.texto || "(vacío)"); pre.scrollTop = pre.scrollHeight; })
      .catch(function (e) { texto(pre, "No se pudo leer el registro: " + e.message); });
  }

  function activarBoton(boton, activo) {
    boton.disabled = activo;
  }

  function conBoton(boton, fn) {
    return function () {
      activarBoton(boton, true);
      Promise.resolve(fn()).finally(function () { activarBoton(boton, false); });
    };
  }

  $("btnActualizar").addEventListener("click", conBoton($("btnActualizar"), function () {
    aviso("Actualizando…");
    return Promise.all([cargarEstado(), cargarDiagnostico(), cargarLogs()])
      .then(function () { aviso("Listo."); });
  }));

  $("btnDirecto").addEventListener("click", conBoton($("btnDirecto"), function () {
    return pedir("/__api/directo", { method: "POST" })
      .then(function (d) { aviso(d.mensaje || "Modelos en directo."); return cargarEstado(); })
      .catch(function (e) { aviso("No se pudo cambiar: " + e.message, true); });
  }));

  $("btnKill").addEventListener("click", function () {
    if (!confirm("Esto detiene el conector. El teléfono y OpenCode siguen funcionando. ¿Continuar?")) return;
    var boton = $("btnKill");
    activarBoton(boton, true);
    pedir("/__api/killswitch", { method: "POST" })
      .then(function (d) {
        aviso(d.mensaje || "Kill switch activado. Puedes cerrar esta pestaña.", false);
      })
      .catch(function (e) {
        aviso("No se pudo activar: " + e.message, true);
        activarBoton(boton, false);
      });
  });

  $("btnLogs").addEventListener("click", conBoton($("btnLogs"), cargarLogs));
  $("selLog").addEventListener("change", cargarLogs);
  $("chkSeguir").addEventListener("change", function (e) {
    if (seguimiento) { clearInterval(seguimiento); seguimiento = null; }
    if (e.target.checked) {
      cargarLogs();
      seguimiento = setInterval(cargarLogs, 5000);
    }
  });

  cargarEstado();
  cargarDiagnostico();
})();
</script>
</body>
</html>`;
}
