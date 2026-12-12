/* AntiGem · interfaz de escritorio del conector
   Habla directamente con la API de OpenCode a traves del conector. */

"use strict";

const $ = (sel, raiz = document) => raiz.querySelector(sel);
const $$ = (sel, raiz = document) => [...raiz.querySelectorAll(sel)];

const S = {
  estado: null,
  sesiones: [],
  sesion: null,
  mensajes: [],
  modelos: [],
  vista: "chat",
  carpeta: "",
  firmaChat: "",
  busy: false,
  permiso: null,
  archivos: [],
  archivoActual: "",
  textoOriginal: "",
  sucio: false,
  repo: null,
  pcHandle: null,
  pcPermiso: "sin",
  pcSync: false,
  pcUltima: 0,
  pcUltimoIntento: 0,
  pcResumen: null,
  diag: null,
  diagCuando: 0,
  diagCargando: false,
  diagLogAuto: true,
  temporizadores: {},
  enviando: false,
};

const IGNORAR_PC = new Set([
  ".git", "node_modules", ".next", "dist", "build", ".cache", "__pycache__",
  ".gradle", ".dart_tool", ".idea", ".venv", "venv", "Pods", "vendor", "target", ".expo",
]);

const NOMBRES_TOOL = {
  shell: "Terminal",
  read: "Leer archivo",
  write: "Crear archivo",
  edit: "Editar archivo",
  glob: "Buscar archivos",
  grep: "Buscar texto",
  list: "Listar carpeta",
  webfetch: "Abrir web",
  task: "Subtarea",
  question: "Pregunta",
  todowrite: "Tareas",
  todoread: "Tareas",
  patch: "Aplicar cambios",
};

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

function esc(valor) {
  return String(valor ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
}

function fmtBytes(n) {
  if (!Number.isFinite(n) || n < 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function tiempoRel(ms) {
  if (!ms) return "";
  const seg = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (seg < 45) return "ahora";
  if (seg < 3600) return `hace ${Math.round(seg / 60)} min`;
  if (seg < 86400) return `hace ${Math.round(seg / 3600)} h`;
  if (seg < 86400 * 7) return `hace ${Math.round(seg / 86400)} d`;
  return new Date(ms).toLocaleDateString("es", { day: "2-digit", month: "short" });
}

function toast(texto, tipo = "") {
  const el = document.createElement("div");
  el.className = `toast ${tipo}`;
  el.textContent = texto;
  $("#toasts").appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity .25s";
    setTimeout(() => el.remove(), 260);
  }, 4200);
}

async function api(url, opciones = {}) {
  const respuesta = await fetch(url, {
    credentials: "same-origin",
    ...opciones,
  });
  const texto = await respuesta.text();
  let datos = null;
  try {
    datos = texto ? JSON.parse(texto) : {};
  } catch {
    throw new Error(texto.slice(0, 300) || `Error ${respuesta.status}`);
  }
  if (!respuesta.ok) {
    throw new Error(datos.error || datos.message || `Error ${respuesta.status}`);
  }
  return datos;
}

function apiJson(url, cuerpo, metodo = "POST") {
  return api(url, {
    method: metodo,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(cuerpo || {}),
  });
}

function base64DesdeBuffer(buffer) {
  const bytes = new Uint8Array(buffer);
  let binario = "";
  const trozo = 0x8000;
  for (let i = 0; i < bytes.length; i += trozo) {
    binario += String.fromCharCode(...bytes.subarray(i, i + trozo));
  }
  return btoa(binario);
}

function bufferDesdeBase64(b64) {
  const binario = atob(b64 || "");
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i);
  return bytes;
}

async function hashSha1(buffer) {
  const digest = await crypto.subtle.digest("SHA-1", buffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/* Modal sencillo */

function cerrarModal() {
  const modal = $("#modal");
  modal.hidden = true;
  modal.innerHTML = "";
}

function pedirTexto({ titulo, texto, valor = "", boton = "Aceptar", placeholder = "" }) {
  return new Promise((resolve) => {
    const modal = $("#modal");
    modal.hidden = false;
    modal.innerHTML = `
      <form class="modal-caja">
        <h3>${esc(titulo)}</h3>
        <p>${esc(texto || "")}</p>
        <input id="modal-input" value="${esc(valor)}" placeholder="${esc(placeholder)}"
               autocomplete="off" spellcheck="false">
        <div class="modal-acciones">
          <button class="btn" type="button" id="modal-cancelar">Cancelar</button>
          <button class="btn primario" type="submit">${esc(boton)}</button>
        </div>
      </form>`;
    const input = $("#modal-input");
    input.focus();
    input.select();
    $("#modal-cancelar").onclick = () => { cerrarModal(); resolve(null); };
    $("form", modal).onsubmit = (e) => {
      e.preventDefault();
      const v = input.value.trim();
      cerrarModal();
      resolve(v || null);
    };
  });
}

function confirmar({ titulo, texto, boton = "Confirmar", peligro = false }) {
  return new Promise((resolve) => {
    const modal = $("#modal");
    modal.hidden = false;
    modal.innerHTML = `
      <div class="modal-caja">
        <h3>${esc(titulo)}</h3>
        <p>${esc(texto || "")}</p>
        <div class="modal-acciones">
          <button class="btn" type="button" id="modal-cancelar">Cancelar</button>
          <button class="btn ${peligro ? "peligro" : "primario"}" type="button" id="modal-ok">${esc(boton)}</button>
        </div>
      </div>`;
    $("#modal-cancelar").onclick = () => { cerrarModal(); resolve(false); };
    $("#modal-ok").onclick = () => { cerrarModal(); resolve(true); };
  });
}

/* IndexedDB para recordar la carpeta del PC y lo ya sincronizado */

let dbPromesa = null;
function abrirDB() {
  if (dbPromesa) return dbPromesa;
  dbPromesa = new Promise((resolve, reject) => {
    const solicitud = indexedDB.open("antigem-pc", 1);
    solicitud.onupgradeneeded = () => {
      const db = solicitud.result;
      if (!db.objectStoreNames.contains("datos")) db.createObjectStore("datos");
    };
    solicitud.onsuccess = () => resolve(solicitud.result);
    solicitud.onerror = () => reject(solicitud.error);
  });
  return dbPromesa;
}

async function idbGet(clave) {
  const db = await abrirDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("datos", "readonly");
    const r = tx.objectStore("datos").get(clave);
    r.onsuccess = () => resolve(r.result ?? null);
    r.onerror = () => reject(r.error);
  });
}

async function idbSet(clave, valor) {
  const db = await abrirDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("datos", "readwrite");
    const r = tx.objectStore("datos").put(valor, clave);
    r.onsuccess = () => resolve(true);
    r.onerror = () => reject(r.error);
  });
}

async function idbDel(clave) {
  const db = await abrirDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("datos", "readwrite");
    const r = tx.objectStore("datos").delete(clave);
    r.onsuccess = () => resolve(true);
    r.onerror = () => reject(r.error);
  });
}

/* ------------------------------------------------------------------ */
/* Arranque                                                            */
/* ------------------------------------------------------------------ */

document.addEventListener("DOMContentLoaded", () => {
  conectarComponentes();
  cargarEstado().catch((err) => {
    $("#cargando").hidden = true;
    $("#inicio").hidden = false;
    toast(`No se pudo cargar: ${err.message}`, "malo");
  });
});

function conectarComponentes() {
  $$(".rail-btn[data-vista]").forEach((btn) => {
    btn.addEventListener("click", () => cambiarVista(btn.dataset.vista));
  });
  $("#btn-nueva-sesion").addEventListener("click", () => nuevaSesion());
  $("#btn-refrescar-sesiones").addEventListener("click", () => cargarSesiones(true));
  $("#btn-refrescar-chat").addEventListener("click", () => cargarChat(true));
  $("#btn-cambiar-proyecto").addEventListener("click", () => mostrarInicio(true));
  $("#btn-cambiar-proyecto-2").addEventListener("click", () => mostrarInicio(true));
  $("#form-chat").addEventListener("submit", enviarMensaje);
  $("#entrada").addEventListener("input", ajustarEntrada);
  $("#entrada").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      enviarMensaje(e);
    }
  });
  $("#btn-detener").addEventListener("click", detenerAgente);
  $("#selector-modelo").addEventListener("change", cambiarModelo);

  $("#btn-recargar-archivos").addEventListener("click", () => cargarArbol(true));
  $("#btn-nuevo-archivo").addEventListener("click", nuevoArchivo);
  $("#btn-guardar-archivo").addEventListener("click", guardarArchivo);
  $("#btn-borrar-archivo").addEventListener("click", borrarArchivo);
  $("#editor").addEventListener("input", () => {
    S.sucio = true;
    $("#btn-guardar-archivo").classList.remove("oculto");
    $("#editor-pie").textContent = `${$("#editor").value.length} caracteres · sin guardar`;
  });
  $("#editor").addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      guardarArchivo();
    }
  });

  $("#btn-repo-refrescar").addEventListener("click", () => cargarRepo(true));
  $("#btn-ayuda").addEventListener("click", mostrarAyuda);
  $("#btn-diag-revisar").addEventListener("click", () => cargarDiagnostico(true));
  $("#btn-diag-directo").addEventListener("click", modelosDirectos);
  $("#btn-diag-killswitch").addEventListener("click", activarKillSwitch);
  $("#btn-diag-copiar").addEventListener("click", copiarLog);
  $("#diag-log-nombre").addEventListener("change", () => cargarLogs(true));
  $("#diag-log-auto").addEventListener("change", (e) => {
    S.diagLogAuto = e.target.checked;
    if (S.diagLogAuto) cargarLogs();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && S.vista === "consola") cargarDiagnostico();
  });

  $("#form-nuevo").addEventListener("submit", crearProyectoNuevo);
  $("#btn-usar-actual").addEventListener("click", () => usarCarpeta($("#migas").dataset.ruta || ""));
  $("#btn-crear-carpeta").addEventListener("click", crearCarpetaEnExplorador);
  $("#carpeta-nombre").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); crearCarpetaEnExplorador(); }
  });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && S.estado && S.estado.carpeta && S.vista === "chat") {
      cargarChat(true);
    }
  });

  setInterval(() => {
    if (document.hidden || !S.estado) return;
    if (S.vista !== "repo") {
      api("/__api/repo")
        .then((datos) => {
          S.repo = datos.repo;
          refrescarChipRepo();
        })
        .catch(() => {});
    }
    if (S.vista === "archivos") cargarArbol(false);
    if (S.vista === "consola") {
      cargarDiagnostico();
      if (S.diagLogAuto) cargarLogs();
    }
    if (!S.tickRed || Date.now() - S.tickRed > 15000) {
      S.tickRed = Date.now();
      api("/__api/red")
        .then((datos) => {
          if (S.estado) S.estado.redLocal = datos.redLocal;
          actualizarAvisoRed();
        })
        .catch(() => {});
    }
    if (S.pcHandle && !S.pcSync && Date.now() - (S.pcUltimoIntento || 0) > 12000) {
      S.pcUltimoIntento = Date.now();
      sincronizarPC().catch(() => {});
    }
  }, 7000);
}

function actualizarAvisoRed() {
  const cajas = [$("#aviso-red"), $("#aviso-red-inicio")].filter(Boolean);
  if (!cajas.length) return;
  const red = S.estado && S.estado.redLocal;
  if (!red || red.ok !== false) {
    for (const caja of cajas) caja.hidden = true;
    return;
  }
  const puerto = (S.estado && S.estado.puerto) || 4096;
  const url = `http://${red.ip || "IP-del-telefono"}:${puerto}`;
  const html =
    `<b>La VPN del teléfono está bloqueando la red local.</b> ` +
    `Las respuestas hacia ${esc(red.destino || "los equipos de la Wi-Fi")} salen por el túnel, ` +
    `así que otros dispositivos no pueden abrir <span class="mono">${esc(url)}</span>. ` +
    `En AdGuard VPN: <b>Exclusiones → Aplicaciones → Añadir aplicación → AntiGem</b>. ` +
    `Si sigue igual, desactiva <b>Bloquear conexiones sin VPN</b> en Ajustes de Android → Red → VPN.`;
  for (const caja of cajas) {
    caja.hidden = false;
    caja.innerHTML = html;
  }
}

async function cargarEstado(mostrarTodo = false) {
  const estado = await api("/__api/estado");
  S.estado = estado;
  S.carpeta = estado.carpeta || "";
  $("#cargando").hidden = true;
  actualizarAvisoRed();

  if (!estado.carpeta) {
    $("#app").hidden = true;
    $("#inicio").hidden = false;
    await mostrarInicio(false);
    return;
  }

  $("#inicio").hidden = true;
  $("#app").hidden = false;
  renderProyecto();
  await Promise.all([
    cargarSesiones(false),
    cargarModelos(),
    cargarRepo(false),
    cargarHandlePC(),
  ]);
  if (mostrarTodo) toast("Espacio de trabajo actualizado");
  if (estado.github && estado.github.pendiente) {
    setTimeout(() => {
      cargarRepo(false).catch(() => {});
      refrescarChipRepo();
    }, 2600);
  }
}

/* ------------------------------------------------------------------ */
/* Selector de proyecto                                                */
/* ------------------------------------------------------------------ */

async function mostrarInicio(limpiar) {
  if (limpiar && S.estado) {
    // Volver al selector no borra la carpeta elegida: solo muestra la pantalla.
    $("#inicio").hidden = false;
    $("#app").hidden = true;
  }
  $("#inicio").hidden = false;
  $("#app").hidden = true;
  $("#ruta-proyectos").textContent = S.estado
    ? `Se guardan en ${S.estado.proyectosRaiz}`
    : "";
  renderRecientes(S.estado ? S.estado.recientes : []);
  const actual = S.carpeta || "";
  await cargarExplorador(actual || undefined);
}

function renderRecientes(lista) {
  const cont = $("#inicio-recientes");
  if (!lista.length) {
    cont.innerHTML = '<div class="vacio">Todavía no hay carpetas usadas.</div>';
    return;
  }
  cont.innerHTML = lista
    .map(
      (c) => `<button class="reciente" data-ruta="${esc(c.ruta)}">
        <span class="icono">📁</span>
        <span class="texto">
          <span class="nombre">${esc(c.nombre)}</span>
          <span class="ruta">${esc(c.ruta)}</span>
        </span>
      </button>`,
    )
    .join("");
  $$(".reciente", cont).forEach((b) => {
    b.onclick = () => usarCarpeta(b.dataset.ruta);
  });
}

async function cargarExplorador(p) {
  const datos = await api(`/__api/carpetas${p ? `?p=${encodeURIComponent(p)}` : ""}`);
  const migas = $("#migas");
  migas.dataset.ruta = datos.p;
  migas.innerHTML = datos.migas
    .map(
      (m, i) => `<button data-ruta="${esc(m.ruta)}" class="${i === datos.migas.length - 1 ? "actual" : ""}">${esc(m.nombre)}</button>`,
    )
    .join("");
  $$("button", migas).forEach((b) => {
    b.onclick = () => cargarExplorador(b.dataset.ruta);
  });

  const lista = $("#lista-carpetas");
  lista.innerHTML = datos.hijos.length
    ? datos.hijos
        .map(
          (h) => `<button class="carpeta-item" data-ruta="${esc(h.ruta)}">
            <span class="icono">📁</span>
            <span class="nombre">${esc(h.nombre)}</span>
          </button>`,
        )
        .join("")
    : '<div class="vacio" style="grid-column:1/-1;color:#7b8ca3;font-size:13px">No hay subcarpetas aquí.</div>';
  $$(".carpeta-item", lista).forEach((b) => {
    b.onclick = () => cargarExplorador(b.dataset.ruta);
  });

  const usar = $("#btn-usar-actual");
  usar.disabled = !datos.hijos.length && datos.p === datos.raiz && false;
  $("#migas").title = datos.p + (datos.libres ? ` · ${datos.libres}` : "");
}

async function usarCarpeta(ruta) {
  if (!ruta) return;
  try {
    await apiJson("/__api/carpeta", { accion: "usar", carpeta: ruta });
    await entrarAlProyecto();
  } catch (err) {
    toast(err.message, "malo");
  }
}

async function crearProyectoNuevo(e) {
  e.preventDefault();
  const nombre = $("#nuevo-nombre").value.trim();
  if (!nombre) return;
  const boton = $("#form-nuevo button");
  boton.disabled = true;
  boton.textContent = "Creando…";
  try {
    const datos = await apiJson("/__api/carpeta", {
      accion: "crear",
      nombre,
      padre: S.estado ? S.estado.proyectosRaiz : "",
    });
    S.estado = await api("/__api/estado");
    S.carpeta = datos.carpeta;
    toast("Proyecto creado. Preparando el repositorio…");
    try {
      const repo = await apiJson("/__api/repo", { accion: "crear", nombre });
      if (repo.repo && repo.repo.url) {
        const repoNombre = repo.repo.url.split("/").filter(Boolean).pop();
        toast(`Repositorio listo: ${repoNombre}`, "");
      }
    } catch (err) {
      toast(`El proyecto se creó, pero el repositorio falló: ${err.message}`, "aviso");
    }
    await entrarAlProyecto();
  } catch (err) {
    toast(err.message, "malo");
  } finally {
    boton.disabled = false;
    boton.textContent = "Crear proyecto";
  }
}

async function crearCarpetaEnExplorador() {
  const nombre = $("#carpeta-nombre").value.trim();
  if (!nombre) return;
  const padre = $("#migas").dataset.ruta || "";
  try {
    const datos = await apiJson("/__api/carpeta", { accion: "crear", nombre, padre });
    $("#carpeta-nombre").value = "";
    await api("/__api/estado").then((e) => (S.estado = e));
    toast(`Carpeta lista: ${datos.nombre}`);
    await entrarAlProyecto();
  } catch (err) {
    toast(err.message, "malo");
  }
}

async function entrarAlProyecto() {
  S.estado = await api("/__api/estado");
  S.carpeta = S.estado.carpeta || "";
  S.sesion = null;
  S.mensajes = [];
  S.firmaChat = "";
  S.vista = "chat";
  S.pcHandle = null;
  S.pcPermiso = "sin";
  S.pcUltima = 0;
  S.pcResumen = null;
  $("#inicio").hidden = true;
  $("#app").hidden = false;
  renderProyecto();
  cambiarVista("chat");
  await Promise.all([cargarSesiones(false), cargarModelos(), cargarRepo(false), cargarHandlePC()]);
}

/* ------------------------------------------------------------------ */
/* Proyecto, sesiones y modelo                                         */
/* ------------------------------------------------------------------ */

function renderProyecto() {
  const e = S.estado || {};
  $("#proyecto-nombre").textContent = e.nombre || "Proyecto";
  $("#proyecto-ruta").textContent = e.carpeta || "";
  const abierto = e.opencode;
  $("#proyecto-estado").innerHTML = abierto
    ? '<span class="punto"></span>OpenCode conectado'
    : '<span class="punto malo"></span>OpenCode no disponible';
}

async function cargarSesiones(mostrarAviso) {
  try {
    const datos = await api("/api/session?limit=60");
    const lista = (datos.data || []).filter((s) => !s.archived);
    lista.sort((a, b) => (b.time?.updated || 0) - (a.time?.updated || 0));
    S.sesiones = lista;
    renderSesiones();

    const clave = `ag_sesion:${S.carpeta}`;
    const recordada = localStorage.getItem(clave);
    if (!S.sesion && lista.length) {
      const elegida = lista.find((s) => s.id === recordada) || lista[0];
      await abrirSesion(elegida.id, true);
    } else if (S.sesion && !lista.some((s) => s.id === S.sesion.id)) {
      S.sesion = null;
      S.mensajes = [];
      renderMensajes();
    }
    if (mostrarAviso) toast("Sesiones actualizadas");
  } catch (err) {
    toast(`Sesiones: ${err.message}`, "malo");
  }
}

function renderSesiones() {
  const cont = $("#lista-sesiones");
  if (!S.sesiones.length) {
    cont.innerHTML =
      '<div class="vacio">No hay sesiones todavía.<br>Pulsa <b>Nueva sesión</b> para empezar.</div>';
    return;
  }
  cont.innerHTML = S.sesiones
    .map((s) => {
      const activa = S.sesion && S.sesion.id === s.id ? "activa" : "";
      const ocupada = s.time && s.time.busy > s.time.idle;
      return `<button class="sesion-item ${activa}" data-id="${esc(s.id)}">
        <div class="titulo">${esc(s.title || "Sesión sin título")}</div>
        <div class="meta">
          <span>${ocupada ? "trabajando…" : tiempoRel(s.time?.updated)}</span>
          <span>·</span>
          <span>${esc(modeloCorto(s.model))}</span>
        </div>
      </button>`;
    })
    .join("");
  $$(".sesion-item", cont).forEach((b) => {
    b.onclick = () => abrirSesion(b.dataset.id);
    b.oncontextmenu = async (e) => {
      e.preventDefault();
      const nombre = await pedirTexto({
        titulo: "Renombrar sesión",
        texto: "Escribe el nuevo nombre de la sesión.",
        valor: S.sesiones.find((s) => s.id === b.dataset.id)?.title || "",
        boton: "Renombrar",
      });
      if (!nombre) return;
      try {
        await api(`/api/session/${encodeURIComponent(b.dataset.id)}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ title: nombre }),
        });
        await cargarSesiones(false);
      } catch (err) {
        toast(err.message, "malo");
      }
    };
  });
}

function modeloCorto(modelo) {
  if (!modelo) return "modelo";
  const nombre = String(modelo.id || "").replace(/-free$/, "");
  return nombre || modelo.providerID || "modelo";
}

async function nuevaSesion() {
  try {
    const datos = await apiJson("/api/session", {});
    let sesion = datos.data;
    // El servidor la crea con un modelo que funciona; si en este proyecto el
    // usuario eligió otro, se respeta.
    const elegido = modeloGuardado();
    if (elegido && elegido !== `${sesion.model?.providerID}/${sesion.model?.id}`) {
      const corte = elegido.indexOf("/");
      const providerID = corte > 0 ? elegido.slice(0, corte) : "opencode";
      const id = corte > 0 ? elegido.slice(corte + 1) : "big-pickle";
      try {
        await apiJson(`/api/session/${encodeURIComponent(sesion.id)}/model`, {
          model: { id, providerID, variant: "default" },
        });
        sesion.model = { id, providerID, variant: "default" };
      } catch {
        // Si ese modelo ya no existe, se queda el modelo por defecto.
      }
    }
    S.sesiones.unshift(sesion);
    renderSesiones();
    await abrirSesion(sesion.id, true);
    $("#entrada").focus();
  } catch (err) {
    toast(`No se pudo crear la sesión: ${err.message}`, "malo");
  }
}

async function abrirSesion(id, silencioso) {
  let sesion = S.sesiones.find((s) => s.id === id);
  if (!sesion) {
    try {
      const datos = await api(`/api/session/${encodeURIComponent(id)}`);
      sesion = datos.data;
    } catch (err) {
      toast(err.message, "malo");
      return;
    }
  }
  S.sesion = sesion;
  S.mensajes = [];
  S.firmaChat = "";
  S.permiso = null;
  localStorage.setItem(`ag_sesion:${S.carpeta}`, id);
  renderSesiones();
  renderCabeceraSesion();
  await cargarChat(true);
  if (!silencioso) programarCicloChat(300);
}

function renderCabeceraSesion() {
  const s = S.sesion;
  $("#titulo-sesion").textContent = s ? s.title || "Sesión" : "Chat";
  const modelo = s && s.model ? `${modeloNombre(s.model)}` : "";
  $("#sub-sesion").textContent = modelo;
  actualizarSelectorModelo();
}

function modeloNombre(ref) {
  const encontrado = S.modelos.find(
    (m) => m.providerID === ref.providerID && (m.modelID === ref.id || m.id === ref.id),
  );
  return encontrado ? encontrado.name || encontrado.modelID : `${ref.providerID}/${ref.id}`;
}

function modeloGuardado() {
  try {
    return (
      localStorage.getItem(`ag_modelo:${S.carpeta}`) ||
      (S.estado && S.estado.modelo) ||
      ""
    );
  } catch {
    return (S.estado && S.estado.modelo) || "";
  }
}

async function cargarModelos() {
  try {
    const params = new URLSearchParams({ "location[directory]": S.carpeta });
    const datos = await api(`/api/model?${params.toString()}`);
    const lista = (datos.data || []).filter((m) => m.enabled !== false && m.type === "chat");
    const vistos = new Set();
    S.modelos = lista.filter((m) => {
      const clave = `${m.providerID}/${m.modelID}`;
      if (vistos.has(clave)) return false;
      vistos.add(clave);
      return true;
    });
    actualizarSelectorModelo();
  } catch {
    S.modelos = [];
  }
}

function actualizarSelectorModelo() {
  const sel = $("#selector-modelo");
  if (!S.modelos.length) {
    sel.innerHTML = '<option value="">Modelo del agente</option>';
    return;
  }
  const grupos = new Map();
  for (const m of S.modelos) {
    if (!grupos.has(m.providerID)) grupos.set(m.providerID, []);
    grupos.get(m.providerID).push(m);
  }
  const orden = [...grupos.keys()].sort((a, b) => {
    if (a === "opencode") return -1;
    if (b === "opencode") return 1;
    return a.localeCompare(b);
  });
  const actual = S.sesion && S.sesion.model
    ? `${S.sesion.model.providerID}/${S.sesion.model.id}`
    : "";
  let html = "";
  for (const prov of orden) {
    html += `<optgroup label="${esc(prov)}">`;
    for (const m of grupos.get(prov).sort((a, b) => (a.name || "").localeCompare(b.name || ""))) {
      const valor = `${m.providerID}/${m.modelID}`;
      html += `<option value="${esc(valor)}" ${valor === actual ? "selected" : ""}>${esc(m.name || m.modelID)}</option>`;
    }
    html += "</optgroup>";
  }
  sel.innerHTML = html;
}

async function cambiarModelo() {
  if (!S.sesion) return;
  const valor = $("#selector-modelo").value;
  if (!valor) return;
  const [providerID, ...resto] = valor.split("/");
  const id = resto.join("/");
  try {
    await apiJson(
      `/api/session/${encodeURIComponent(S.sesion.id)}/model`,
      { model: { id, providerID, variant: "default" } },
    );
    S.sesion.model = { id, providerID, variant: "default" };
    try {
      localStorage.setItem(`ag_modelo:${S.carpeta}`, valor);
    } catch {}
    renderCabeceraSesion();
    toast(`Modelo: ${modeloNombre({ id, providerID })}`);
    programarCicloChat(500);
  } catch (err) {
    toast(`No se pudo cambiar el modelo: ${err.message}`, "malo");
  }
}

/* ------------------------------------------------------------------ */
/* Chat: carga y render                                                */
/* ------------------------------------------------------------------ */

async function cargarChat(inmediato) {
  if (!S.sesion) return;
  const id = S.sesion.id;
  try {
    const [sesionDatos, mensajesDatos] = await Promise.all([
      api(`/api/session/${encodeURIComponent(id)}`),
      api(`/api/session/${encodeURIComponent(id)}/message?limit=200&order=asc`),
    ]);
    if (!S.sesion || S.sesion.id !== id) return;
    S.sesion = { ...S.sesion, ...sesionDatos.data };
    const lista = mensajesDatos.data || [];
    const firma = lista
      .map((m) => {
        const contenido = m.content ? JSON.stringify(m.content).length : 0;
        return `${m.id}:${m.type}:${contenido}:${m.outcome || ""}`;
      })
      .join("|");
    const antes = S.busy;
    S.busy = Boolean(
      S.sesion.time && S.sesion.time.busy && S.sesion.time.busy > (S.sesion.time.idle || 0),
    );
    if (firma !== S.firmaChat || antes !== S.busy) {
      S.firmaChat = firma;
      S.mensajes = lista;
      renderMensajes();
      renderCabeceraSesion();
      const item = S.sesiones.find((s) => s.id === id);
      if (item) {
        item.title = S.sesion.title;
        item.time = S.sesion.time;
      }
      renderSesiones();
    }
    $("#btn-detener").classList.toggle("oculto", !S.busy);
    if (S.busy) await cargarPermiso();
    else {
      S.permiso = null;
      $("#permiso").hidden = true;
    }
  } catch (err) {
    if (inmediato) toast(`Chat: ${err.message}`, "malo");
  } finally {
    programarCicloChat(S.busy ? 650 : 2600);
  }
}

function programarCicloChat(ms) {
  clearTimeout(S.temporizadores.chat);
  S.temporizadores.chat = setTimeout(() => {
    if (document.hidden) {
      programarCicloChat(2600);
      return;
    }
    if (S.vista === "chat" || S.busy) cargarChat(false);
    else programarCicloChat(2600);
  }, ms);
}

function programarCicloConsola(ms) {
  clearTimeout(S.temporizadores.consola);
  S.temporizadores.consola = setTimeout(async () => {
    if (S.vista !== "consola" || document.hidden) return;
    if (S.diagLogAuto) await cargarLogs();
    programarCicloConsola(5000);
  }, ms);
}

async function cargarPermiso() {
  if (!S.sesion) return;
  try {
    const datos = await api(`/api/session/${encodeURIComponent(S.sesion.id)}/permission`);
    const lista = (datos.data || []).filter((p) => p && p.id);
    if (!lista.length) {
      S.permiso = null;
      $("#permiso").hidden = true;
      return;
    }
    S.permiso = lista[0];
    const p = S.permiso;
    const recursos = Array.isArray(p.resources) ? p.resources.join(", ") : "";
    $("#permiso-titulo").textContent = `El agente pide permiso para ${p.action || "una acción"}`;
    $("#permiso-detalle").textContent = recursos || p.message || "Revisa la solicitud.";
    $("#permiso").hidden = false;
  } catch {
    // Si la sesión no acepta permisos, se ignora.
  }
}

async function responderPermiso(decision) {
  if (!S.sesion || !S.permiso) return;
  try {
    await api(`/api/session/${encodeURIComponent(S.sesion.id)}/permission/${encodeURIComponent(S.permiso.id)}/reply`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision }),
    });
    $("#permiso").hidden = true;
    S.permiso = null;
    toast(decision === "reject" ? "Permiso denegado" : "Permiso concedido");
    programarCicloChat(400);
  } catch (err) {
    toast(err.message, "malo");
  }
}

function renderMensajes() {
  const cont = $("#mensajes");
  const visibles = S.mensajes.filter((m) =>
    ["user", "assistant", "system", "shell", "skill", "idle"].includes(m.type),
  );
  const hayConversacion = visibles.some((m) => m.type === "user" || m.type === "assistant");
  $("#chat-vacio").hidden = hayConversacion || S.busy;

  const html = [];
  for (const m of visibles) {
    if (m.type === "user") {
      if (!String(m.text || "").trim()) continue;
      html.push(`<div class="mensaje usuario">
        <div class="avatar">TÚ</div>
        <div class="cuerpo">${esc(m.text)}</div>
      </div>`);
    } else if (m.type === "assistant") {
      html.push(renderAsistente(m));
    } else if (m.type === "idle") {
      if (m.outcome === "failed" && m.error) {
        const pais = m.error.type === "provider.auth" || m.error.status === 403 ||
          /not available in your country/i.test(m.error.message || "");
        html.push(`<div class="mensaje sistema"><div class="cuerpo">
          <div class="error-msg">${esc(m.error.message || "El agente se detuvo por un error.")}</div>
          ${pais ? '<div class="error-hint">Ese modelo no está disponible en tu país. Elige otro arriba, por ejemplo <b>Big Pickle</b>, y vuelve a enviar el mensaje.</div>' : ""}
        </div></div>`);
      } else if (m.outcome === "interrupted") {
        html.push('<div class="mensaje sistema"><div class="cuerpo">Interrumpido</div></div>');
      }
    } else if (m.type === "system" || m.type === "shell" || m.type === "skill") {
      const texto = m.text || m.message || "";
      if (texto) html.push(`<div class="mensaje sistema"><div class="cuerpo">${esc(texto)}</div></div>`);
    }
  }

  if (S.busy) {
    html.push(`<div class="mensaje agente" id="trabajando">
      <div class="avatar">AG</div>
      <div class="cuerpo">
        <div class="trabajando"><span class="puntos"><span></span><span></span><span></span></span> El agente está trabajando…</div>
      </div>
    </div>`);
  }

  const chat = $("#chat");
  const pegado = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 120;
  cont.innerHTML = html.join("");
  if (pegado || S.busy) chat.scrollTop = chat.scrollHeight;
}

function renderAsistente(m) {
  const partes = [];
  for (const p of m.content || []) {
    if (p.type === "text" && String(p.text || "").trim()) {
      partes.push(`<div class="markdown">${md(p.text)}</div>`);
    } else if (p.type === "reasoning" && String(p.text || "").trim()) {
      partes.push(`<details class="pensamiento">
        <summary>Pensamiento</summary>
        <div class="texto">${esc(p.text)}</div>
      </details>`);
    } else if (p.type === "tool") {
      partes.push(renderTool(p));
    }
  }
  if (m.error) {
    partes.push(`<div class="error-msg">${esc(m.error.message || "Error del agente")}</div>`);
  }
  if (!partes.length) return "";
  return `<div class="mensaje agente">
    <div class="avatar">AG</div>
    <div class="cuerpo">${partes.join("")}</div>
  </div>`;
}

function renderTool(p) {
  const estado = p.state || {};
  const nombre = NOMBRES_TOOL[p.name] || p.name || "Herramienta";
  const clase = estado.status === "completed" ? "ok"
    : estado.status === "error" ? "malo"
    : "corriendo";
  const etiqueta = estado.status === "completed" ? "listo"
    : estado.status === "error" ? "error"
    : estado.status === "running" ? "ejecutando"
    : "preparando";

  let entrada = "";
  const input = estado.input;
  if (typeof input === "string") entrada = input;
  else if (input && typeof input === "object") {
    entrada = input.command || input.path || input.pattern || input.query || JSON.stringify(input, null, 1);
  }

  let salida = "";
  if (Array.isArray(estado.content)) {
    salida = estado.content
      .filter((c) => c && c.type === "text")
      .map((c) => c.text)
      .join("\n");
  }
  if (estado.error) salida = `${estado.error.message || ""}\n${salida}`.trim();
  if (salida.length > 9000) salida = `${salida.slice(0, 9000)}\n… (recortado)`;

  return `<details class="herramienta">
    <summary>
      <span class="nombre-tool">${esc(p.name || "tool")}</span>
      <span>${esc(nombre)}</span>
      <span class="estado-tool ${clase}">${etiqueta}</span>
    </summary>
    <div class="detalle">
      ${entrada ? `<div class="etiqueta-tool">Entrada</div><pre class="entrada">${esc(entrada)}</pre>` : ""}
      ${salida ? `<div class="etiqueta-tool">Salida</div><pre class="salida">${esc(salida)}</pre>` : ""}
      ${!entrada && !salida ? '<p class="mini">Sin detalles.</p>' : ""}
    </div>
  </details>`;
}

/* Markdown sencillo y seguro */

function md(fuente) {
  let texto = esc(fuente || "");
  const bloques = [];
  texto = texto.replace(/```([\w+#.-]*)\n?([\s\S]*?)```/g, (_, lenguaje, codigo) => {
    const i = bloques.push(`<pre><code>${codigo.replace(/\n$/, "")}</code></pre>`) - 1;
    return `\u0001${i}\u0001`;
  });

  texto = texto.replace(/`([^`\n]+)`/g, "<code>$1</code>");
  texto = texto.replace(/^###### (.*)$/gm, "<h3>$1</h3>");
  texto = texto.replace(/^##### (.*)$/gm, "<h3>$1</h3>");
  texto = texto.replace(/^#### (.*)$/gm, "<h3>$1</h3>");
  texto = texto.replace(/^### (.*)$/gm, "<h3>$1</h3>");
  texto = texto.replace(/^## (.*)$/gm, "<h2>$1</h2>");
  texto = texto.replace(/^# (.*)$/gm, "<h1>$1</h1>");
  texto = texto.replace(/^\s*([-*_])\1{2,}\s*$/gm, "<hr>");
  texto = texto.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  texto = texto.replace(/(^|[\s(])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  texto = texto.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

  const lineas = texto.split("\n");
  const salida = [];
  let lista = null;
  let parrafo = [];

  const cerrarLista = () => {
    if (lista) { salida.push(`</${lista}>`); lista = null; }
  };
  const cerrarParrafo = () => {
    if (parrafo.length) { salida.push(`<p>${parrafo.join("<br>")}</p>`); parrafo = []; }
  };

  for (const linea of lineas) {
    const vacia = !linea.trim();
    const h = linea.match(/^<h[123]>.*<\/h[123]>$/);
    const hr = linea.trim() === "<hr>";
    const viñeta = linea.match(/^\s*[-*+]\s+(.*)$/);
    const numero = linea.match(/^\s*\d+[.)]\s+(.*)$/);

    if (vacia) { cerrarParrafo(); cerrarLista(); continue; }
    if (h || hr || /^\u0001\d+\u0001$/.test(linea.trim())) {
      cerrarParrafo(); cerrarLista(); salida.push(linea); continue;
    }
    if (viñeta || numero) {
      cerrarParrafo();
      const tipo = viñeta ? "ul" : "ol";
      if (lista !== tipo) { cerrarLista(); salida.push(`<${tipo}>`); lista = tipo; }
      salida.push(`<li>${(viñeta || numero)[1]}</li>`);
      continue;
    }
    if (linea.startsWith("&gt; ")) {
      cerrarParrafo(); cerrarLista();
      salida.push(`<blockquote>${linea.slice(5)}</blockquote>`);
      continue;
    }
    cerrarLista();
    parrafo.push(linea);
  }
  cerrarParrafo();
  cerrarLista();

  let html = salida.join("");
  html = html.replace(/\u0001(\d+)\u0001/g, (_, i) => bloques[Number(i)] || "");
  return html;
}

/* ------------------------------------------------------------------ */
/* Chat: acciones                                                      */
/* ------------------------------------------------------------------ */

function ajustarEntrada() {
  const el = $("#entrada");
  el.style.height = "auto";
  el.style.height = `${Math.min(el.scrollHeight, 190)}px`;
}

async function enviarMensaje(e) {
  if (e) e.preventDefault();
  if (S.enviando) return;
  const el = $("#entrada");
  const texto = el.value.trim();
  if (!texto) return;
  if (!S.sesion) {
    await nuevaSesion();
    if (!S.sesion) return;
  }
  S.enviando = true;
  $("#btn-enviar").disabled = true;
  try {
    await apiJson(`/api/session/${encodeURIComponent(S.sesion.id)}/prompt`, { text: texto });
    el.value = "";
    ajustarEntrada();
    S.busy = true;
    $("#btn-detener").classList.remove("oculto");
    $("#chat-vacio").hidden = true;
    programarCicloChat(250);
    setTimeout(() => cargarChat(true), 600);
  } catch (err) {
    toast(`No se pudo enviar: ${err.message}`, "malo");
  } finally {
    S.enviando = false;
    $("#btn-enviar").disabled = false;
    el.focus();
  }
}

async function detenerAgente() {
  if (!S.sesion) return;
  try {
    await api(`/api/session/${encodeURIComponent(S.sesion.id)}/interrupt`, { method: "POST" });
    toast("Deteniendo al agente…", "aviso");
    programarCicloChat(500);
  } catch (err) {
    toast(err.message, "malo");
  }
}

function cambiarVista(vista) {
  S.vista = vista;
  $$(".rail-btn[data-vista]").forEach((b) =>
    b.classList.toggle("activo", b.dataset.vista === vista),
  );
  for (const nombre of ["chat", "archivos", "repo", "pc", "consola"]) {
    $(`#vista-${nombre}`).hidden = nombre !== vista;
  }
  if (vista === "archivos") cargarArbol(true);
  if (vista === "repo") cargarRepo(true);
  if (vista === "pc") renderPC();
  if (vista === "consola") {
    cargarDiagnostico(true);
    cargarLogs(true);
    programarCicloConsola(2000);
  } else {
    clearTimeout(S.temporizadores.consola);
  }
}

/* ------------------------------------------------------------------ */
/* Archivos                                                            */
/* ------------------------------------------------------------------ */

async function cargarArbol(forzar) {
  try {
    const datos = await api("/__api/fs/lista");
    S.archivos = datos.archivos || [];
    renderArbol();
    $("#archivos-info").textContent = datos.truncado
      ? `${S.archivos.length} archivos (lista recortada)`
      : `${S.archivos.length} archivos`;
    if (!forzar && S.archivoActual && !S.sucio) {
      // El archivo abierto puede haber cambiado en el teléfono.
      const actual = S.archivos.find((a) => a.p === S.archivoActual);
      const abierto = S.textoOriginal ? S.textoOriginal.length : 0;
      if (actual && actual.s > abierto + 200) abrirArchivo(S.archivoActual, true);
    }
  } catch (err) {
    if (forzar) toast(err.message, "malo");
  }
}

function renderArbol() {
  const cont = $("#arbol");
  if (!S.archivos.length) {
    cont.innerHTML = '<div class="vacio">No hay archivos todavía.<br>Crea uno con <b>+ Archivo</b> o pide al agente que empiece.</div>';
    return;
  }

  const carpetas = new Map();
  for (const a of S.archivos) {
    const partes = a.p.split("/");
    const dir = partes.slice(0, -1).join("/");
    if (!carpetas.has(dir)) carpetas.set(dir, []);
    carpetas.get(dir).push(a);
  }

  const html = [];
  for (const [dir, lista] of [...carpetas.entries()].sort((a, b) => a[0].localeCompare(b[0], "es"))) {
    html.push(`<details class="arbol-grupo" ${dir === "" || S.archivoActual.startsWith(`${dir}/`) ? "open" : ""}>
      <summary class="arbol-carpeta"><span class="flecha">›</span>${dir === "" ? "Proyecto" : esc(dir)}</summary>`);
    for (const a of lista.sort((x, y) => x.p.localeCompare(y.p, "es"))) {
      const nombre = a.p.split("/").pop();
      const activo = a.p === S.archivoActual ? "activo" : "";
      html.push(`<button class="arbol-archivo ${activo}" data-p="${esc(a.p)}">
        <span class="nombre">${esc(nombre)}</span>
        <span class="peso">${fmtBytes(a.s)}</span>
      </button>`);
    }
    html.push("</details>");
  }
  cont.innerHTML = html.join("");
  $$(".arbol-archivo", cont).forEach((b) => {
    b.onclick = () => abrirArchivo(b.dataset.p);
  });
}

async function abrirArchivo(p, silencioso) {
  if (S.sucio && !silencioso) {
    const seguir = await confirmar({
      titulo: "Cambios sin guardar",
      texto: "Si abres otro archivo perderás los cambios sin guardar.",
      boton: "Abrir de todos modos",
      peligro: true,
    });
    if (!seguir) return;
  }
  try {
    const datos = await api(`/__api/fs/archivo?p=${encodeURIComponent(p)}`);
    const a = datos.archivo;
    S.archivoActual = p;
    S.textoOriginal = a.texto || "";
    S.sucio = false;
    $("#editor-ruta").textContent = p;
    $("#editor").disabled = Boolean(a.binario);
    $("#editor").value = a.binario ? "" : a.texto;
    $("#editor-pie").textContent = `${fmtBytes(a.s)} · ${new Date(a.m).toLocaleString("es")}${a.binario ? " · archivo binario" : ""}`;
    $("#btn-guardar-archivo").classList.add("oculto");
    $("#btn-borrar-archivo").classList.remove("oculto");
    const descargar = $("#btn-descargar-archivo");
    descargar.href = `/__api/fs/descargar?p=${encodeURIComponent(p)}`;
    descargar.classList.remove("oculto");
    if (a.binario) $("#editor-pie").textContent += " · no editable desde aquí";
    renderArbol();
  } catch (err) {
    toast(err.message, "malo");
  }
}

async function guardarArchivo() {
  if (!S.archivoActual) return;
  try {
    await apiJson(
      "/__api/fs/archivo",
      { p: S.archivoActual, texto: $("#editor").value },
      "PUT",
    );
    S.textoOriginal = $("#editor").value;
    S.sucio = false;
    $("#btn-guardar-archivo").classList.add("oculto");
    $("#editor-pie").textContent = `${$("#editor").value.length} caracteres · guardado`;
    toast("Archivo guardado");
    cargarArbol(true);
    refrescarChipRepo();
  } catch (err) {
    toast(err.message, "malo");
  }
}

async function nuevoArchivo() {
  const ruta = await pedirTexto({
    titulo: "Nuevo archivo",
    texto: "Escribe la ruta dentro del proyecto, por ejemplo src/index.html.",
    placeholder: "archivo.txt",
    boton: "Crear",
  });
  if (!ruta) return;
  try {
    await apiJson("/__api/fs/archivo", { p: ruta, texto: "" }, "PUT");
    await cargarArbol(true);
    await abrirArchivo(ruta);
    toast("Archivo creado");
  } catch (err) {
    toast(err.message, "malo");
  }
}

async function borrarArchivo() {
  if (!S.archivoActual) return;
  const ok = await confirmar({
    titulo: "Borrar archivo",
    texto: `Se eliminará ${S.archivoActual} del proyecto y del repositorio.`,
    boton: "Borrar",
    peligro: true,
  });
  if (!ok) return;
  try {
    await apiJson("/__api/fs/borrar", { p: S.archivoActual });
    S.archivoActual = "";
    S.sucio = false;
    $("#editor").value = "";
    $("#editor").disabled = true;
    $("#editor-ruta").textContent = "Ningún archivo abierto";
    $("#btn-guardar-archivo").classList.add("oculto");
    $("#btn-borrar-archivo").classList.add("oculto");
    $("#btn-descargar-archivo").classList.add("oculto");
    await cargarArbol(true);
    toast("Archivo borrado");
  } catch (err) {
    toast(err.message, "malo");
  }
}

/* ------------------------------------------------------------------ */
/* Repositorio                                                         */
/* ------------------------------------------------------------------ */

async function cargarRepo(mostrar) {
  try {
    const datos = await api("/__api/repo");
    S.repo = datos.repo;
    renderRepo();
    refrescarChipRepo();
  } catch (err) {
    if (mostrar) toast(err.message, "malo");
  }
}

function renderRepo() {
  const cont = $("#repo-contenido");
  const r = S.repo;
  if (!r) {
    cont.innerHTML = '<div class="panel-caja"><p class="suave">Cargando estado…</p></div>';
    return;
  }

  const git = r.github || {};
  const usuario = git.ok ? git.usuario : "";
  const avisoGit = !git.ok
    ? `<div class="aviso-caja ${git.pendiente ? "info" : "malo"}">
        ${git.pendiente
          ? "Comprobando la cuenta de GitHub del teléfono…"
          : `GitHub no está disponible: ${esc(git.error || "inicia sesión con gh auth login en AntiGem")}`}
       </div>`
    : "";

  if (!r.configurado) {
    cont.innerHTML = `
      <div class="panel-caja">
        <h3>Vincular este proyecto a GitHub</h3>
        <p>Se creará un repositorio <b>público</b> en la cuenta
        <b>${esc(usuario || "gabrielrodriguezgonzalez")}</b> y se subirá todo el contenido.
        Después, cada cambio se guarda solo.</p>
        ${avisoGit}
        <div class="datos">
          <div class="dato"><div class="etiqueta-dato">Carpeta</div><div class="valor mono">${esc(r.carpeta)}</div></div>
          <div class="dato"><div class="etiqueta-dato">Nombre del repo</div><div class="valor mono">${esc(nombreRepoLocal(r.carpeta))}</div></div>
        </div>
        <div class="botones-fila">
          <button class="btn primario" id="btn-crear-repo">Crear repositorio público</button>
          <span class="mini">Puedes tardar unos segundos.</span>
        </div>
      </div>`;
    $("#btn-crear-repo").onclick = crearRepositorio;
    return;
  }

  const estado = r.error
    ? `<div class="aviso-caja malo">${esc(r.error)}</div>`
    : r.auto
      ? `<div class="aviso-caja info">Sincronización automática activa. Los cambios se suben solos.</div>`
      : `<div class="aviso-caja">Sincronización automática desactivada. Usa “Sincronizar ahora”.</div>`;

  cont.innerHTML = `
    <div class="panel-caja">
      <div class="datos">
        <div class="dato"><div class="etiqueta-dato">Repositorio</div>
          <div class="valor"><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(String(r.url || "").split("/").filter(Boolean).pop() || r.nombre || "GitHub")}</a></div></div>
        <div class="dato"><div class="etiqueta-dato">Rama</div><div class="valor mono">${esc(r.rama || "main")}</div></div>
        <div class="dato"><div class="etiqueta-dato">Cambios pendientes</div><div class="valor">${r.cambios || 0}</div></div>
        <div class="dato"><div class="etiqueta-dato">Cuenta</div><div class="valor">${esc(usuario || "—")}</div></div>
      </div>
      ${estado}
      ${avisoGit}
      <div class="botones-fila" style="margin-top:14px">
        <button class="btn primario" id="btn-repo-sync">Sincronizar ahora</button>
        <label class="interruptor">
          <input type="checkbox" id="chk-auto" ${r.auto ? "checked" : ""}>
          Guardar cambios automáticamente
        </label>
        <div style="flex:1"></div>
        <button class="btn suave pequeno" id="btn-repo-olvidar">Olvidar vínculo</button>
      </div>
    </div>
    <div class="panel-caja">
      <h3>Último commit</h3>
      ${r.ultimo
        ? `<div class="commit">
             <span class="hash">${esc(r.ultimo.hash)}</span>
             <span>${esc(r.ultimo.mensaje)}</span>
             <span class="cuando">${esc(tiempoRel(r.ultimo.cuando))}</span>
           </div>`
        : '<p class="suave">Todavía no hay commits.</p>'}
      <p class="mini" style="margin-top:10px">El repositorio se actualiza solo unos segundos después de que el agente guarde cambios.</p>
    </div>`;

  $("#btn-repo-sync").onclick = sincronizarRepoAhora;
  $("#btn-repo-olvidar").onclick = olvidarRepo;
  $("#chk-auto").onchange = async (e) => {
    try {
      await apiJson("/__api/repo", { accion: "auto", auto: e.target.checked });
      await cargarRepo(false);
      toast(e.target.checked ? "Sincronización automática activada" : "Sincronización automática desactivada");
    } catch (err) {
      toast(err.message, "malo");
    }
  };
}

function nombreRepoLocal(ruta) {
  // Igual que el servidor: el nombre del proyecto, sin prefijos.
  const base = String(ruta || "").split("/").filter(Boolean).pop() || "proyecto";
  const limpio = base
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

async function crearRepositorio() {
  const boton = $("#btn-crear-repo");
  if (boton) { boton.disabled = true; boton.textContent = "Creando repositorio…"; }
  toast("Creando repositorio en GitHub…");
  try {
    await apiJson("/__api/repo", { accion: "crear", nombre: S.estado?.nombre || "" });
    await cargarRepo(false);
    toast("Repositorio creado y contenido subido");
  } catch (err) {
    toast(err.message, "malo");
    await cargarRepo(false);
  }
}

async function sincronizarRepoAhora() {
  const boton = $("#btn-repo-sync");
  if (boton) { boton.disabled = true; boton.textContent = "Subiendo…"; }
  try {
    await apiJson("/__api/repo", { accion: "sincronizar" });
    await cargarRepo(false);
    toast("Cambios subidos a GitHub");
  } catch (err) {
    toast(err.message, "malo");
  } finally {
    if (boton) { boton.disabled = false; boton.textContent = "Sincronizar ahora"; }
  }
}

async function olvidarRepo() {
  const ok = await confirmar({
    titulo: "Olvidar repositorio",
    texto: "El conector dejará de subir cambios a este repositorio. El repositorio de GitHub no se borra.",
    boton: "Olvidar",
    peligro: true,
  });
  if (!ok) return;
  try {
    await apiJson("/__api/repo", { accion: "olvidar" });
    await cargarRepo(false);
    toast("Vínculo olvidado");
  } catch (err) {
    toast(err.message, "malo");
  }
}

async function refrescarChipRepo() {
  const chip = $("#chip-repo");
  const texto = $("#chip-repo-texto");
  if (!chip || !texto) return;
  chip.className = "chip-sync";
  const r = S.repo;
  if (!r) {
    texto.textContent = "Repositorio sin vincular";
    return;
  }
  if (!r.configurado) {
    texto.textContent = "Repositorio sin vincular";
    return;
  }
  if (r.error) {
    chip.classList.add("malo");
    texto.textContent = "No se pudo subir a GitHub";
    return;
  }
  if (r.cambios > 0) {
    chip.classList.add("trabajando");
    texto.textContent = `${r.cambios} cambio${r.cambios === 1 ? "" : "s"} sin subir`;
    return;
  }
  chip.classList.add("ok");
  texto.textContent = r.auto ? "Todo guardado en GitHub" : "Guardado · sync manual";
}

/* ------------------------------------------------------------------ */
/* Carpeta del PC                                                      */
/* ------------------------------------------------------------------ */

function soportaCarpetaPC() {
  return typeof window.showDirectoryPicker === "function";
}

async function cargarHandlePC() {
  if (!soportaCarpetaPC() || !S.carpeta) { renderPC(); return; }
  try {
    const handle = await idbGet(`handle:${S.carpeta}`);
    if (handle) {
      S.pcHandle = handle;
      const permiso = await handle.queryPermission({ mode: "readwrite" });
      S.pcPermiso = permiso;
      if (permiso === "granted") {
        S.pcUltima = (await idbGet(`ultima:${S.carpeta}`)) || 0;
        sincronizarPC().catch(() => {});
      }
    } else {
      S.pcHandle = null;
      S.pcPermiso = "sin";
    }
  } catch {
    S.pcHandle = null;
    S.pcPermiso = "sin";
  }
  renderPC();
}

function renderPC() {
  const cont = $("#pc-contenido");
  const etiqueta = $("#pc-etiqueta");
  if (!cont) return;

  if (!soportaCarpetaPC()) {
    etiqueta.textContent = "No disponible";
    etiqueta.className = "etiqueta malo";
    cont.innerHTML = `
      <div class="panel-caja">
        <h3>Este navegador no permite elegir carpetas</h3>
        <p>Para guardar los archivos directamente en una carpeta del PC necesitas
        <b>Chrome o Edge</b> y abrir el conector desde <b>http://localhost</b>.</p>
        <div class="aviso-caja info">Usa el lanzador <b>Conectar-PC.bat</b>: crea un túnel local
        seguro y abre la dirección correcta automáticamente.</div>
        <p class="mini">Mientras tanto, puedes descargar cualquier archivo desde la pestaña
        <b>Archivos</b> o usar el repositorio de GitHub como copia en el PC.</p>
      </div>`;
    return;
  }

  if (!S.pcHandle) {
    etiqueta.textContent = "Sin vincular";
    etiqueta.className = "etiqueta";
    cont.innerHTML = `
      <div class="panel-caja">
        <h3>Vincular una carpeta de este PC</h3>
        <p>Chrome te pedirá permiso para leer y guardar archivos en la carpeta que elijas.
        Los cambios se sincronizan en ambos sentidos mientras esta pestaña esté abierta.</p>
        <div class="aviso-caja info">Recomendado: crea una carpeta nueva y vacía, por ejemplo
        <b>Documentos\\AntiGem\\${esc(S.estado?.nombre || "proyecto")}</b>.</div>
        <div class="botones-fila">
          <button class="btn primario" id="btn-vincular-pc">Elegir carpeta del PC</button>
        </div>
      </div>
      <div class="panel-caja">
        <h3>Cómo funciona</h3>
        <div class="datos">
          <div class="dato"><div class="etiqueta-dato">1 · Elegir</div><div class="valor">Escoge una carpeta real de Windows.</div></div>
          <div class="dato"><div class="etiqueta-dato">2 · Fusionar</div><div class="valor">Se juntan los archivos del PC y del teléfono.</div></div>
          <div class="dato"><div class="etiqueta-dato">3 · Mantener</div><div class="valor">Cada cambio de un lado aparece en el otro.</div></div>
        </div>
        <p class="mini">Si un archivo cambia en los dos lados a la vez, gana la versión del teléfono
        (el agente). Los archivos borrados en el teléfono también se quitan del PC.</p>
      </div>`;
    $("#btn-vincular-pc").onclick = vincularCarpetaPC;
    return;
  }

  const permisoOk = S.pcPermiso === "granted";
  etiqueta.textContent = permisoOk ? "Vinculada" : "Permiso pendiente";
  etiqueta.className = `etiqueta ${permisoOk ? "ok" : "malo"}`;
  const resumen = S.pcResumen;
  cont.innerHTML = `
    <div class="panel-caja">
      <div class="datos">
        <div class="dato"><div class="etiqueta-dato">Carpeta del PC</div>
          <div class="valor">${esc(S.pcHandle.name)}</div></div>
        <div class="dato"><div class="etiqueta-dato">Última sincronización</div>
          <div class="valor">${S.pcUltima ? esc(tiempoRel(S.pcUltima)) : "nunca"}</div></div>
        <div class="dato"><div class="etiqueta-dato">Archivos en el PC</div>
          <div class="valor">${resumen ? resumen.pc : "—"}</div></div>
        <div class="dato"><div class="etiqueta-dato">Cambios en esta vuelta</div>
          <div class="valor">${resumen ? `${resumen.subidos} ↑ · ${resumen.bajados} ↓` : "—"}</div></div>
      </div>
      ${!permisoOk ? `<div class="aviso-caja">Chrome cerró el acceso a la carpeta. Pulsa
        <b>Reconectar</b> para volver a permitirlo.</div>` : ""}
      ${S.pcSync ? '<div class="progreso-sync"><span></span></div>' : ""}
      <div class="botones-fila" style="margin-top:14px">
        ${permisoOk
          ? '<button class="btn primario" id="btn-sync-pc">Sincronizar ahora</button>'
          : '<button class="btn primario" id="btn-reconectar-pc">Reconectar carpeta</button>'}
        <button class="btn" id="btn-cambiar-pc">Elegir otra carpeta</button>
        <div style="flex:1"></div>
        <button class="btn suave pequeno" id="btn-desvincular-pc">Desvincular</button>
      </div>
    </div>
    <div class="panel-caja">
      <h3>Reglas de sincronización</h3>
      <div class="datos">
        <div class="dato"><div class="etiqueta-dato">PC → teléfono</div><div class="valor">Lo que edites o crees en el PC se sube al proyecto.</div></div>
        <div class="dato"><div class="etiqueta-dato">Teléfono → PC</div><div class="valor">Lo que haga el agente aparece en tu carpeta.</div></div>
        <div class="dato"><div class="etiqueta-dato">Conflictos</div><div class="valor">Gana la versión del teléfono.</div></div>
      </div>
      <p class="mini">Se ignoran carpetas como <code>.git</code>, <code>node_modules</code> o
      <code>dist</code>. Los archivos de más de 8 MB no se sincronizan.</p>
    </div>`;

  const btnSync = $("#btn-sync-pc");
  if (btnSync) btnSync.onclick = () => sincronizarPC(true);
  const btnRe = $("#btn-reconectar-pc");
  if (btnRe) btnRe.onclick = reconectarPermisoPC;
  $("#btn-cambiar-pc").onclick = vincularCarpetaPC;
  $("#btn-desvincular-pc").onclick = desvincularPC;
}

async function vincularCarpetaPC() {
  if (!soportaCarpetaPC()) return;
  try {
    const handle = await window.showDirectoryPicker({ mode: "readwrite", id: "antigem-proyecto" });
    const permiso = await handle.requestPermission({ mode: "readwrite" });
    if (permiso !== "granted") {
      toast("No se concedió permiso para escribir en la carpeta", "aviso");
      return;
    }
    S.pcHandle = handle;
    S.pcPermiso = "granted";
    await idbSet(`handle:${S.carpeta}`, handle);
    toast(`Carpeta vinculada: ${handle.name}`);
    renderPC();
    await sincronizarPC(true);
  } catch (err) {
    if (err && err.name !== "AbortError") toast(err.message || "No se pudo abrir la carpeta", "malo");
  }
}

async function reconectarPermisoPC() {
  if (!S.pcHandle) return;
  try {
    const permiso = await S.pcHandle.requestPermission({ mode: "readwrite" });
    S.pcPermiso = permiso;
    renderPC();
    if (permiso === "granted") await sincronizarPC(true);
  } catch (err) {
    toast(err.message, "malo");
  }
}

async function desvincularPC() {
  const ok = await confirmar({
    titulo: "Desvincular carpeta del PC",
    texto: "Se dejarán de sincronizar los archivos con esa carpeta. No se borra nada en el PC ni en el proyecto.",
    boton: "Desvincular",
    peligro: true,
  });
  if (!ok) return;
  await idbDel(`handle:${S.carpeta}`);
  await idbDel(`sync:${S.carpeta}`);
  await idbDel(`ultima:${S.carpeta}`);
  S.pcHandle = null;
  S.pcPermiso = "sin";
  S.pcUltima = 0;
  S.pcResumen = null;
  renderPC();
  toast("Carpeta del PC desvinculada");
}

async function escanearPC(handle, previos = {}) {
  const mapa = new Map();
  let total = 0;
  let completo = true;

  async function recorrer(dir, base) {
    for await (const [nombre, hijo] of dir.entries()) {
      if (total > 1800) { completo = false; return; }
      if (nombre.startsWith(".") && nombre !== ".gitignore" && nombre !== ".env.example") continue;
      const ruta = base ? `${base}/${nombre}` : nombre;
      if (hijo.kind === "directory") {
        if (IGNORAR_PC.has(nombre)) continue;
        await recorrer(hijo, ruta);
        continue;
      }
      if (hijo.kind !== "file") continue;
      let archivo;
      try {
        archivo = await hijo.getFile();
      } catch {
        continue;
      }
      if (archivo.size > 8 * 1024 * 1024) continue;

      // Si el tamano y la fecha no cambiaron desde la ultima vuelta, se
      // reutiliza el hash y no se lee el archivo entero.
      const previo = previos[ruta];
      const igual =
        previo &&
        previo.s === archivo.size &&
        previo.m === archivo.lastModified &&
        typeof previo.h === "string" &&
        previo.h.length > 0;

      if (igual) {
        mapa.set(ruta, {
          h: previo.h,
          s: archivo.size,
          m: archivo.lastModified,
          handle: hijo,
        });
        total++;
        continue;
      }

      if (archivo.size > 4 * 1024 * 1024) {
        mapa.set(ruta, {
          h: `g:${archivo.size}`,
          s: archivo.size,
          m: archivo.lastModified,
          handle: hijo,
        });
        total++;
        continue;
      }
      const buffer = await archivo.arrayBuffer();
      mapa.set(ruta, {
        h: await hashSha1(buffer),
        s: archivo.size,
        m: archivo.lastModified,
        handle: hijo,
      });
      total++;
    }
  }

  await recorrer(handle, "");
  return { mapa, completo };
}

async function leerCarpetaPC(handle, ruta) {
  const partes = ruta.split("/");
  let actual = handle;
  for (const parte of partes.slice(0, -1)) {
    actual = await actual.getDirectoryHandle(parte);
  }
  const nombre = partes[partes.length - 1];
  const archivoHandle = await actual.getFileHandle(nombre);
  const archivo = await archivoHandle.getFile();
  return { handle: archivoHandle, archivo, buffer: await archivo.arrayBuffer() };
}

async function escribirEnPC(handle, ruta, buffer) {
  const partes = ruta.split("/");
  let actual = handle;
  for (const parte of partes.slice(0, -1)) {
    actual = await actual.getDirectoryHandle(parte, { create: true });
  }
  const archivoHandle = await actual.getFileHandle(partes[partes.length - 1], { create: true });
  const stream = await archivoHandle.createWritable();
  await stream.write(buffer);
  await stream.close();
}

async function borrarEnPC(handle, ruta) {
  const partes = ruta.split("/");
  let actual = handle;
  for (const parte of partes.slice(0, -1)) {
    actual = await actual.getDirectoryHandle(parte);
  }
  await actual.removeEntry(partes[partes.length - 1]);
}

async function sincronizarPC(manual) {
  if (!S.pcHandle || S.pcSync || S.pcPermiso !== "granted" || !S.carpeta) return;
  S.pcSync = true;
  renderPC();

  try {
    const datos = await api("/__api/fs/lista");
    const telefono = new Map(
      (datos.archivos || [])
        .filter((a) => (a.s || 0) <= 8 * 1024 * 1024)
        .map((a) => [a.p, a]),
    );
    const claveSync = `sync:${S.carpeta}`;
    const claveMeta = `meta:${S.carpeta}`;
    const anterior = (await idbGet(claveSync)) || {};
    const metaPrevia = (await idbGet(claveMeta)) || {};
    const pcEscaneo = await escanearPC(S.pcHandle, metaPrevia);
    const pc = pcEscaneo.mapa;
    const puedeBorrar = pcEscaneo.completo && !datos.truncado;
    const siguiente = { ...anterior };

    // Guarda tamano/fecha/hash para no releer los archivos que no cambiaron.
    await idbSet(
      claveMeta,
      Object.fromEntries(
        [...pc].map(([ruta, datosPC]) => [
          ruta,
          { s: datosPC.s, m: datosPC.m, h: datosPC.h },
        ]),
      ),
    );

    const subir = [];
    const bajar = [];
    const borrar = [];
    let conflictos = 0;

    const rutas = new Set([...telefono.keys(), ...pc.keys()]);
    for (const ruta of rutas) {
      const t = telefono.get(ruta);
      const p = pc.get(ruta);
      const antes = anterior[ruta];

      if (t && !p) {
        bajar.push(ruta);
        continue;
      }
      if (p && !t) {
        if (antes && antes === p.h && puedeBorrar) {
          borrar.push(ruta);
        } else {
          subir.push(ruta);
        }
        continue;
      }
      if (!t || !p) continue;
      if (t.h === p.h) {
        siguiente[ruta] = t.h;
        continue;
      }
      const cambioTelefono = t.h !== antes;
      const cambioPC = p.h !== antes;
      if (!antes) {
        // Primer enlace: si ambos existen y difieren, gana el teléfono.
        conflictos++;
        bajar.push(ruta);
      } else if (cambioTelefono && !cambioPC) {
        bajar.push(ruta);
      } else if (!cambioTelefono && cambioPC) {
        subir.push(ruta);
      } else {
        conflictos++;
        bajar.push(ruta);
      }
    }

    let subidos = 0;
    let bajados = 0;
    let borrados = 0;

    if (subir.length) {
      const archivos = [];
      for (const ruta of subir.slice(0, 60)) {
        try {
          const leido = await leerCarpetaPC(S.pcHandle, ruta);
          archivos.push({ p: ruta, b64: base64DesdeBuffer(leido.buffer) });
        } catch {
          // El archivo pudo desaparecer entre el escaneo y la lectura.
        }
      }
      if (archivos.length) {
        const res = await apiJson("/__api/pc/subir", { archivos });
        subidos = res.escritos?.length || 0;
        for (const e of res.escritos || []) {
          siguiente[e.p] = pc.get(e.p)?.h || e.h;
        }
      }
    }

    for (const ruta of bajar.slice(0, 60)) {
      try {
        const datosArchivo = await api(`/__api/fs/archivo?p=${encodeURIComponent(ruta)}`);
        const contenido = datosArchivo.archivo;
        await escribirEnPC(S.pcHandle, ruta, bufferDesdeBase64(contenido.b64));
        siguiente[ruta] = telefono.get(ruta)?.h || contenido.h || "";
        bajados++;
      } catch {
        // Si un archivo no se puede escribir, se reintenta en la próxima vuelta.
      }
    }

    for (const ruta of borrar.slice(0, 40)) {
      try {
        await borrarEnPC(S.pcHandle, ruta);
        delete siguiente[ruta];
        borrados++;
      } catch {
        // Ya no existe.
      }
    }

    // Quitar del mapa archivos que ya no están en ninguno de los dos lados.
    if (puedeBorrar) {
      for (const ruta of Object.keys(siguiente)) {
        if (!telefono.has(ruta) && !pc.has(ruta)) delete siguiente[ruta];
      }
    }

    await idbSet(claveSync, siguiente);
    S.pcUltima = Date.now();
    await idbSet(`ultima:${S.carpeta}`, S.pcUltima);
    S.pcResumen = {
      pc: pc.size,
      subidos,
      bajados,
      borrados,
      conflictos,
    };
    if (subidos || bajados || borrados) {
      toast(`PC sincronizado: ${subidos} subidos · ${bajados} bajados${borrados ? ` · ${borrados} borrados` : ""}`);
      cargarArbol(false);
      refrescarChipRepo();
    } else if (manual) {
      toast("La carpeta del PC ya está al día");
    }
  } catch (err) {
    if (manual) toast(`Sincronización con el PC: ${err.message}`, "malo");
  } finally {
    S.pcSync = false;
    renderPC();
  }
}

/* ------------------------------------------------------------------ */
/* Consola de depuracion                                               */
/* ------------------------------------------------------------------ */

const DIAG_ICONO = { ok: "OK", aviso: "!", error: "X" };
const DIAG_ETIQUETA = { ok: "Todo correcto", aviso: "Con avisos", error: "Con errores" };

async function cargarDiagnostico(forzar) {
  if (S.diagCargando) return;
  if (!forzar && S.diagCuando && Date.now() - S.diagCuando < 10000) return;
  S.diagCargando = true;
  const chip = $("#diag-etiqueta");
  chip.textContent = "Revisando…";
  chip.className = "etiqueta";
  try {
    const datos = await api("/__api/diagnostico");
    S.diag = datos;
    S.diagCuando = Date.now();
    renderDiagnostico(datos);
    if (S.diagLogAuto) cargarLogs();
  } catch (err) {
    chip.textContent = "Sin respuesta";
    chip.className = "etiqueta malo";
    $("#diag-resumen").className = "diag-resumen error";
    $("#diag-resumen").innerHTML =
      `<b>No se pudo revisar</b><p>${esc(err.message)}</p>`;
  } finally {
    S.diagCargando = false;
  }
}

function renderDiagnostico(datos) {
  const estado = ["ok", "aviso", "error"].includes(datos.estado) ? datos.estado : "aviso";
  const chip = $("#diag-etiqueta");
  chip.textContent = DIAG_ETIQUETA[estado];
  chip.className = `etiqueta ${estado === "ok" ? "ok" : estado === "error" ? "malo" : ""}`;

  $("#diag-resumen").className = `diag-resumen ${estado}`;
  $("#diag-resumen").innerHTML =
    `<b>${esc(DIAG_ETIQUETA[estado])}</b><p>${esc(datos.resumen || "")}</p>`;

  const checks = Array.isArray(datos.comprobaciones) ? datos.comprobaciones : [];
  $("#diag-comprobaciones").innerHTML = checks
    .map(
      (c) => `
      <article class="diag-check ${esc(c.estado)}">
        <span class="icono" aria-hidden="true">${esc(DIAG_ICONO[c.estado] || "?")}</span>
        <div>
          <div class="titulo">${esc(c.titulo)}</div>
          <div class="detalle">${esc(c.detalle)}</div>
          ${c.accion ? `<div class="accion">→ ${esc(c.accion)}</div>` : ""}
        </div>
      </article>`,
    )
    .join("");

  const cuando = datos.cuando ? new Date(datos.cuando) : new Date();
  $("#diag-cuando").textContent = `Revisado a las ${cuando.toLocaleTimeString("es", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })}`;
}

async function cargarLogs(forzar) {
  if (S.vista !== "consola") return;
  const nombre = $("#diag-log-nombre").value;
  try {
    const datos = await api(
      `/__api/logs?nombre=${encodeURIComponent(nombre)}&lineas=220`,
    );
    const el = $("#diag-log");
    const alFinal = el.scrollTop + el.clientHeight >= el.scrollHeight - 40;
    el.textContent = datos.texto || "(vacío)";
    if (alFinal || forzar) el.scrollTop = el.scrollHeight;
  } catch (err) {
    if (forzar) toast(`No se pudo leer el registro: ${err.message}`, "malo");
  }
}

async function copiarLog() {
  const texto = $("#diag-log").textContent || "";
  try {
    await navigator.clipboard.writeText(texto);
    toast("Registro copiado");
  } catch {
    const area = document.createElement("textarea");
    area.value = texto;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
    toast("Registro copiado");
  }
}

async function modelosDirectos() {
  const ok = await confirmar({
    titulo: "Modelos directos",
    texto:
      "El relay dejará de depender del proxy del PC y saldrá por la red del " +
      "teléfono. Se asegura de que el relay siga escuchando, así que no corta " +
      "la conexión del agente. El conector sigue abierto.",
    boton: "Pasar a directo",
  });
  if (!ok) return;
  try {
    const r = await apiJson("/__api/directo");
    toast(r.mensaje, r.relay ? "" : "aviso");
    cargarDiagnostico(true);
  } catch (err) {
    toast(`No se pudo cambiar: ${err.message}`, "malo");
  }
}

async function activarKillSwitch() {
  const ok = await confirmar({
    titulo: "Kill switch",
    texto:
      "Corta el conector, quita el proxy de ~/.zprofile y deja los modelos en " +
      "directo. El relay sigue vivo para que este AntiGem no pierda la " +
      "conexión; si quieres apagarlo también, usa bash kill-switch.sh --relay " +
      "y reinicia AntiGem.",
    boton: "Activar kill switch",
    peligro: true,
  });
  if (!ok) return;
  try {
    const r = await apiJson("/__api/killswitch");
    $("#diag-etiqueta").textContent = "Conector detenido";
    $("#diag-etiqueta").className = "etiqueta malo";
    $("#diag-resumen").className = "diag-resumen error";
    $("#diag-resumen").innerHTML =
      `<b>Kill switch activado</b><p>${esc(r.mensaje)}</p>` +
      `<p class="mini" style="margin-top:8px">Esta página ya no puede hablar con el conector. ` +
      `Para volver: <code>bash iniciar.sh</code> en el terminal del teléfono.</p>`;
    $("#diag-comprobaciones").innerHTML = "";
    $("#diag-cuando").textContent = "";
    S.diag = null;
    S.diagCuando = 0;
    toast("Kill switch activado", "aviso");
  } catch (err) {
    toast(`No se pudo activar: ${err.message}`, "malo");
  }
}

/* ------------------------------------------------------------------ */
/* Ayuda                                                               */
/* ------------------------------------------------------------------ */

function mostrarAyuda() {
  const modal = $("#modal");
  modal.hidden = false;
  modal.innerHTML = `
    <div class="modal-caja">
      <h3>AntiGem · espacio de trabajo</h3>
      <p>Esta pantalla reemplaza la interfaz de OpenCode y trabaja contra el
      mismo servidor del teléfono.</p>
      <div class="datos">
        <div class="dato"><div class="etiqueta-dato">Chat</div><div class="valor">Habla con el agente, cambia de modelo y detén una tarea.</div></div>
        <div class="dato"><div class="etiqueta-dato">Archivos</div><div class="valor">Árbol, visor y editor. Ctrl+S guarda.</div></div>
        <div class="dato"><div class="etiqueta-dato">Repo</div><div class="valor">Crea el repositorio público y revisa la sincronización.</div></div>
        <div class="dato"><div class="etiqueta-dato">PC</div><div class="valor">Vincula una carpeta de Windows (Chrome/Edge en localhost).</div></div>
        <div class="dato"><div class="etiqueta-dato">Consola</div><div class="valor">Diagnóstico del relay y del proxy, registros y kill switch.</div></div>
      </div>
      <p class="mini">Clic derecho en una sesión para renombrarla.</p>
      <div class="aviso-caja info">
        <b>VPN:</b> funciona con una VPN en el teléfono o en el PC. La pantalla de
        inicio del conector y <code>bash estado.sh</code> muestran la dirección de la
        VPN además de la Wi-Fi; usa la que corresponda. Si la VPN está solo en el PC,
        permite el acceso a la red local (split tunneling) o apágala mientras usas el
        conector. Si está en el teléfono, el PC no necesita nada cuando usa la misma
        Wi-Fi.
      </div>
      <div class="modal-acciones">
        <button class="btn primario" id="modal-cerrar">Entendido</button>
      </div>
    </div>`;
  $("#modal-cerrar").onclick = cerrarModal;
}

/* Permisos del agente */
document.addEventListener("DOMContentLoaded", () => {
  $("#permiso-una").addEventListener("click", () => responderPermiso("once"));
  $("#permiso-siempre").addEventListener("click", () => responderPermiso("always"));
  $("#permiso-no").addEventListener("click", () => responderPermiso("reject"));
  $("#modal").addEventListener("click", (e) => {
    if (e.target.id === "modal") cerrarModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("#modal").hidden) cerrarModal();
  });
});
