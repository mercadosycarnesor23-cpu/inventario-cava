/* ==========================================================================
   Inventario Cava - version en la nube (Supabase)
   Misma app que la version local, pero los datos viven en Supabase en vez de
   en un servidor propio, para que se pueda entrar desde cualquier lugar.
   ========================================================================== */

const MOTIVOS = ["Merma / daño", "Consumo interno", "Error de conteo", "Robo / pérdida", "Ajuste", "Otro"];
const MOTIVOS_CORRECCION = ["Error de edición", "Código incorrecto", "Peso/kilaje incorrecto", "Otro"];

const sb = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY);

let productos = [];
let productosPorId = {};
let estado = [];
let editandoProductoId = null;

/* ---------- utilidades ---------- */

function todayISO() {
  const d = new Date();
  const tz = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - tz).toISOString().slice(0, 10);
}

function horaActual() {
  const d = new Date();
  return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
}

function fechaTrabajo() {
  return document.getElementById("fechaTrabajo").value || todayISO();
}

function fmt(n, unidad) {
  if (n === null || n === undefined) return "—";
  const num = Number(n);
  const texto = unidad === "UND" ? num.toLocaleString("es-CO", { maximumFractionDigits: 0 })
                                  : num.toLocaleString("es-CO", { maximumFractionDigits: 2 });
  return texto + " " + (unidad || "");
}

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function toast(msg, isError) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.hidden = false;
  el.classList.toggle("error", !!isError);
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.hidden = true; }, 3200);
}

function throwIfError(error) {
  if (error) throw new Error(error.message || "Error de Supabase");
}

/* ---------- puerta de acceso (clave simple, no es seguridad real) ----------
   Tres claves: "editar" (todo, incluye marcar el pedido), "platano" (edita solo
   la pestana Platano y el resto solo lo ve) y "ver" (solo consulta). El rol se
   guarda en sessionStorage y se usa para ocultar los controles de
   guardar/editar/eliminar y para bloquear esas acciones a nivel de datos. */

function rolActual() {
  return sessionStorage.getItem("inv_rol") || "";
}
// Solo lectura para todo lo que NO es Platano (ver y platano)
function esSoloLectura() {
  const rol = rolActual();
  return rol === "ver" || rol === "platano";
}
// Solo lectura dentro de Platano (solo el rol "ver"; "platano" y "editar" pueden editar)
function esSoloLecturaPlatano() {
  return rolActual() === "ver";
}
function puedeMarcarPedido() {
  const rol = rolActual();
  return rol === "editar" || rol === "caja";
}
// Con la clave de platano solo se ve la pestana Platano.
const TABS_PERMITIDAS = { platano: ["platano"] };
// La pestana "Caja" es la unica que NO sigue la regla de arriba: es exclusiva
// de la clave de caja (rol "caja"), ni siquiera la clave de edicion total la ve.
function aplicarRolEnPantalla() {
  const rol = rolActual();
  document.body.classList.toggle("rol-ver", rol === "ver");
  document.body.classList.toggle("rol-platano", rol === "platano");
  const badge = document.getElementById("badgeSoloLectura");
  if (badge) {
    badge.hidden = !(rol === "ver" || rol === "platano");
    badge.textContent = rol === "platano" ? "Solo plátano" : "Solo lectura";
  }
  const permitidas = TABS_PERMITIDAS[rol];
  document.querySelectorAll(".tab-btn").forEach(b => {
    if (b.dataset.tab === "caja") { b.hidden = rol !== "caja"; return; }
    b.hidden = !!permitidas && !permitidas.includes(b.dataset.tab);
  });
  const btnRespaldo = document.getElementById("btnBackup");
  if (btnRespaldo) btnRespaldo.hidden = rol === "platano";
  const activa = document.querySelector(".tab-btn.active");
  if (!activa || activa.hidden) {
    const destino = permitidas
      ? document.querySelector(`.tab-btn[data-tab="${permitidas[permitidas.length - 1]}"]`)
      : document.querySelector(".tab-btn:not([hidden])");
    if (destino) {
      document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach(p => p.classList.remove("active"));
      destino.classList.add("active");
      document.getElementById("tab-" + destino.dataset.tab).classList.add("active");
      actualizarTabActualLabel(destino);
    }
  }
}
function abrirCompuerta() {
  const ok = !!rolActual();
  document.getElementById("gateOverlay").hidden = ok;
  aplicarRolEnPantalla();
}
document.getElementById("gateEntrar").addEventListener("click", intentarEntrar);
document.getElementById("gatePassword").addEventListener("keydown", (e) => { if (e.key === "Enter") intentarEntrar(); });
function intentarEntrar() {
  const val = document.getElementById("gatePassword").value;
  if (val === window.APP_PASSWORD) {
    sessionStorage.setItem("inv_rol", "editar");
  } else if (window.APP_PASSWORD_PLATANO && val === window.APP_PASSWORD_PLATANO) {
    sessionStorage.setItem("inv_rol", "platano");
  } else if (window.APP_PASSWORD_CAJA && val === window.APP_PASSWORD_CAJA) {
    sessionStorage.setItem("inv_rol", "caja");
  } else if (val === window.APP_PASSWORD_VIEW) {
    sessionStorage.setItem("inv_rol", "ver");
  } else {
    document.getElementById("gateError").hidden = false;
    return;
  }
  document.getElementById("gateError").hidden = true;
  document.getElementById("gateOverlay").hidden = true;
  aplicarRolEnPantalla();
}
abrirCompuerta();

/* ---------- modal generico ---------- */

function abrirModal(titulo, bodyHtml, { textoConfirmar = "Guardar", onConfirm = null, textoCancelar = "Cancelar", ocultarCancelar = false } = {}) {
  document.getElementById("modalTitulo").textContent = titulo;
  document.getElementById("modalBody").innerHTML = bodyHtml;
  document.getElementById("modalConfirmar").textContent = textoConfirmar;
  document.getElementById("modalCancelar").textContent = textoCancelar;
  document.getElementById("modalCancelar").hidden = ocultarCancelar;
  document.getElementById("modalOverlay").hidden = false;
  document.getElementById("modalConfirmar").onclick = () => { if (onConfirm) onConfirm(); };
}
function cerrarModal() { document.getElementById("modalOverlay").hidden = true; }
document.getElementById("modalCancelar").addEventListener("click", cerrarModal);
document.getElementById("modalOverlay").addEventListener("click", (e) => { if (e.target.id === "modalOverlay") cerrarModal(); });

/* ==========================================================================
   TABS
   ========================================================================== */

function actualizarTabActualLabel(btn) {
  document.getElementById("tabActualLabel").textContent = btn.textContent.trim();
}
document.getElementById("tabs").addEventListener("click", (e) => {
  const btn = e.target.closest(".tab-btn");
  if (!btn) return;
  document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
  document.querySelectorAll(".tab-panel").forEach(p => p.classList.remove("active"));
  btn.classList.add("active");
  document.getElementById("tab-" + btn.dataset.tab).classList.add("active");
  actualizarTabActualLabel(btn);
  cerrarMenu();
  if (btn.dataset.tab === "pedido") cargarPedido().then(renderPedido).catch(() => {});
  if (btn.dataset.tab === "caja") cargarCaja().then(renderCaja).catch(() => {});
  refrescarTodo();
  actualizarBarraScroll();
});
actualizarTabActualLabel(document.querySelector(".tab-btn.active"));
document.getElementById("fechaTrabajo").addEventListener("change", refrescarTodo);

/* Al desplazar: oculta el header para ganar espacio, y en la pestaña de
   Plátano muestra una barrita fija arriba con el saldo actual (verde/maduro)
   para no perderlo de vista mientras se navega el formulario. El buscador
   del Pedido queda pegado arriba: justo debajo del header cuando se ve, o
   en el borde de la pantalla cuando el header se esconde. */
let ultimoScrollY = window.scrollY;
function actualizarBarraScroll() {
  const y = window.scrollY;
  const header = document.querySelector(".topbar");
  const bajando = y > ultimoScrollY && y > 60;
  header.classList.toggle("header-oculto", bajando);
  ultimoScrollY = y;
  const topFijo = bajando ? 0 : header.offsetHeight;
  document.documentElement.style.setProperty("--alto-header", topFijo + "px");

  const enPlatano = document.getElementById("tab-platano").classList.contains("active");
  document.getElementById("platanoMiniBar").hidden = !(enPlatano && y > 160);

  // Sombra bajo el buscador del pedido solo cuando ya quedó pegado arriba.
  const sentinela = document.getElementById("pedidoBuscarSentinela");
  if (sentinela && sentinela.offsetParent !== null) {
    document.getElementById("pedidoBuscarWrap").classList.toggle("fijo", sentinela.getBoundingClientRect().top < topFijo);
  }
}
window.addEventListener("scroll", actualizarBarraScroll, { passive: true });
window.addEventListener("resize", actualizarBarraScroll);

/* Menu hamburguesa (solo se ve en pantallas chicas, ver css) */
function cerrarMenu() {
  document.getElementById("tabs").classList.remove("open");
  document.getElementById("menuToggle").setAttribute("aria-expanded", "false");
}
document.getElementById("menuToggle").addEventListener("click", () => {
  const abierto = document.getElementById("tabs").classList.toggle("open");
  document.getElementById("menuToggle").setAttribute("aria-expanded", abierto ? "true" : "false");
});

/* ==========================================================================
   CAPA DE DATOS (Supabase)
   ========================================================================== */

function mapProducto(row) {
  return { id: row.id, codigo: row.codigo, nombre: row.nombre, unidad: row.unidad };
}
function mapInventario(row) {
  return {
    tipo: "inventario", id: row.id, productoId: row.producto_id, fecha: row.fecha, hora: row.hora,
    modo: row.modo, valor: Number(row.valor), notas: row.notas, creadoEn: row.creado_en,
    pesoBruto: row.peso_bruto === null || row.peso_bruto === undefined ? null : Number(row.peso_bruto),
    numCanastas: row.num_canastas === null || row.num_canastas === undefined ? null : Number(row.num_canastas),
  };
}
function mapDespacho(row) {
  return {
    tipo: "despacho", id: row.id, productoId: row.producto_id, fecha: row.fecha, hora: row.hora,
    disponibleAntes: Number(row.disponible_antes), bello: Number(row.bello), colores: Number(row.colores),
    puntosExpres: Number(row.puntos_expres), totalDespachado: Number(row.total_despachado),
    queda: Number(row.queda), notas: row.notas, creadoEn: row.creado_en,
  };
}
function mapDiferencia(row) {
  return {
    id: row.id, productoId: row.producto_id, fecha: row.fecha,
    valorEsperado: Number(row.valor_esperado), valorReal: Number(row.valor_real),
    diferencia: Number(row.diferencia), motivo: row.motivo, nota: row.nota, creadoEn: row.creado_en,
  };
}
function mapCorreccion(row) {
  return {
    id: row.id, tipo: row.tipo, productoId: row.producto_id, fecha: row.fecha,
    valorAnterior: row.valor_anterior === null ? null : Number(row.valor_anterior),
    valorNuevo: row.valor_nuevo === null ? null : Number(row.valor_nuevo),
    motivo: row.motivo, nota: row.nota, creadoEn: row.creado_en,
  };
}

async function fetchStockRow(productoId) {
  const { data, error } = await sb.from("stock").select("*").eq("producto_id", productoId).maybeSingle();
  throwIfError(error);
  return data;
}

async function upsertStock(productoId, valor, fecha, origen) {
  const { error } = await sb.from("stock").upsert({
    producto_id: productoId, valor, fecha, origen, actualizado_en: new Date().toISOString(),
  });
  throwIfError(error);
}

async function movimientosDeProducto(productoId) {
  const [{ data: invs, error: e1 }, { data: desps, error: e2 }] = await Promise.all([
    sb.from("inventarios").select("*").eq("producto_id", productoId),
    sb.from("despachos").select("*").eq("producto_id", productoId),
  ]);
  throwIfError(e1); throwIfError(e2);
  const items = [
    ...(invs || []).map(r => ({ id: r.id, tipo: "inventario", valor: Number(r.valor), fecha: r.fecha, creadoEn: r.creado_en })),
    ...(desps || []).map(r => ({ id: r.id, tipo: "despacho", valor: Number(r.queda), fecha: r.fecha, creadoEn: r.creado_en })),
  ];
  items.sort((a, b) => a.creadoEn.localeCompare(b.creadoEn));
  return items;
}

async function ultimoMovimientoDeProducto(productoId) {
  const items = await movimientosDeProducto(productoId);
  return items.length ? items[items.length - 1] : null;
}

async function registrarCorreccion({ tipo, productoId, fecha, valorAnterior, valorNuevo, motivo, nota, inventarioId }) {
  const { error } = await sb.from("correcciones").insert({
    tipo, producto_id: productoId, fecha, valor_anterior: valorAnterior, valor_nuevo: valorNuevo,
    motivo: motivo || null, nota: nota || null, inventario_id: inventarioId || null,
  });
  throwIfError(error);
}

/* ==========================================================================
   CARGA DE DATOS
   ========================================================================== */

async function cargarProductos() {
  const data = await traerTodas(() => sb.from("productos").select("*").order("nombre").order("id"));
  productos = data.map(mapProducto);
  productosPorId = {};
  productos.forEach(p => { productosPorId[p.id] = p; });
}

// Datos de la fecha de trabajo guardados en memoria. Los llena cargarEstado() y
// el tiempo real los actualiza al instante cuando otro equipo guarda algo, sin
// volver a descargar todo.
const diaCache = { fecha: null, stock: new Map(), inv: new Map(), desp: new Map(), sug: new Map() };

async function cargarEstado() {
  const fecha = fechaTrabajo();
  const [{ data: stockRows, error: e1 }, { data: invHoy, error: e2 }, { data: despHoy, error: e3 }, { data: sugHoy, error: e4 }] = await Promise.all([
    traerTodas(() => sb.from("stock").select("*").order("producto_id")).then(data => ({ data, error: null })),
    sb.from("inventarios").select("*").eq("fecha", fecha),
    sb.from("despachos").select("*").eq("fecha", fecha),
    sb.from("sugeridos").select("*").eq("fecha", fecha),
  ]);
  throwIfError(e1); throwIfError(e2); throwIfError(e3); throwIfError(e4);
  diaCache.fecha = fecha;
  diaCache.stock = new Map((stockRows || []).map(r => [r.producto_id, r]));
  diaCache.inv = new Map((invHoy || []).map(r => [r.id, r]));
  diaCache.desp = new Map((despHoy || []).map(r => [r.id, r]));
  diaCache.sug = new Map((sugHoy || []).map(r => [r.producto_id, r]));
  construirEstado();
}

function construirEstado() {
  const stockPorProd = {};
  diaCache.stock.forEach(r => { stockPorProd[r.producto_id] = r; });

  const invPorProd = {};
  diaCache.inv.forEach(r => { invPorProd[r.producto_id] = r; }); // un solo registro por producto y fecha

  const despPorProd = {};
  Array.from(diaCache.desp.values()).map(mapDespacho).forEach(r => {
    if (!despPorProd[r.productoId]) despPorProd[r.productoId] = { total: 0, bello: 0, colores: 0, expres: 0 };
    despPorProd[r.productoId].total += r.totalDespachado;
    despPorProd[r.productoId].bello += r.bello;
    despPorProd[r.productoId].colores += r.colores;
    despPorProd[r.productoId].expres += r.puntosExpres;
  });

  const sugPorProd = {};
  diaCache.sug.forEach(r => { sugPorProd[r.producto_id] = r; });

  estado = productos.map(p => {
    const s = stockPorProd[p.id];
    const invRow = invPorProd[p.id];
    const inv = invRow ? mapInventario(invRow) : null;
    const d = despPorProd[p.id] || { total: 0, bello: 0, colores: 0, expres: 0 };
    const sug = sugPorProd[p.id];
    return {
      id: p.id, codigo: p.codigo, nombre: p.nombre, unidad: p.unidad,
      stockActual: s ? Number(s.valor) : null, stockFecha: s ? s.fecha : null, stockOrigen: s ? s.origen : null,
      inventarioId: inv ? inv.id : null, inventariadoHoy: !!inv,
      inventarioHoyValor: inv ? inv.valor : null, inventarioHoyNotas: inv ? inv.notas : null,
      inventarioHoyHora: inv ? inv.hora : null,
      inventarioHoyPesoBruto: inv ? inv.pesoBruto : null,
      inventarioHoyNumCanastas: inv ? inv.numCanastas : null,
      inventarioHoyPesadas: invRow ? pesadasDeInventario(invRow) : [],
      despachadoHoyTotal: d.total, despachadoHoyBello: d.bello, despachadoHoyColores: d.colores, despachadoHoyExpres: d.expres,
      sugeridoBello: sug ? Number(sug.bello) : 0, sugeridoColores: sug ? Number(sug.colores) : 0, sugeridoExpres: sug ? Number(sug.puntos_expres) : 0,
      tieneSugerido: !!sug,
    };
  });
}

async function refrescarTodo() {
  try {
    await cargarProductos();
    await cargarEstado();
    renderInventarioHoy();
    await renderDespachoHoy();
    renderTablaProductos();
    try {
      await cargarPlatano();
      renderPlatano();
    } catch (errPlatano) {
      // No bloquea el resto de la app si todavia no existen las tablas de platano
      // (por ejemplo, antes de correr migration_v4.sql en Supabase).
    }
    if (document.getElementById("tab-pedido").classList.contains("active")) {
      await cargarPedido();
      if (!pedidoError && pedidoFilas.length === 0 && puedeMarcarPedido() && await sembrarPedidoDesdeSugerido()) {
        await cargarPedido();
      }
      renderPedido();
    }
    if (document.getElementById("tab-caja").classList.contains("active")) {
      await cargarCaja();
      renderCaja();
    }
  } catch (err) {
    toast(err.message || "Error cargando datos", true);
  }
}

/* ==========================================================================
   BUSCADOR CON SUGERENCIAS (compartido por Inventario y Despacho)
   ========================================================================== */

// Texto para buscar: sin tildes, en mayúsculas y sin espacios de más (en el
// catálogo hay nombres con espacios dobles, como "TOMATE CHERRY   X 500 G").
function normBusqueda(s) {
  return normalizarNombreSugerido(s).replace(/\s+/g, " ");
}
// Todas las palabras buscadas aparecen en alguno de los textos, en cualquier orden.
function coincideBusqueda(q, ...textos) {
  const donde = textos.map(normBusqueda).join(" ");
  return q.split(" ").every(palabra => donde.includes(palabra));
}

// Primero el código exacto, luego los que empiezan igual y al final los que
// solo contienen las palabras (sin importar tildes, mayúsculas ni el orden).
function buscarProductosPorTexto(texto, limite = 8) {
  const q = normBusqueda(texto);
  if (!q) return [];
  const encontrados = [];
  for (const p of productos) {
    const cod = normBusqueda(p.codigo);
    const nom = normBusqueda(p.nombre);
    let puntos = -1;
    if (cod === q) puntos = 0;
    else if (cod.startsWith(q)) puntos = 1;
    else if (nom.startsWith(q)) puntos = 2;
    else if ((" " + nom).includes(" " + q)) puntos = 3;
    else if (coincideBusqueda(q, nom, cod)) puntos = 4;
    if (puntos >= 0) encontrados.push({ puntos, p });
  }
  encontrados.sort((a, b) => a.puntos - b.puntos || a.p.nombre.localeCompare(b.p.nombre, "es"));
  return encontrados.slice(0, limite).map(x => x.p);
}

// Buscador con lista desplegable: flechas arriba/abajo para moverse, Enter
// elige el resaltado (por defecto el primero) y Esc cierra la lista.
function wireAutocomplete(inputId, dropdownId, onSelect) {
  const input = document.getElementById(inputId);
  const dropdown = document.getElementById(dropdownId);
  let resultados = [];
  let activo = 0;
  const pintarActivo = (desplazar) => {
    dropdown.querySelectorAll("[data-id]").forEach((el, i) => el.classList.toggle("activo", i === activo));
    if (desplazar) dropdown.querySelector(".dropdown-item.activo")?.scrollIntoView({ block: "nearest" });
  };
  const elegir = (id) => {
    dropdown.hidden = true;
    input.value = "";
    onSelect(id);
  };
  input.addEventListener("input", () => {
    const texto = input.value.trim();
    if (!texto) { dropdown.hidden = true; resultados = []; return; }
    resultados = buscarProductosPorTexto(texto);
    activo = 0;
    dropdown.innerHTML = resultados.map(p => `
      <div class="dropdown-item" data-id="${p.id}">
        <span>${escapeHtml(p.nombre)}</span>
        <span class="codigo">${escapeHtml(p.codigo)} · ${p.unidad}</span>
      </div>
    `).join("") || `<div class="dropdown-empty">Sin resultados</div>`;
    dropdown.hidden = false;
    pintarActivo(false);
  });
  input.addEventListener("keydown", (e) => {
    if (dropdown.hidden || !resultados.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); activo = (activo + 1) % resultados.length; pintarActivo(true); }
    else if (e.key === "ArrowUp") { e.preventDefault(); activo = (activo - 1 + resultados.length) % resultados.length; pintarActivo(true); }
    else if (e.key === "Enter") { e.preventDefault(); elegir(resultados[activo].id); }
    else if (e.key === "Escape") { dropdown.hidden = true; }
  });
  dropdown.addEventListener("click", (e) => {
    const el = e.target.closest("[data-id]");
    if (el) elegir(el.dataset.id);
  });
  dropdown.addEventListener("mousemove", (e) => {
    const el = e.target.closest("[data-id]");
    if (!el) return;
    const i = resultados.findIndex(p => p.id === el.dataset.id);
    if (i >= 0 && i !== activo) { activo = i; pintarActivo(false); }
  });
  document.addEventListener("click", (e) => {
    if (e.target !== input && !dropdown.contains(e.target)) dropdown.hidden = true;
  });
}

/* ==========================================================================
   INVENTARIO
   ========================================================================== */

/* Copiar el inventario de hoy al portapapeles en tres columnas separadas por
   tabulador: Código, Producto y Kilos netos consolidados (la suma de todas las
   pesadas del día; en productos por unidad, la cantidad). Al pegarlo con Ctrl+V
   en Excel cada valor cae en su propia columna. */
function numExcel(n) {
  if (n === null || n === undefined) return "";
  return String(Math.round(Number(n) * 100) / 100);
}
function fechaExcel(iso) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}
async function copiarInventarioParaExcel() {
  const filas = estado.filter(it => it.inventariadoHoy);
  if (filas.length === 0) { toast("No hay productos en el inventario de hoy todavía", true); return; }
  const lineas = filas.map(it => [it.codigo, it.nombre, numExcel(it.inventarioHoyValor)].join("\t"));
  const texto = lineas.join("\n");
  try {
    await navigator.clipboard.writeText(texto);
    toast(`Copiado: ${filas.length} producto(s). Pégalo con Ctrl+V en tu Excel.`);
  } catch (err) {
    toast("No se pudo copiar automáticamente (revisa permisos del navegador)", true);
  }
}
document.getElementById("btnCopiarExcel").addEventListener("click", copiarInventarioParaExcel);

/* Modal generico para pedir un motivo al editar o eliminar un conteo de un dia anterior. */
function abrirModalMotivoCorreccion(titulo, mensajeExtra, onConfirmar) {
  const bodyHtml = `
    <div class="modal-body-grid">
      <div class="alerta-box">${mensajeExtra}</div>
      <label>Motivo
        <select id="motivoCorreccionSelect">${MOTIVOS_CORRECCION.map(m => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join("")}</select>
      </label>
      <label>Nota (opcional)
        <input type="text" id="motivoCorreccionNota" placeholder="Detalle adicional...">
      </label>
    </div>
  `;
  abrirModal(titulo, bodyHtml, {
    textoConfirmar: "Confirmar",
    onConfirm: () => {
      const motivo = document.getElementById("motivoCorreccionSelect").value;
      const nota = document.getElementById("motivoCorreccionNota").value.trim();
      onConfirmar(motivo, nota);
    },
  });
}

// Elimina un conteo. Devuelve { requiereMotivoEdicion } en vez de borrar si el
// registro es de un dia anterior al de hoy (real) y no viene motivo.
async function eliminarInventarioCloud(id, motivoEdicion, motivoEdicionNota) {
  if (esSoloLectura()) throw new Error("Estás en modo solo lectura, no puedes eliminar registros.");
  const { data: inv, error } = await sb.from("inventarios").select("*").eq("id", id).single();
  throwIfError(error);
  const ultimo = await ultimoMovimientoDeProducto(inv.producto_id);
  if (!ultimo || ultimo.id !== id) throw new Error("Solo se puede eliminar el ultimo movimiento registrado de este producto");

  const hoyReal = todayISO();
  if (inv.fecha !== hoyReal && !motivoEdicion) {
    return { requiereMotivoEdicion: true, fecha: inv.fecha, valorActual: Number(inv.valor) };
  }
  if (inv.fecha !== hoyReal) {
    await registrarCorreccion({
      tipo: "eliminar", productoId: inv.producto_id, fecha: inv.fecha,
      valorAnterior: Number(inv.valor), valorNuevo: null,
      motivo: motivoEdicion, nota: motivoEdicionNota, inventarioId: inv.id,
    });
  }

  const historial = await movimientosDeProducto(inv.producto_id);
  const idx = historial.findIndex(h => h.id === id);

  await sb.from("diferencias").delete().eq("inventario_id", id);
  await sb.from("inventarios").delete().eq("id", id);

  if (idx > 0) {
    const prev = historial[idx - 1];
    await upsertStock(inv.producto_id, prev.valor, prev.fecha, prev.tipo);
  } else {
    await sb.from("stock").delete().eq("producto_id", inv.producto_id);
  }
  return { ok: true };
}

async function quitarInventario(inventarioId) {
  if (!confirm("¿Quitar este producto del inventario de hoy?")) return;
  try {
    const resultado = await eliminarInventarioCloud(inventarioId);
    if (resultado.requiereMotivoEdicion) {
      abrirModalMotivoCorreccion(
        "Explica por qué eliminas este registro",
        `Este conteo es del <strong>${resultado.fecha}</strong> (un día anterior). Indica el motivo para eliminarlo.`,
        async (motivo, nota) => {
          try {
            await eliminarInventarioCloud(inventarioId, motivo, nota);
            cerrarModal();
            toast("Eliminado con motivo registrado");
            await refrescarTodo();
          } catch (err2) {
            toast(err2.message || "No se pudo eliminar", true);
          }
        }
      );
      return;
    }
    toast("Quitado del inventario de hoy");
    await refrescarTodo();
  } catch (err) {
    toast(err.message || "No se pudo quitar (puede que ya se haya despachado)", true);
  }
}

/* ---------- Registro rápido por pesadas ----------
   Producto (flechas + Enter) → Peso bruto (Enter) → Canastas (Enter = registra).
   Neto = bruto − canastas × tara − descuentos; sin canastas ni descuentos el
   peso ya es neto. Si el producto ya tiene conteo ese día, la pesada se SUMA y
   queda el detalle de cada una (columna "pesadas"). El conteo de cada día va
   solo: no se compara con el día anterior (no todos los despachos pasan por
   esta app), por eso ya no se pide motivo de diferencia. */

const INV_CANASTAS = [
  { nombre: "Canasta 2.2", kg: 2.2 },
  { nombre: "Canasta 1.6", kg: 1.6 },
  { nombre: "Canasta 1.8", kg: 1.8 },
  { nombre: "Canasta 2.0", kg: 2 },
  { nombre: "Canasta 2.3", kg: 2.3 },
  { nombre: "Canasta 2.5", kg: 2.5 },
  { nombre: "Canasta 2.8", kg: 2.8 },
];
const INV_DESC_RAPIDOS = [
  { concepto: "Carreta", kg: 22.6 },
  { concepto: "Caja cartón", kg: 0.5 },
  { concepto: "Carreta", kg: 33.8 },
  { concepto: "Carreta", kg: 22.2 },
  { concepto: "Carreta", kg: 21.2 },
];
let invProd = null;            // producto elegido en el panel
let invDescs = [{ cant: "", kg: "", concepto: "" }];
let invGuardando = false;
let invCola = Promise.resolve();
const invPendientes = new Map(); // productoId -> pesadas que se están guardando
const invFallidas = [];           // pesadas que no se pudieron guardar (para avisar juntas)
let invSinColumnaPesadas = false; // todavía no se corrió migration_v12.sql
let invAvisoMigracion = false;
const invAbiertos = new Set();  // productos con el desplegable abierto en "Inventario de hoy"

function invKg(n) {
  return (Number(n) || 0).toLocaleString("es-CO", { maximumFractionDigits: 2 });
}
// Número escrito a mano: acepta coma o punto decimal ("45,2" o "45.2"); si trae
// los dos, el punto es de miles ("1.234,5").
function numDecimal(v) {
  let s = String(v ?? "").trim().replace(/\s/g, "");
  if (!s) return null;
  if (s.includes(",") && s.includes(".")) s = s.replace(/\./g, "");
  const n = Number(s.replace(",", "."));
  return isNaN(n) ? null : n;
}
function redondear2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}
function descKgDe(ps) {
  return (ps.desc || []).reduce((s, d) => s + (Number(d.cant) || 1) * (Number(d.kg) || 0), 0);
}
function descTexto(ps) {
  return (ps.desc || []).map(d => `${Number(d.cant) > 1 ? invKg(d.cant) + " × " : ""}${d.concepto || "descuento"} ${invKg(d.kg)} kg`).join(", ");
}
// Las pesadas de un conteo. Los conteos guardados antes de las pesadas (o antes
// de correr la migración) se ven como una sola pesada con sus totales.
function pesadasDeInventario(row) {
  if (Array.isArray(row.pesadas) && row.pesadas.length) return row.pesadas;
  const valor = Number(row.valor) || 0;
  const conCanastas = row.modo === "bruto" && row.peso_bruto !== null && row.peso_bruto !== undefined;
  return [{
    hora: row.hora || "",
    bruto: conCanastas ? Number(row.peso_bruto) : valor,
    canastas: conCanastas ? Number(row.num_canastas) || 0 : 0,
    tara: conCanastas ? Number(row.peso_canasta) || 2.2 : 0,
    desc: [], neto: valor, nota: row.notas || "",
  }];
}
function totalesPesadas(pesadas) {
  return pesadas.reduce((t, ps) => {
    t.bruto += Number(ps.bruto) || 0;
    t.canastas += Number(ps.canastas) || 0;
    t.descKg += descKgDe(ps);
    t.neto += Number(ps.neto) || 0;
    return t;
  }, { bruto: 0, canastas: 0, descKg: 0, neto: 0 });
}
// Columnas del conteo calculadas desde sus pesadas. Los totales siguen en las
// columnas de siempre, así "Copiar para Excel" y Despacho funcionan igual.
function datosInventarioDesdePesadas(p, pesadas) {
  const t = totalesPesadas(pesadas);
  const und = p.unidad === "UND";
  const conTara = !und && pesadas.some(ps => Number(ps.canastas) > 0 || descKgDe(ps) > 0);
  const ultimaConCanastas = [...pesadas].reverse().find(ps => Number(ps.canastas) > 0);
  const datos = {
    valor: redondear2(t.neto),
    modo: und ? "unidad" : (conTara ? "bruto" : "neto"),
    peso_bruto: und ? null : redondear2(t.bruto),
    num_canastas: und ? null : t.canastas,
    peso_canasta: ultimaConCanastas ? Number(ultimaConCanastas.tara) : null,
    notas: pesadas.map(ps => String(ps.nota || "").trim()).filter(Boolean).join("; ") || null,
  };
  if (!invSinColumnaPesadas) datos.pesadas = pesadas;
  return datos;
}

// Inserta (id vacío) o actualiza un conteo. Si todavía no existe la columna
// "pesadas" (falta migration_v12.sql), guarda igual sin el detalle.
async function invGuardarFila(id, datos) {
  const intentar = (d) => id
    ? sb.from("inventarios").update(d).eq("id", id).select().single()
    : sb.from("inventarios").insert(d).select().single();
  let { data, error } = await intentar(datos);
  if (error && "pesadas" in datos && /pesadas/i.test(error.message || "")) {
    invSinColumnaPesadas = true;
    const { pesadas, ...sinDetalle } = datos;
    ({ data, error } = await intentar(sinDetalle));
  }
  throwIfError(error);
  return data;
}

// La primera pesada del día deja el stock en lo contado; las siguientes (o quitar
// una) lo mueven solo por la diferencia, para no borrar lo que ya se haya
// despachado después. Si hay movimientos de un día posterior, ese stock manda.
// Recibe la fila de stock ya leída (se lee junto con el conteo, en paralelo).
async function ajustarStockPorConteo(productoId, fecha, valorAnterior, valorNuevo, esPrimera, s) {
  if (s && s.fecha > fecha) return;
  const desdeCero = esPrimera || !s;
  const fila = {
    producto_id: productoId, fecha,
    valor: desdeCero ? redondear2(valorNuevo) : redondear2(Number(s.valor) + (valorNuevo - valorAnterior)),
    origen: desdeCero ? "inventario" : s.origen,
  };
  await upsertStock(productoId, fila.valor, fila.fecha, fila.origen);
  diaCache.stock.set(productoId, fila);
}

// Deja en memoria el conteo recién guardado y repinta, sin volver a descargar todo.
function invAplicarFila(row) {
  if (row.fecha === diaCache.fecha) diaCache.inv.set(row.id, row);
  construirEstado();
  renderInventarioHoy();
  renderDespachoHoy();
}

// Lee el conteo del producto en esa fecha y su stock al mismo tiempo (una sola espera).
async function leerConteoYStock(productoId, fecha) {
  const [{ data: filas, error }, stockRow] = await Promise.all([
    sb.from("inventarios").select("*").eq("producto_id", productoId).eq("fecha", fecha),
    fetchStockRow(productoId),
  ]);
  throwIfError(error);
  return { row: filas && filas.length ? filas[0] : null, stockRow };
}

async function guardarPesadaInventario(p, fecha, pesada, motivoEdicion, motivoEdicionNota) {
  const { row: existente, stockRow } = await leerConteoYStock(p.id, fecha);
  if (existente && fecha !== todayISO() && !motivoEdicion) return { requiereMotivoEdicion: true };

  const pesadas = [...(existente ? pesadasDeInventario(existente) : []), pesada];
  const datos = datosInventarioDesdePesadas(p, pesadas);
  const anterior = existente ? Number(existente.valor) : 0;
  const row = await invGuardarFila(existente ? existente.id : null, existente
    ? { ...datos, hora: pesada.hora }
    : { ...datos, producto_id: p.id, fecha, hora: pesada.hora });
  await Promise.all([
    // Ya no se compara con el día anterior: se limpian diferencias viejas de este conteo.
    existente ? sb.from("diferencias").delete().eq("inventario_id", row.id) : null,
    ajustarStockPorConteo(p.id, fecha, anterior, datos.valor, !existente, stockRow),
  ]);
  if (existente && fecha !== todayISO()) {
    await registrarCorreccion({
      tipo: "sumar", productoId: p.id, fecha, valorAnterior: anterior, valorNuevo: datos.valor,
      motivo: motivoEdicion, nota: motivoEdicionNota, inventarioId: row.id,
    });
  }
  invAplicarFila(row);
  return { n: pesadas.length, total: datos.valor };
}

async function quitarPesadaInventario(productoId, idx, motivoEdicion, motivoEdicionNota) {
  if (esSoloLectura()) return;
  const p = productosPorId[productoId];
  const fecha = fechaTrabajo();
  try {
    const { row, stockRow } = await leerConteoYStock(productoId, fecha);
    if (!row || !p) { toast("Ese conteo ya no existe", true); await refrescarTodo(); return; }
    const pesadas = pesadasDeInventario(row);
    if (pesadas.length <= 1) { await quitarInventario(row.id); return; }
    const ps = pesadas[idx];
    if (!ps) return;
    if (!motivoEdicion) {
      if (fecha !== todayISO()) {
        abrirModalMotivoCorreccion(
          "Explica por qué quitas esta pesada",
          `Este conteo es del <strong>${fechaExcel(fecha)}</strong> (un día anterior). Indica el motivo para quitar la pesada P${idx + 1}.`,
          (motivo, nota) => { cerrarModal(); quitarPesadaInventario(productoId, idx, motivo, nota); }
        );
        return;
      }
      if (!confirm(`¿Quitar la pesada P${idx + 1} (${fmt(ps.neto, p.unidad)}) de ${p.nombre}?`)) return;
    }
    const datos = datosInventarioDesdePesadas(p, pesadas.filter((_, i) => i !== idx));
    const nueva = await invGuardarFila(row.id, datos);
    await ajustarStockPorConteo(productoId, fecha, Number(row.valor), datos.valor, false, stockRow);
    if (fecha !== todayISO()) {
      await registrarCorreccion({
        tipo: "editar", productoId, fecha, valorAnterior: Number(row.valor), valorNuevo: datos.valor,
        motivo: motivoEdicion, nota: motivoEdicionNota, inventarioId: row.id,
      });
    }
    invAplicarFila(nueva);
    toast(`Pesada quitada · ${p.nombre}: ${fmt(datos.valor, p.unidad)}`);
  } catch (err) {
    toast(err.message || "No se pudo quitar la pesada", true);
  }
}

/* Panel "Producto y pesadas" */
function invTaraKg() {
  return Number(document.getElementById("invTipoCanasta").value) || 2.2;
}
function invEsUnd() {
  return !!invProd && invProd.unidad === "UND";
}
function invLeerPesada() {
  const und = invEsUnd();
  const bruto = numDecimal(document.getElementById("invBruto").value);
  const canastas = und ? 0 : (numDecimal(document.getElementById("invCanastas").value) || 0);
  const tara = und ? 0 : invTaraKg();
  const desc = und ? [] : invDescs
    .map(d => ({ cant: numDecimal(d.cant) ?? 1, kg: numDecimal(d.kg) || 0, concepto: String(d.concepto || "").trim() }))
    .filter(d => d.kg > 0 && d.cant > 0);
  const descKg = desc.reduce((s, d) => s + d.cant * d.kg, 0);
  const neto = bruto === null ? null : redondear2(bruto - canastas * tara - descKg);
  return { bruto, canastas, tara, desc, neto };
}
function invActualizarCalculo() {
  const ps = invLeerPesada();
  document.getElementById("invTara").textContent = ps.canastas ? "−" + invKg(ps.canastas * ps.tara) : "—";
  const netoEl = document.getElementById("invNeto");
  netoEl.textContent = ps.neto === null ? "—" : invKg(ps.neto);
  netoEl.classList.toggle("negativo", ps.neto !== null && ps.neto <= 0);
  document.querySelectorAll("#invDescRows .desc-row").forEach(fila => {
    const d = invDescs[+fila.dataset.di];
    const kg = numDecimal(d.kg), cant = numDecimal(d.cant) ?? 1;
    fila.querySelector(".d-sub").textContent = kg && cant ? "−" + invKg(kg * cant) + " kg" : "";
  });
  // Resumen que se ve en celular con la sección plegada.
  const descKg = ps.desc.reduce((s, d) => s + d.cant * d.kg, 0);
  document.getElementById("invCanastaResumen").textContent = invKg(invTaraKg()) + " kg";
  document.getElementById("invDescResumen").textContent = descKg ? "−" + invKg(descKg) + " kg" : "Ninguno";
}
// Línea de información del producto elegido y número de la pesada (P1, P2...).
function invRefrescarInfo() {
  const und = invEsUnd();
  document.getElementById("invThBruto").textContent = und ? "Cantidad (und)" : "Peso bruto kg";
  const canastas = document.getElementById("invCanastas");
  canastas.disabled = und;
  canastas.placeholder = und ? "—" : "0";
  if (und) canastas.value = "";
  document.getElementById("invDescBox").hidden = und;
  const info = document.getElementById("invProdInfo");
  if (!invProd) { info.hidden = true; document.getElementById("invPNum").textContent = "P1"; return; }
  const it = estado.find(e => e.id === invProd.id);
  const previas = it && it.inventariadoHoy ? it.inventarioHoyPesadas.length : 0;
  const enCamino = invPendientes.get(invProd.id) || 0;
  document.getElementById("invPNum").textContent = "P" + (previas + enCamino + 1);
  info.innerHTML = `Cód. <b>${escapeHtml(invProd.codigo)}</b> · ${escapeHtml(invProd.unidad)} · ` + (previas
    ? `Ya van <b>${fmt(it.inventarioHoyValor, invProd.unidad)}</b> en ${previas} pesada${previas > 1 ? "s" : ""}: esta se suma`
    : (enCamino ? "Se suma a la que se está guardando" : "Primera pesada del día"))
    + (previas && enCamino ? ` (+${enCamino} guardándose)` : "");
  info.hidden = false;
}
function invRenderDescs() {
  if (!invDescs.length) invDescs.push({ cant: "", kg: "", concepto: "" });
  document.getElementById("invDescRows").innerHTML = invDescs.map((d, i) => `
    <div class="desc-row" data-di="${i}">
      <input data-df="cant" inputmode="decimal" autocomplete="off" placeholder="Cant." title="Cantidad" value="${escapeHtml(d.cant)}">
      <span class="x">×</span>
      <input data-df="kg" inputmode="decimal" autocomplete="off" placeholder="kg c/u" title="Kilos por unidad" value="${escapeHtml(d.kg)}">
      <input data-df="concepto" autocomplete="off" placeholder="Concepto (carreta, caja cartón...)" value="${escapeHtml(d.concepto)}">
      <span class="d-sub"></span>
      <button type="button" class="icon-x" data-drm="${i}" title="Quitar este descuento" tabindex="-1">✕</button>
    </div>`).join("");
  invActualizarCalculo();
}
function invSeleccionarProducto(productoId) {
  const p = productosPorId[productoId];
  if (!p) return;
  invProd = p;
  document.getElementById("buscarInventario").value = p.nombre;
  invRefrescarInfo();
  invActualizarCalculo();
  const bruto = document.getElementById("invBruto");
  bruto.focus();
  bruto.select();
}
function invLimpiarPesada(tambienProducto) {
  document.getElementById("invBruto").value = "";
  document.getElementById("invCanastas").value = "";
  document.getElementById("invNota").value = "";
  invDescs = [{ cant: "", kg: "", concepto: "" }];
  if (tambienProducto) {
    invProd = null;
    document.getElementById("buscarInventario").value = "";
  }
  invRenderDescs();
  invRefrescarInfo();
}
// Las pesadas de hoy se guardan por detrás y en fila (una tras otra, para que
// dos pesadas del mismo producto no se pisen): el panel queda listo al instante
// para la siguiente, sin esperar a Supabase.
function invTotalPendientes() {
  let n = 0;
  invPendientes.forEach(v => { n += v; });
  return n;
}
function invMostrarPendientes() {
  const n = invTotalPendientes();
  const el = document.getElementById("invEstadoGuardado");
  el.hidden = !n;
  el.textContent = n ? `Guardando ${n} pesada${n > 1 ? "s" : ""}…` : "";
}
function invAvisarFallidas() {
  abrirModal("No se guardaron estas pesadas", `
    <div class="modal-body-grid">
      <div class="alerta-box">Revisa la conexión a internet y vuelve a registrarlas:<br>${invFallidas.map(f => `• ${escapeHtml(f)}`).join("<br>")}</div>
    </div>
  `, { textoConfirmar: "Entendido", ocultarCancelar: true, onConfirm: () => { invFallidas.length = 0; cerrarModal(); } });
}
function invAvisoSiFaltaMigracion() {
  if (!invSinColumnaPesadas || invAvisoMigracion) return;
  invAvisoMigracion = true;
  setTimeout(() => toast("Guardado. Para ver el detalle de cada pesada falta correr migration_v12.sql en Supabase.", true), 3400);
}
// Si se intenta cerrar la página con pesadas guardándose, el navegador pregunta antes.
window.addEventListener("beforeunload", (e) => {
  if (invTotalPendientes() > 0) { e.preventDefault(); e.returnValue = ""; }
});

async function invRegistrarPesada(motivoEdicion, motivoEdicionNota) {
  if (esSoloLectura()) { toast("Estás en modo solo lectura, no puedes guardar cambios.", true); return; }
  if (invGuardando) return;
  if (!invProd) { toast("Elige primero el producto", true); document.getElementById("buscarInventario").focus(); return; }
  const ps = invLeerPesada();
  const und = invEsUnd();
  if (!(ps.bruto > 0)) { toast(und ? "Escribe la cantidad" : "Escribe el peso bruto", true); document.getElementById("invBruto").focus(); return; }
  if (!(ps.neto > 0)) { toast("El neto quedó en cero o negativo: revisa canastas y descuentos", true); return; }
  const p = invProd;
  const fecha = fechaTrabajo();
  const pesada = { hora: horaActual(), bruto: redondear2(ps.bruto), canastas: ps.canastas, tara: ps.tara, desc: ps.desc, neto: ps.neto };
  const nota = document.getElementById("invNota").value.trim();
  if (nota) pesada.nota = nota;

  // Hoy: el panel queda limpio de una y la pesada se guarda por detrás.
  if (fecha === todayISO()) {
    invPendientes.set(p.id, (invPendientes.get(p.id) || 0) + 1);
    invMostrarPendientes();
    invLimpiarPesada(true);
    document.getElementById("buscarInventario").focus();
    invCola = invCola.then(async () => {
      try {
        const r = await guardarPesadaInventario(p, fecha, pesada);
        toast(`✓ Pesada ${r.n} · ${p.nombre}: ${fmt(pesada.neto, p.unidad)}${r.n > 1 ? ` · total del día ${fmt(r.total, p.unidad)}` : ""}`);
        invAvisoSiFaltaMigracion();
      } catch (err) {
        invFallidas.push(`${p.nombre}: ${fmt(pesada.neto, p.unidad)} (${err.message || "error"})`);
        invAvisarFallidas();
      } finally {
        const quedan = (invPendientes.get(p.id) || 1) - 1;
        if (quedan > 0) invPendientes.set(p.id, quedan); else invPendientes.delete(p.id);
        invMostrarPendientes();
        invRefrescarInfo();
      }
    });
    return;
  }

  // Día anterior: se espera a guardar, porque puede pedir el motivo del cambio.
  invGuardando = true;
  const btn = document.getElementById("btnRegistrarPesada");
  btn.disabled = true;
  try {
    const r = await guardarPesadaInventario(p, fecha, pesada, motivoEdicion, motivoEdicionNota);
    if (r.requiereMotivoEdicion) {
      abrirModalMotivoCorreccion(
        "Explica por qué cambias este conteo",
        `El conteo de <strong>${escapeHtml(p.nombre)}</strong> es del <strong>${fechaExcel(fecha)}</strong> (un día anterior). Indica el motivo para sumarle esta pesada.`,
        (motivo, notaMotivo) => { cerrarModal(); invRegistrarPesada(motivo, notaMotivo); }
      );
      return;
    }
    toast(`✓ Pesada ${r.n} · ${p.nombre}: ${fmt(pesada.neto, p.unidad)}${r.n > 1 ? ` · total del día ${fmt(r.total, p.unidad)}` : ""}`);
    invAvisoSiFaltaMigracion();
    invLimpiarPesada(true);
    document.getElementById("buscarInventario").focus();
  } catch (err) {
    toast(err.message || "No se pudo registrar la pesada", true);
  } finally {
    invGuardando = false;
    btn.disabled = false;
  }
}

document.getElementById("invTipoCanasta").innerHTML = INV_CANASTAS
  .map(c => `<option value="${c.kg}">${c.nombre} (${invKg(c.kg)} kg)</option>`).join("");
try {
  const guardada = localStorage.getItem("inv_tipo_canasta");
  if (guardada && INV_CANASTAS.some(c => String(c.kg) === guardada)) document.getElementById("invTipoCanasta").value = guardada;
} catch (err) { /* sin almacenamiento local: queda la de 2,2 kg */ }
document.getElementById("invTipoCanasta").addEventListener("change", (e) => {
  try { localStorage.setItem("inv_tipo_canasta", e.target.value); } catch (err) { /* sin almacenamiento local */ }
  invActualizarCalculo();
});
document.getElementById("invDescQuick").innerHTML = INV_DESC_RAPIDOS
  .map((d, i) => `<button type="button" data-q="${i}" title="Agregar ${escapeHtml(d.concepto)}">+ ${escapeHtml(d.concepto)} ${invKg(d.kg)} kg</button>`).join("")
  + `<button type="button" class="d-add" data-dadd="1" title="Agregar otra fila de descuento">+ Otro descuento</button>`;
invRenderDescs();

// En celular "Canasta por pesada" y "Descuentos" quedan plegadas; la flechita
// las abre y se recuerda cómo las dejó cada quien.
document.querySelectorAll(".inv-plegable").forEach(seccion => {
  const cab = seccion.querySelector(".inv-plegable-cab");
  let abierta = false;
  try { abierta = localStorage.getItem("inv_abierta_" + seccion.id) === "1"; } catch (err) { /* sin almacenamiento local */ }
  seccion.classList.toggle("abierto", abierta);
  cab.setAttribute("aria-expanded", abierta ? "true" : "false");
  cab.addEventListener("click", () => {
    const ahora = seccion.classList.toggle("abierto");
    cab.setAttribute("aria-expanded", ahora ? "true" : "false");
    try { localStorage.setItem("inv_abierta_" + seccion.id, ahora ? "1" : ""); } catch (err) { /* sin almacenamiento local */ }
  });
});

const invBuscarProducto = document.getElementById("buscarInventario");
invBuscarProducto.addEventListener("input", () => {
  if (invProd && invBuscarProducto.value !== invProd.nombre) {
    invProd = null;
    invRefrescarInfo();
    invActualizarCalculo();
  }
});
invBuscarProducto.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.ctrlKey && invProd && document.getElementById("dropdownInventario").hidden) {
    e.preventDefault();
    document.getElementById("invBruto").focus();
  }
});
document.getElementById("invBruto").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.ctrlKey) return;
  e.preventDefault();
  if (!e.target.value.trim()) { invBuscarProducto.focus(); invBuscarProducto.select(); return; }
  if (invEsUnd()) { invRegistrarPesada(); return; }
  const canastas = document.getElementById("invCanastas");
  canastas.focus();
  canastas.select();
});
document.getElementById("invCanastas").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.ctrlKey) { e.preventDefault(); invRegistrarPesada(); }
});
document.getElementById("invNota").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.ctrlKey) { e.preventDefault(); invRegistrarPesada(); }
});
["invBruto", "invCanastas"].forEach(id => document.getElementById(id).addEventListener("input", invActualizarCalculo));
// Ctrl+Enter registra desde cualquier casilla del panel.
document.querySelector(".inv-registro").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.ctrlKey) { e.preventDefault(); invRegistrarPesada(); }
});
document.getElementById("btnRegistrarPesada").addEventListener("click", () => invRegistrarPesada());
document.getElementById("invLimpiarPesada").addEventListener("click", () => {
  invLimpiarPesada(false);
  document.getElementById("invBruto").focus();
});
const invDescRows = document.getElementById("invDescRows");
invDescRows.addEventListener("input", (e) => {
  const campo = e.target.dataset.df;
  if (!campo) return;
  invDescs[+e.target.closest(".desc-row").dataset.di][campo] = e.target.value;
  invActualizarCalculo();
});
invDescRows.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.ctrlKey && e.target.dataset.df) { e.preventDefault(); invRegistrarPesada(); }
});
invDescRows.addEventListener("click", (e) => {
  const b = e.target.closest("[data-drm]");
  if (!b) return;
  invDescs.splice(+b.dataset.drm, 1);
  invRenderDescs();
});
// Cada clic en un botón rápido AGREGA un descuento (llena la fila vacía o abre otra).
document.getElementById("invDescQuick").addEventListener("click", (e) => {
  const b = e.target.closest("[data-q], [data-dadd]");
  if (!b) return;
  let i = invDescs.findIndex(d => !numDecimal(d.kg) && !String(d.concepto).trim());
  if (b.dataset.dadd) {
    if (i < 0) { invDescs.push({ cant: "", kg: "", concepto: "" }); i = invDescs.length - 1; }
  } else {
    const q = INV_DESC_RAPIDOS[+b.dataset.q];
    const d = { cant: "1", kg: invKg(q.kg), concepto: q.concepto };
    if (i < 0) { invDescs.push(d); i = invDescs.length - 1; } else invDescs[i] = d;
  }
  invRenderDescs();
  const campo = document.querySelector(`#invDescRows [data-di="${i}"] [data-df="cant"]`);
  if (campo) { campo.focus(); campo.select(); }
});

/* "Inventario de hoy": buscador y desplegable con las pesadas (canastas y kilos brutos) */
function renderInventarioHoy() {
  const tbody = document.getElementById("tablaInventarioHoy");
  const q = normBusqueda(document.getElementById("buscarInvHoy").value);
  const todas = estado.filter(it => it.inventariadoHoy);
  const filas = q ? todas.filter(it => coincideBusqueda(q, it.nombre, it.codigo, it.inventarioHoyNotas)) : todas;
  document.getElementById("invHoyResumen").textContent = !todas.length ? ""
    : q ? `${filas.length} de ${todas.length} producto(s)` : `${todas.length} producto(s)`;
  tbody.innerHTML = filas.map(filaInventarioHoy).join("")
    || `<tr class="empty-row"><td colspan="5">${todas.length ? "Ningún producto del inventario de hoy coincide con la búsqueda." : "Todavía no has agregado productos al inventario de hoy."}</td></tr>`;
  invRefrescarInfo();
}
function filaInventarioHoy(it) {
  const abierto = invAbiertos.has(it.id);
  return `
    <tr class="inv-fila${abierto ? " abierta" : ""}" data-inv-toggle="${it.id}" title="${abierto ? "Ocultar" : "Ver"} canastas y kilos brutos">
      <td class="inv-tg"><span class="inv-flecha">▸</span></td>
      <td><strong>${escapeHtml(it.nombre)}</strong> <span class="ped-cod">${escapeHtml(it.codigo)}</span>${it.inventarioHoyNotas ? `<div class="inv-nota-fila">${escapeHtml(it.inventarioHoyNotas)}</div>` : ""}</td>
      <td class="num"><strong>${fmt(it.inventarioHoyValor, it.unidad)}</strong></td>
      <td class="num">${it.inventarioHoyPesadas.length}</td>
      <td class="inv-acc"><button type="button" class="btn-icon danger" data-quitar-inv="${it.inventarioId}" title="Quitar todo el conteo de este producto"><span class="inv-solo-pc">Quitar</span><span class="inv-solo-movil">✕</span></button></td>
    </tr>${abierto ? detalleInventarioHoy(it) : ""}`;
}
function detalleInventarioHoy(it) {
  const und = it.unidad === "UND";
  const pesadas = it.inventarioHoyPesadas;
  const t = totalesPesadas(pesadas);
  const filas = pesadas.map((ps, i) => {
    const descKg = descKgDe(ps);
    return `<tr>
      <td><strong>P${i + 1}</strong></td>
      <td>${escapeHtml(ps.hora || "")}</td>
      <td class="num">${und ? fmt(ps.bruto, "UND") : invKg(ps.bruto) + " kg"}</td>
      <td class="num">${!und && Number(ps.canastas) ? `${invKg(ps.canastas)} × ${invKg(ps.tara)} = ${invKg(ps.canastas * ps.tara)} kg` : "—"}</td>
      <td class="num">${descKg ? `${invKg(descKg)} kg <small>${escapeHtml(descTexto(ps))}</small>` : "—"}</td>
      <td class="num"><strong>${fmt(ps.neto, it.unidad)}</strong></td>
      <td>${escapeHtml(ps.nota || "")}</td>
      <td><button type="button" class="btn-icon danger" data-quitar-pesada="${it.id}|${i}" title="Quitar esta pesada">✕</button></td>
    </tr>`;
  }).join("");
  const resumen = und
    ? `Neto: <b>${fmt(t.neto, it.unidad)}</b>`
    : `Canastas: <b>${invKg(t.canastas)}</b> · Kilos brutos: <b>${invKg(t.bruto)} kg</b>${t.descKg ? ` · Descuentos: <b>${invKg(t.descKg)} kg</b>` : ""} · Neto: <b>${fmt(t.neto, it.unidad)}</b>`;
  return `
    <tr class="inv-detalle"><td></td><td colspan="4">
      <div class="inv-det-tot">${resumen}</div>
      <div class="table-wrap"><table class="inv-det-tabla">
        <thead><tr><th>#</th><th>Hora</th><th class="num">${und ? "Cantidad" : "Bruto"}</th><th class="num">Canastas</th><th class="num">Descuentos</th><th class="num">Neto</th><th>Nota</th><th></th></tr></thead>
        <tbody>${filas}</tbody>
      </table></div>
    </td></tr>`;
}
document.getElementById("tablaInventarioHoy").addEventListener("click", (e) => {
  const quitar = e.target.closest("[data-quitar-inv]");
  if (quitar) { quitarInventario(quitar.dataset.quitarInv); return; }
  const quitarPesada = e.target.closest("[data-quitar-pesada]");
  if (quitarPesada) {
    const [productoId, idx] = quitarPesada.dataset.quitarPesada.split("|");
    quitarPesadaInventario(productoId, Number(idx));
    return;
  }
  const fila = e.target.closest("[data-inv-toggle]");
  if (!fila) return;
  const id = fila.dataset.invToggle;
  if (invAbiertos.has(id)) invAbiertos.delete(id); else invAbiertos.add(id);
  renderInventarioHoy();
});
const invHoyBuscar = document.getElementById("buscarInvHoy");
const invHoyBuscarX = document.getElementById("buscarInvHoyX");
function limpiarBuscarInvHoy() {
  invHoyBuscar.value = "";
  invHoyBuscarX.hidden = true;
  renderInventarioHoy();
  invHoyBuscar.focus({ preventScroll: true });
}
invHoyBuscar.addEventListener("input", () => {
  invHoyBuscarX.hidden = !invHoyBuscar.value;
  renderInventarioHoy();
});
invHoyBuscar.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && invHoyBuscar.value) limpiarBuscarInvHoy();
});
invHoyBuscarX.addEventListener("click", limpiarBuscarInvHoy);

/* ==========================================================================
   SUGERIDO DEL DIA (importado desde Google Sheets, pegando el rango copiado)
   ========================================================================== */

// Interpreta el texto pegado desde la hoja "PEDIDO LEGUMBRE OR": cada fila es
// codigo, producto, unidad, Bello, Colores, y de ahi en adelante (hasta la
// columna M) el resto de los puntos, que se suman como Puntos Expres.
async function importarSugeridos(texto, fecha) {
  if (esSoloLectura()) throw new Error("Estás en modo solo lectura, no puedes importar el sugerido.");
  const parseNum = (v) => {
    const n = Number(String(v ?? "").replace(/,/g, "").trim());
    return isNaN(n) ? 0 : n;
  };
  const filas = texto.split(/\r?\n/).map(l => l.split("\t"));
  // Se acumula por producto_id (en vez de empujar directo a un arreglo) porque si el
  // mismo codigo aparece repetido en lo pegado, Supabase rechaza un upsert que toque
  // la misma fila (producto_id, fecha) dos veces en un solo envio.
  const porProducto = new Map();
  let noEncontrados = 0;

  for (const cols of filas) {
    const codigo = String(cols[0] ?? "").trim();
    if (!codigo) continue;
    const producto = productos.find(p => p.codigo.trim() === codigo);
    if (!producto) { noEncontrados++; continue; }

    const bello = parseNum(cols[3]);
    const colores = parseNum(cols[4]);
    let expres = 0;
    for (let i = 5; i <= 12; i++) expres += parseNum(cols[i]);

    if (bello === 0 && colores === 0 && expres === 0) continue;

    const previo = porProducto.get(producto.id) || { bello: 0, colores: 0, expres: 0 };
    porProducto.set(producto.id, {
      bello: previo.bello + bello, colores: previo.colores + colores, expres: previo.expres + expres,
    });
  }

  const registros = Array.from(porProducto.entries()).map(([producto_id, v]) => ({
    producto_id, fecha, bello: v.bello, colores: v.colores, puntos_expres: v.expres,
    actualizado_en: new Date().toISOString(),
  }));

  if (registros.length > 0) {
    const { error } = await sb.from("sugeridos").upsert(registros, { onConflict: "producto_id,fecha" });
    throwIfError(error);
  }
  return { encontrados: registros.length, noEncontrados };
}

document.getElementById("btnImportarSugerido").addEventListener("click", async () => {
  const textarea = document.getElementById("sugeridoTexto");
  const texto = textarea.value;
  if (!texto.trim()) { toast("Pega primero los datos copiados de la hoja", true); return; }
  try {
    const { encontrados, noEncontrados } = await importarSugeridos(texto, fechaTrabajo());
    let pedidoFilasGuardadas = 0;
    let pedidoAviso = "";
    try {
      pedidoFilasGuardadas = await importarPedidoDia(texto, fechaTrabajo());
    } catch (errPedido) {
      pedidoAviso = " · No se pudo guardar el pedido (¿ya corriste la migración v10?)";
    }
    if (encontrados === 0 && pedidoFilasGuardadas === 0) { toast("No se reconoció ningún código en lo pegado", true); return; }
    textarea.value = "";
    toast(`Sugerido importado: ${encontrados} producto(s)` + (noEncontrados ? ` · ${noEncontrados} código(s) no encontrado(s)` : "") + (pedidoFilasGuardadas ? ` · Pedido: ${pedidoFilasGuardadas} fila(s)` : "") + pedidoAviso);
    await refrescarTodo();
  } catch (err) {
    toast(err.message || "No se pudo importar el sugerido", true);
  }
});

/* ---------- Hojas de impresion del sugerido (mallas y varios grupos de
   productos que un companero necesita ver impresos en papel) ---------- */

function normalizarNombreSugerido(s) {
  return String(s || "").trim().toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}

// Lee el texto pegado en el textarea de sugerido tal cual (sin exigir que el
// codigo exista en el catalogo), porque algunas filas de la hoja solo traen
// nombre y no codigo, y para imprimir igual se necesitan.
function parsearFilasSugeridoParaImprimir(texto) {
  const parseNum = (v) => {
    const n = Number(String(v ?? "").replace(/,/g, "").trim());
    return isNaN(n) ? 0 : n;
  };
  const filas = texto.split(/\r?\n/).map(l => l.split("\t"));
  const resultado = [];
  for (const cols of filas) {
    const codigo = String(cols[0] ?? "").trim();
    const nombre = String(cols[1] ?? "").trim();
    if (!codigo && !nombre) continue;
    const bello = parseNum(cols[3]);
    const colores = parseNum(cols[4]);
    let expres = 0;
    for (let i = 5; i <= 12; i++) expres += parseNum(cols[i]);
    if (bello === 0 && colores === 0 && expres === 0) continue;
    resultado.push({ codigo, nombre, bello, colores, expres });
  }
  return resultado;
}

const HOJAS_SUGERIDO_IMPRIMIR = [
  {
    titulo: "Mallas y ofertas",
    codigos: ["308", "302", "13241", "13095", "83", "13215", "13106", "287", "291", "13248", "13295", "311", "312"],
    nombres: [
      "Oferta Guayaba paquete *2000", "Oferta Tómate aliño malla", "Oferta Cebolla huevo malla",
      "Oferta Pepino malla", "Oferta Tómate árbol malla", "Oferta Aguacate malla", "Oferta Mango malla",
      "Oferta Papayuela paquete", "Oferta Maracuya malla", "Oferta Limon mandarino malla",
      "Oferta Limón taity malla", "Oferta Papa criolla malla", "Oferta Durazno bandeja malla",
      "Oferta Ciruela bandeja malla",
    ].map(normalizarNombreSugerido),
  },
  {
    titulo: "Legumbre",
    codigos: ["424", "405", "306", "309", "367", "53", "159", "177"],
    nombres: [],
  },
  {
    titulo: "Ramas",
    codigos: ["368", "369", "197", "76", "39", "40", "70", "121", "93", "149", "109"],
    nombres: [],
  },
];

function filtrarFilasParaHoja(filas, hoja) {
  const codigosSet = new Set(hoja.codigos);
  return filas.filter(f => {
    if (f.codigo && codigosSet.has(f.codigo)) return true;
    if (!f.codigo && hoja.nombres.includes(normalizarNombreSugerido(f.nombre))) return true;
    return false;
  });
}

function renderHojaImprimirSugerido(hoja, filas, fecha, saltoPagina) {
  const total = (campo) => filas.reduce((a, f) => a + Number(f[campo]), 0);
  const totalLinea = (f) => Number(f.bello) + Number(f.colores) + Number(f.expres);
  const totalGeneral = filas.reduce((a, f) => a + totalLinea(f), 0);
  const filasHtml = filas.map(f => `
    <tr>
      <td>${escapeHtml(f.nombre || f.codigo)}</td>
      <td class="num">${f.bello || "-"}</td>
      <td class="num">${f.colores || "-"}</td>
      <td class="num">${f.expres || "-"}</td>
      <td class="num">${totalLinea(f)}</td>
    </tr>
  `).join("") || `<tr><td colspan="5">Sin pedido para este grupo en lo pegado.</td></tr>`;
  return `
    <div class="hoja-imprimir${saltoPagina ? " hoja-salto-pagina" : ""}">
      <h2>${escapeHtml(hoja.titulo)}</h2>
      <div class="hoja-sub">Mercados y Carnes OR · Sugerido del ${fecha}</div>
      <table>
        <thead><tr><th>Producto</th><th>Bello</th><th>Colores</th><th>Puntos Expres</th><th>Total</th></tr></thead>
        <tbody>${filasHtml}</tbody>
        <tfoot><tr><td>Total</td><td class="num">${total("bello")}</td><td class="num">${total("colores")}</td><td class="num">${total("expres")}</td><td class="num">${totalGeneral}</td></tr></tfoot>
      </table>
    </div>
  `;
}

document.getElementById("btnImprimirSugerido").addEventListener("click", () => {
  const texto = document.getElementById("sugeridoTexto").value;
  if (!texto.trim()) { toast("Pega primero los datos copiados de la hoja (antes de importar, porque Importar borra el cuadro)", true); return; }
  const filas = parsearFilasSugeridoParaImprimir(texto);
  const fecha = fechaExcel(fechaTrabajo());
  const html = HOJAS_SUGERIDO_IMPRIMIR
    .map((hoja, i) => renderHojaImprimirSugerido(hoja, filtrarFilasParaHoja(filas, hoja), fecha, i === 0))
    .join("");
  document.getElementById("areaImprimirSugerido").innerHTML = html;
  window.print();
});

/* ==========================================================================
   DESPACHO
   ========================================================================== */

function celdaConPedido(valor, pedido, unidad) {
  const pedidoHtml = pedido !== null
    ? `<div style="font-size:10.5px;color:var(--muted);line-height:1.3">Pedido: ${fmt(pedido, unidad)}</div>`
    : "";
  return `<td>${pedidoHtml}${fmt(valor, unidad)}</td>`;
}

function filaDespachoHoy(d) {
  const p = productosPorId[d.productoId];
  const unidad = p ? p.unidad : "";
  const it = estado.find(e => e.id === d.productoId);
  const tieneSugerido = it && it.tieneSugerido;
  return `
    <tr>
      <td>${d.hora || ""}</td>
      <td>${p ? escapeHtml(p.codigo) : "-"}</td>
      <td>${p ? escapeHtml(p.nombre) : "(eliminado)"}</td>
      ${celdaConPedido(d.bello, tieneSugerido ? it.sugeridoBello : null, unidad)}
      ${celdaConPedido(d.colores, tieneSugerido ? it.sugeridoColores : null, unidad)}
      ${celdaConPedido(d.puntosExpres, tieneSugerido ? it.sugeridoExpres : null, unidad)}
      <td>${fmt(d.queda, unidad)}</td>
      <td><button class="btn-icon danger" data-quitar-desp="${d.id}">✕</button></td>
    </tr>
  `;
}

// Usa los despachos del día que ya están en memoria (los carga cargarEstado y
// los mantiene al día el tiempo real).
async function renderDespachoHoy() {
  const items = Array.from(diaCache.desp.values()).map(mapDespacho)
    .sort((a, b) => (a.hora || "").localeCompare(b.hora || "") || (a.creadoEn || "").localeCompare(b.creadoEn || ""));
  const tbody = document.getElementById("tablaDespachoHoy");
  tbody.innerHTML = items.map(filaDespachoHoy).join("") || `<tr class="empty-row"><td colspan="8">Sin despachos todavía.</td></tr>`;
  tbody.querySelectorAll("[data-quitar-desp]").forEach(b => b.addEventListener("click", async () => {
    if (!confirm("¿Eliminar este despacho? Solo se puede si es el último movimiento de ese producto.")) return;
    try {
      await eliminarDespachoCloud(b.dataset.quitarDesp);
      toast("Despacho eliminado");
      await refrescarTodo();
    } catch (err) {
      toast(err.message || "No se pudo eliminar", true);
    }
  }));
}

function seleccionarProductoDespacho(productoId) {
  const p = productosPorId[productoId];
  const it = estado.find(e => e.id === productoId);
  if (!p) return;
  const container = document.getElementById("formDespachoInline");
  container.hidden = false;

  const sinInventario = it.stockActual === null;
  const disponibleBase = sinInventario ? 0 : Number(it.stockActual);

  const step = p.unidad === "UND" ? "1" : "0.01";
  const sugerido = it.tieneSugerido
    ? `<span class="sep">·</span><span>Piden: <strong>Bello ${fmt(it.sugeridoBello, p.unidad)} · Colores ${fmt(it.sugeridoColores, p.unidad)} · Expres ${fmt(it.sugeridoExpres, p.unidad)}</strong></span>`
    : "";
  const avisoSinInventario = sinInventario
    ? `<div class="alerta-box">Este producto no tiene inventario registrado todavía. Puedes despacharlo igual, pero va a quedar la diferencia en negativo hasta que lo cuentes en Inventario.</div>`
    : "";
  container.innerHTML = `
    <div class="producto-elegido">${escapeHtml(p.codigo)} · ${escapeHtml(p.nombre)}</div>
    <div class="datos-referencia">
      <span>Disponible: <strong>${sinInventario ? "Sin registrar (0)" : fmt(it.stockActual, p.unidad)}</strong></span>
      ${sugerido}
    </div>
    ${avisoSinInventario}
    <div class="form-grid">
      <label>Bello
        <input type="number" id="despBello" min="0" step="${step}" value="0">
      </label>
      <label>Colores
        <input type="number" id="despColores" min="0" step="${step}" value="0">
      </label>
      <label>Puntos Expres
        <input type="number" id="despExpres" min="0" step="${step}" value="0">
      </label>
    </div>
    <div class="calc-line" id="calcDespacho">Despachando: <strong>0</strong> · Queda: <strong>${fmt(disponibleBase, p.unidad)}</strong></div>
    <label class="campo-simple">Notas (opcional)
      <input type="text" id="despNotas" placeholder="Opcional">
    </label>
    <div class="form-actions">
      <button type="button" class="btn-primary" id="btnGuardarDespachoInline">Registrar despacho</button>
      <button type="button" class="btn-ghost" id="btnCancelarDespachoInline">Cancelar</button>
    </div>
  `;

  const recalcular = () => {
    const bello = Number(document.getElementById("despBello").value) || 0;
    const colores = Number(document.getElementById("despColores").value) || 0;
    const expres = Number(document.getElementById("despExpres").value) || 0;
    const total = bello + colores + expres;
    const queda = disponibleBase - total;
    const el = document.getElementById("calcDespacho");
    el.innerHTML = `Despachando: <strong>${fmt(total, p.unidad)}</strong> · Queda: <strong>${fmt(queda, p.unidad)}</strong>`;
    el.classList.toggle("negativo", queda < 0);
  };
  ["despBello", "despColores", "despExpres"].forEach(id => document.getElementById(id).addEventListener("input", recalcular));
  recalcular();

  document.getElementById("btnGuardarDespachoInline").addEventListener("click", () => confirmarDespachoInline(p));
  document.getElementById("btnCancelarDespachoInline").addEventListener("click", cerrarFormDespachoInline);
  document.getElementById("despBello").focus();
}

function cerrarFormDespachoInline() {
  const container = document.getElementById("formDespachoInline");
  container.hidden = true;
  container.innerHTML = "";
}

async function guardarDespacho(p, cuerpo) {
  if (esSoloLectura()) throw new Error("Estás en modo solo lectura, no puedes registrar despachos.");
  const stockRow = await fetchStockRow(p.id);
  const disponible = stockRow ? Number(stockRow.valor) : 0;
  const bello = Number(cuerpo.bello) || 0;
  const colores = Number(cuerpo.colores) || 0;
  const expres = Number(cuerpo.puntosExpres) || 0;
  const total = bello + colores + expres;
  if (total <= 0) throw new Error("Debes despachar una cantidad mayor a 0");

  if (total > disponible && !cuerpo.forzar) {
    return { excedeDisponible: true, disponible, total, unidad: p.unidad };
  }

  const queda = disponible - total;
  const { data: despRow, error } = await sb.from("despachos").insert({
    producto_id: p.id, fecha: cuerpo.fecha, hora: horaActual(), disponible_antes: disponible,
    bello, colores, puntos_expres: expres,
    total_despachado: total, queda, notas: cuerpo.notas || null, excede_inventario: total > disponible,
  }).select().single();
  throwIfError(error);

  await upsertStock(p.id, queda, cuerpo.fecha, "despacho");
  return { despacho: mapDespacho(despRow) };
}

async function eliminarDespachoCloud(id) {
  if (esSoloLectura()) throw new Error("Estás en modo solo lectura, no puedes eliminar despachos.");
  const { data: desp, error } = await sb.from("despachos").select("*").eq("id", id).single();
  throwIfError(error);
  const ultimo = await ultimoMovimientoDeProducto(desp.producto_id);
  if (!ultimo || ultimo.id !== id) throw new Error("Solo se puede eliminar el ultimo movimiento registrado de este producto");

  await sb.from("despachos").delete().eq("id", id);
  await upsertStock(desp.producto_id, Number(desp.disponible_antes), desp.fecha, "inventario");
  return { ok: true };
}

async function confirmarDespachoInline(p, forzar) {
  const cuerpo = {
    productoId: p.id,
    fecha: fechaTrabajo(),
    bello: Number(document.getElementById("despBello").value) || 0,
    colores: Number(document.getElementById("despColores").value) || 0,
    puntosExpres: Number(document.getElementById("despExpres").value) || 0,
    notas: document.getElementById("despNotas").value.trim(),
  };
  if (forzar) cuerpo.forzar = true;

  try {
    const resultado = await guardarDespacho(p, cuerpo);
    if (resultado.excedeDisponible) {
      abrirModal("Estás despachando de más", `
        <div class="alerta-box">
          Disponible: <strong>${fmt(resultado.disponible, resultado.unidad)}</strong> ·
          Vas a despachar: <strong>${fmt(resultado.total, resultado.unidad)}</strong><br>
          ¿Continuar de todas formas? Quedará registrado con saldo negativo.
        </div>
      `, {
        textoConfirmar: "Sí, despachar igual",
        onConfirm: () => confirmarDespachoForzado(p, cuerpo),
      });
      return;
    }
    cerrarFormDespachoInline();
    toast("Despacho registrado");
    await refrescarTodo();
    document.getElementById("buscarDespacho").focus();
  } catch (err) {
    toast(err.message || "No se pudo registrar el despacho", true);
  }
}

async function confirmarDespachoForzado(p, cuerpo) {
  try {
    await guardarDespacho(p, Object.assign({}, cuerpo, { forzar: true }));
    cerrarModal();
    cerrarFormDespachoInline();
    toast("Despacho registrado (excede lo inventariado)");
    await refrescarTodo();
  } catch (err) {
    toast(err.message || "No se pudo registrar el despacho", true);
  }
}

wireAutocomplete("buscarInventario", "dropdownInventario", invSeleccionarProducto);
wireAutocomplete("buscarDespacho", "dropdownDespacho", seleccionarProductoDespacho);

/* ==========================================================================
   PLATANO (libro contable acumulado: Entradas, Maduracion, Salidas -- no se
   reinicia cada dia, a diferencia del inventario normal)
   ========================================================================== */

let platanoEntradas = [];
let platanoMaduraciones = [];
let platanoSalidas = [];
let platanoAjustes = [];

const PLATANO_PROVEEDORES_SUGERIDOS = ["Gerardo Carvajal", "Alejandro Granados", "Finca Valle", "Alejandro Arias", "Zuleta", "Flor del Plátano"];

// Supabase entrega como máximo 1000 filas por consulta. Para las tablas que se
// cargan completas (el plátano es un acumulado), se piden de a 1000 hasta traer
// todas: si no, las filas más viejas quedaban por fuera y los saldos de los
// lotes se descuadraban cada vez que se registraba una salida nueva.
async function traerTodas(crearConsulta) {
  const filas = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await crearConsulta().range(desde, desde + 999);
    throwIfError(error);
    filas.push(...(data || []));
    if (!data || data.length < 1000) return filas;
  }
}

// Los saldos (verde, lotes, deshidrate, préstamos, kg por canasta) los calcula
// Supabase con platano_resumen() (migration_v13.sql) y llegan ya sumados; de
// los movimientos solo se bajan las fechas que se están mirando. Si esa función
// todavía no existe, se baja todo el historial y se suma aquí como antes.
let platanoResumen = null;
let platanoRango = null; // { desde, hasta } de los movimientos cargados; null = todo el historial

function platanoRangoNecesario() {
  const hoy = todayISO();
  const comparar = document.getElementById("filtroFechaPlatano").value || hoy;
  const desde = document.getElementById("platMovDesde").value || hoy;
  const hasta = document.getElementById("platMovHasta").value || hoy;
  return { desde: comparar < desde ? comparar : desde, hasta: comparar > hasta ? comparar : hasta };
}

async function cargarPlatano() {
  const rango = platanoRangoNecesario();
  const consulta = (tabla, conRango) => () => {
    let q = sb.from(tabla).select("*");
    if (conRango) q = q.gte("fecha", rango.desde).lte("fecha", rango.hasta);
    return q.order("fecha", { ascending: false }).order("creado_en", { ascending: false }).order("id");
  };
  const tablas = ["platano_entradas", "platano_maduracion", "platano_salidas", "platano_ajustes_canastas"];
  const [resumen, ...movs] = await Promise.all([
    sb.rpc("platano_resumen"),
    ...tablas.map(t => traerTodas(consulta(t, true))),
  ]);
  let datos = movs;
  if (resumen.error) {
    // Falta correr migration_v13.sql: se baja todo para poder sumar aquí.
    datos = await Promise.all(tablas.map(t => traerTodas(consulta(t, false))));
    platanoResumen = null;
    platanoRango = null;
  } else {
    platanoResumen = resumen.data;
    platanoRango = rango;
  }
  [platanoEntradas, platanoMaduraciones, platanoSalidas, platanoAjustes] = datos;
}

// Al cambiar las fechas de la pestaña, si se sale de lo ya cargado se pide de nuevo.
async function platanoFechasCambiaron() {
  const r = platanoRangoNecesario();
  if (platanoRango && (r.desde < platanoRango.desde || r.hasta > platanoRango.hasta)) {
    try { await cargarPlatano(); } catch (err) { toast(err.message || "No se pudo cargar el plátano", true); }
  }
  renderPlatanoHistorial();
}

// El sugerido de Platano Verde/Maduro se pega junto con el de todos los demas
// productos en "Sugerido del dia" (pestaña Despacho) -- aqui solo se lee lo
// que ya quedo importado para los productos "PLATANO VERDE" y "PLATANO MADURO".
function platanoSugerido(producto) {
  const nombreBuscado = producto === "MADURO" ? "PLATANO MADURO" : "PLATANO VERDE";
  const it = estado.find(e => e.nombre && e.nombre.trim().toUpperCase() === nombreBuscado);
  if (!it || !it.tieneSugerido) return { bello: 0, colores: 0, puntos_expres: 0 };
  return { bello: it.sugeridoBello, colores: it.sugeridoColores, puntos_expres: it.sugeridoExpres };
}

// Bello y Colores son destinos exactos; todo lo demas (campoamor, casafruber,
// ewin, listas, etc.) cuenta como Puntos Expres. Desperdicio no es un destino
// real, no entra en el comparativo de pedido vs despachado.
function clasePlatanoDestino(destino) {
  const d = (destino || "").trim().toLowerCase();
  if (d === "bello") return "bello";
  if (d === "colores") return "colores";
  if (d === "desperdicio") return null;
  return "expres";
}

function platanoDespachadoPorDestino(fecha) {
  const resultado = {
    VERDE: { bello: 0, colores: 0, expres: 0 },
    MADURO: { bello: 0, colores: 0, expres: 0 },
  };
  platanoSalidas.filter(s => s.fecha === fecha).forEach(s => {
    const clase = clasePlatanoDestino(s.destino);
    if (!clase || !resultado[s.producto]) return;
    resultado[s.producto][clase] += Number(s.peso_neto);
  });
  return resultado;
}

function renderPlatanoComparativo() {
  const fecha = document.getElementById("filtroFechaPlatano").value || todayISO();
  const despachado = platanoDespachadoPorDestino(fecha);
  const filas = [
    { etiqueta: "Verde", clave: "VERDE" },
    { etiqueta: "Maduro", clave: "MADURO" },
  ];
  document.getElementById("tablaPlatanoComparativo").innerHTML = filas.map(f => {
    const pide = platanoSugerido(f.clave);
    const va = despachado[f.clave];
    const celda = (pedido, hecho) => `<td>Piden ${fmtKgPlatano(pedido)} <br> Van ${fmtKgPlatano(hecho)}</td>`;
    return `
      <tr>
        <td>${f.etiqueta}</td>
        ${celda(pide.bello, va.bello)}
        ${celda(pide.colores, va.colores)}
        ${celda(pide.puntos_expres, va.expres)}
      </tr>
    `;
  }).join("");
}

function pesoNetoPlatano(bruto, canastas) {
  return Math.max(0, (Number(bruto) || 0) - (Number(canastas) || 0) * 2.2);
}
// El redondeo evita que sumas/restas acumuladas dejen un "-0" o un ".0000001"
// cosmetico cuando en la practica el saldo esta exactamente en cero.
function fmtKgPlatano(n) {
  let v = Number(n || 0);
  if (Math.abs(v) < 0.05) v = 0;
  return v.toLocaleString("es-CO", { maximumFractionDigits: 1 }) + " kg";
}
function fmtCanastasPlatano(n) {
  let v = Number(n || 0);
  if (Math.abs(v) < 0.5) v = 0;
  return v.toLocaleString("es-CO", { maximumFractionDigits: 0 }) + " canastas";
}

function platanoVerdeDisponible() {
  if (platanoResumen) return { kg: Number(platanoResumen.verde.kg), canastas: Number(platanoResumen.verde.canastas) };
  const sumar = (arr, campo) => arr.reduce((a, r) => a + Number(r[campo]), 0);
  const salidasVerde = platanoSalidas.filter(s => s.producto === "VERDE");
  const ajustesVerde = platanoAjustes.filter(a => a.ubicacion === "VERDE");
  return {
    kg: sumar(platanoEntradas, "peso_neto") - sumar(salidasVerde, "peso_neto") - sumar(platanoMaduraciones, "peso_neto") + sumar(ajustesVerde, "kilos"),
    canastas: sumar(platanoEntradas, "canastas") - sumar(salidasVerde, "canastas") - sumar(platanoMaduraciones, "canastas") + sumar(ajustesVerde, "canastas"),
  };
}

// Todos los lotes que alguna vez existieron, con su saldo actual (puede ser 0
// si ya se vendio por completo -- igual se puede volver a usar ese numero).
function platanoTodosLosLotes() {
  if (platanoResumen) {
    return platanoResumen.lotes.map(l => ({ lote: Number(l.lote), kg: Number(l.kg), canastas: Number(l.canastas) })).sort((a, b) => a.lote - b.lote);
  }
  const numeros = new Set(platanoMaduraciones.map(m => Number(m.lote)));
  const lista = [];
  numeros.forEach(lote => {
    const entradasLote = platanoMaduraciones.filter(m => Number(m.lote) === lote);
    const salidasLote = platanoSalidas.filter(s => s.producto === "MADURO" && Number(s.lote) === lote);
    const ajustesLote = platanoAjustes.filter(a => a.ubicacion === "MADURO" && Number(a.lote) === lote);
    const kg = entradasLote.reduce((a, r) => a + Number(r.peso_neto), 0) - salidasLote.reduce((a, r) => a + Number(r.peso_neto), 0) + ajustesLote.reduce((a, r) => a + Number(r.kilos), 0);
    const canastas = entradasLote.reduce((a, r) => a + Number(r.canastas), 0) - salidasLote.reduce((a, r) => a + Number(r.canastas), 0) + ajustesLote.reduce((a, r) => a + Number(r.canastas), 0);
    lista.push({ lote, kg, canastas });
  });
  return lista.sort((a, b) => a.lote - b.lote);
}

// Cuanto se ha perdido por deshidrate (todo el historico), comparado contra
// todo lo que ha pasado por maduracion, para saber la tasa promedio de merma.
function platanoAnalisisDeshidrate() {
  if (platanoResumen) {
    const totalMermaKg = Number(platanoResumen.deshidrate.merma), totalMaduradoKg = Number(platanoResumen.deshidrate.madurado);
    return { totalMermaKg, totalMaduradoKg, porcentaje: totalMaduradoKg > 0 ? (totalMermaKg / totalMaduradoKg) * 100 : 0 };
  }
  const esDeshidrate = a => (a.concepto || "").trim().toLowerCase().includes("deshidrat");
  const totalMermaKg = platanoAjustes.filter(esDeshidrate).reduce((s, a) => s + Math.abs(Math.min(0, Number(a.kilos))), 0);
  const totalMaduradoKg = platanoMaduraciones.reduce((s, m) => s + Number(m.peso_neto), 0);
  const porcentaje = totalMaduradoKg > 0 ? (totalMermaKg / totalMaduradoKg) * 100 : 0;
  return { totalMermaKg, totalMaduradoKg, porcentaje };
}
function platanoLotesActivos() {
  return platanoTodosLosLotes().filter(l => l.kg > 0.01);
}

// Kilos brutos por canasta, calculado sobre todo el historico (entradas +
// maduracion + salidas), para poder avisar si un dato nuevo se ve inusual
// comparado con lo que normalmente da una canasta de platano.
const PLATANO_UMBRAL_INUSUAL = 0.10; // 10% de diferencia contra el promedio historico
function platanoFactorHistorico() {
  if (platanoResumen) {
    const f = platanoResumen.factor || {};
    return Number(f.n) >= 5 ? { media: Number(f.media), n: Number(f.n) } : null;
  }
  const ratios = [...platanoEntradas, ...platanoMaduraciones, ...platanoSalidas]
    .filter(r => Number(r.canastas) > 0 && Number(r.peso_bruto) > 0)
    .map(r => Number(r.peso_bruto) / Number(r.canastas));
  if (ratios.length < 5) return null;
  const media = ratios.reduce((a, b) => a + b, 0) / ratios.length;
  return { media, n: ratios.length };
}
function platanoRatioInusual(bruto, canastas) {
  if (!bruto || !canastas) return null;
  const factor = platanoFactorHistorico();
  if (!factor) return null;
  const ratio = bruto / canastas;
  const desviacion = (ratio - factor.media) / factor.media;
  if (Math.abs(desviacion) < PLATANO_UMBRAL_INUSUAL) return null;
  return { ratio, media: factor.media, desviacionPct: desviacion * 100 };
}
function platanoProximoLote() {
  const todos = platanoTodosLosLotes();
  return todos.length ? Math.max(...todos.map(l => l.lote)) + 1 : 1;
}

function renderPlatanoResumen() {
  const verde = platanoVerdeDisponible();
  const todosLotes = platanoTodosLosLotes();
  const maduroTotal = {
    kg: todosLotes.reduce((a, l) => a + l.kg, 0),
    canastas: todosLotes.reduce((a, l) => a + l.canastas, 0),
  };
  const html = `
    <div class="kpi-card kpi-green">
      <span class="kpi-label">Verde disponible</span>
      <span class="kpi-value">${fmtKgPlatano(verde.kg)}</span>
      <span class="kpi-label">${fmtCanastasPlatano(verde.canastas)}</span>
    </div>
    <div class="kpi-card kpi-gold">
      <span class="kpi-label">Maduro disponible</span>
      <span class="kpi-value">${fmtKgPlatano(maduroTotal.kg)}</span>
      <span class="kpi-label">${fmtCanastasPlatano(maduroTotal.canastas)}</span>
    </div>
  `;
  document.getElementById("platanoResumenGrid").innerHTML = html;
  document.getElementById("platanoMiniVerde").textContent = `${fmtKgPlatano(verde.kg)} · ${fmtCanastasPlatano(verde.canastas)}`;
  document.getElementById("platanoMiniMaduro").textContent = `${fmtKgPlatano(maduroTotal.kg)} · ${fmtCanastasPlatano(maduroTotal.canastas)}`;
  document.getElementById("platanoMiniLotes").innerHTML = platanoLotesActivos().map(l =>
    `<span>Lote ${l.lote}: ${fmtKgPlatano(l.kg)} · ${fmtCanastasPlatano(l.canastas)}</span>`
  ).join("");
}

// Tabla con TODOS los lotes (incluye los ya vaciados), para responder
// "cuanto queda en cada lote" sin importar si esta activo o no.
function renderPlatanoLotesTabla() {
  const todos = platanoTodosLosLotes();
  document.getElementById("tablaPlatanoLotes").innerHTML = todos.map(l => `
    <tr>
      <td>Lote ${l.lote}</td>
      <td>${fmtKgPlatano(l.kg)}</td>
      <td>${fmtCanastasPlatano(l.canastas)}</td>
    </tr>
  `).join("") || `<tr class="empty-row"><td colspan="3">Todavía no hay lotes de maduración.</td></tr>`;
}

function renderPlatanoFormularios() {
  const verde = platanoVerdeDisponible();
  document.getElementById("platanoVerdeRefMaduracion").innerHTML =
    `<span>Verde disponible: <strong>${fmtKgPlatano(verde.kg)} · ${fmtCanastasPlatano(verde.canastas)}</strong></span>`;

  const todos = platanoTodosLosLotes();
  const proximo = platanoProximoLote();
  const selectorPmLote = document.getElementById("pmLote");
  const valorPrevioPm = selectorPmLote.value;
  selectorPmLote.innerHTML = `<option value="" selected disabled>Selecciona…</option>` + todos.map(l =>
    `<option value="${l.lote}">Lote ${l.lote} (${fmtKgPlatano(l.kg)} · ${fmtCanastasPlatano(l.canastas)}${l.kg <= 0.01 ? " · vacío" : ""})</option>`
  ).join("") + `<option value="nuevo">+ Nuevo lote (${proximo})</option>`;
  if (valorPrevioPm && [...selectorPmLote.options].some(o => o.value === valorPrevioPm)) selectorPmLote.value = valorPrevioPm;

  const activos = platanoLotesActivos();
  const selectorPsLote = document.getElementById("psLote");
  const valorPrevioPs = selectorPsLote.value;
  selectorPsLote.innerHTML = activos.map(l =>
    `<option value="${l.lote}">Lote ${l.lote} (${fmtKgPlatano(l.kg)} · ${fmtCanastasPlatano(l.canastas)})</option>`
  ).join("") || `<option value="">Sin lotes con saldo</option>`;
  if ([...selectorPsLote.options].some(o => o.value === valorPrevioPs)) selectorPsLote.value = valorPrevioPs;

  document.getElementById("platanoProveedores").innerHTML = PLATANO_PROVEEDORES_SUGERIDOS.map(p => `<option value="${escapeHtml(p)}"></option>`).join("");

  const selectorAjLote = document.getElementById("ajLote");
  const valorPrevioAj = selectorAjLote.value;
  selectorAjLote.innerHTML = todos.map(l =>
    `<option value="${l.lote}">Lote ${l.lote} (${fmtKgPlatano(l.kg)} · ${fmtCanastasPlatano(l.canastas)})</option>`
  ).join("") || `<option value="">Sin lotes todavía</option>`;
  if ([...selectorAjLote.options].some(o => o.value === valorPrevioAj)) selectorAjLote.value = valorPrevioAj;

  const deshidrate = platanoAnalisisDeshidrate();
  document.getElementById("platanoDeshidrateRef").innerHTML = deshidrate.totalMaduradoKg > 0
    ? `<span>Deshidrate acumulado: <strong>${fmtKgPlatano(deshidrate.totalMermaKg)}</strong> de ${fmtKgPlatano(deshidrate.totalMaduradoKg)} madurados</span><span class="sep">·</span><span>Promedio: <strong>${deshidrate.porcentaje.toLocaleString("es-CO", { maximumFractionDigits: 1 })}%</strong> (${(deshidrate.porcentaje * 10).toLocaleString("es-CO", { maximumFractionDigits: 1 })} kg por cada 1.000 kg)</span>`
    : `<span>Todavía no hay suficiente historial para calcular el promedio de deshidrate.</span>`;

  actualizarRefSalidaPlatano();
}

function actualizarAjusteLoteWrap() {
  document.getElementById("ajLoteWrap").hidden = document.getElementById("ajUbicacion").value !== "MADURO";
}
document.getElementById("ajUbicacion").addEventListener("change", actualizarAjusteLoteWrap);

function actualizarRefSalidaPlatano() {
  const producto = document.getElementById("psProducto").value;
  document.getElementById("psLoteWrap").hidden = producto !== "MADURO";
  const ref = document.getElementById("platanoDisponibleRefSalida");
  if (!producto) {
    ref.innerHTML = `<span>Selecciona verde o maduro para ver el disponible.</span>`;
    return;
  }
  const esPago = document.getElementById("psEsPago").checked;
  const sug = platanoSugerido(producto);
  const pideAlgo = !esPago && (Number(sug.bello) > 0 || Number(sug.colores) > 0 || Number(sug.puntos_expres) > 0);
  const pidenHtml = pideAlgo
    ? `<span class="sep">·</span><span>Piden hoy: <strong>Bello ${fmtKgPlatano(sug.bello)} · Colores ${fmtKgPlatano(sug.colores)} · Expres ${fmtKgPlatano(sug.puntos_expres)}</strong></span>`
    : "";
  if (producto === "VERDE") {
    const verde = platanoVerdeDisponible();
    ref.innerHTML = `<span>Disponible (verde): <strong>${fmtKgPlatano(verde.kg)} · ${fmtCanastasPlatano(verde.canastas)}</strong></span>${pidenHtml}`;
  } else {
    const lote = document.getElementById("psLote").value;
    const info = platanoTodosLosLotes().find(l => String(l.lote) === String(lote));
    ref.innerHTML = (info
      ? `<span>Disponible (lote ${info.lote}): <strong>${fmtKgPlatano(info.kg)} · ${fmtCanastasPlatano(info.canastas)}</strong></span>`
      : `<span>Selecciona un lote con saldo.</span>`) + pidenHtml;
  }
}
document.getElementById("psProducto").addEventListener("change", actualizarRefSalidaPlatano);
document.getElementById("psLote").addEventListener("change", actualizarRefSalidaPlatano);

function actualizarModoPagoPrestamo() {
  const esPago = document.getElementById("psEsPago").checked;
  document.getElementById("psDestinoLabel").textContent = esPago ? "Proveedor del préstamo" : "A quién se despachó";
  document.getElementById("psDestino").setAttribute("list", esPago ? "platanoProveedores" : "platanoDestinos");
  document.getElementById("psDestino").placeholder = esPago ? "Ej: Gerardo Carvajal" : "Ej: Bello";
  actualizarRefSalidaPlatano();
}
document.getElementById("psEsPago").addEventListener("change", actualizarModoPagoPrestamo);

function wireCalcPlatano(idBruto, idCanastas, idCalc) {
  const recalc = () => {
    const bruto = Number(document.getElementById(idBruto).value) || 0;
    const canastas = Number(document.getElementById(idCanastas).value) || 0;
    const neto = pesoNetoPlatano(bruto, canastas);
    document.getElementById(idCalc).innerHTML = `Peso neto: <strong>${fmtKgPlatano(neto)}</strong>`;
  };
  document.getElementById(idBruto).addEventListener("input", recalc);
  document.getElementById(idCanastas).addEventListener("input", recalc);
}
wireCalcPlatano("peBruto", "peCanastas", "calcPlatanoEntrada");
wireCalcPlatano("pmBruto", "pmCanastas", "calcPlatanoMaduracion");
wireCalcPlatano("psBruto", "psCanastas", "calcPlatanoSalida");

function filaAccionesPlatano(origen, id) {
  return `
    <td>
      <button class="btn-icon" data-plat-edit="${origen}|${id}">✎</button>
      <button class="btn-icon danger" data-plat-del="${origen}|${id}">✕</button>
    </td>
  `;
}

function wirePlatanoAccionesEnTabla(tbodyId) {
  const tbody = document.getElementById(tbodyId);
  tbody.querySelectorAll("[data-plat-edit]").forEach(b => {
    b.addEventListener("click", () => {
      const [origen, id] = b.dataset.platEdit.split("|");
      abrirEditarPlatanoMovimiento(origen, id);
    });
  });
  tbody.querySelectorAll("[data-plat-del]").forEach(b => {
    b.addEventListener("click", () => {
      const [origen, id] = b.dataset.platDel.split("|");
      abrirEliminarPlatanoConMotivo(origen, id);
    });
  });
}

function ordenarPlatanoPorFecha(a, b) {
  return (b.fecha + (b.creado_en || "")).localeCompare(a.fecha + (a.creado_en || ""));
}

function renderPlatanoEntradasHist(enRango, textoFiltro) {
  const filas = platanoEntradas
    .filter(r => enRango(r.fecha))
    .filter(r => !textoFiltro || normalizarNombreSugerido(r.proveedor || "").includes(textoFiltro))
    .sort(ordenarPlatanoPorFecha)
    .slice(0, 300);
  document.getElementById("tablaPlatanoEntradasHist").innerHTML = filas.map(r => `
    <tr>
      <td>${r.fecha}</td>
      <td>${escapeHtml(r.proveedor || "-")}</td>
      <td>${fmtKgPlatano(r.peso_bruto)}</td>
      <td>${fmtCanastasPlatano(r.canastas)}</td>
      <td>${fmtKgPlatano(r.peso_neto)}</td>
      <td>${r.es_prestamo ? "Sí" : "-"}</td>
      ${filaAccionesPlatano("entrada", r.id)}
    </tr>
  `).join("") || `<tr class="empty-row"><td colspan="7">Sin entradas en ese rango.</td></tr>`;
  wirePlatanoAccionesEnTabla("tablaPlatanoEntradasHist");
}

// Salidas agrupadas: primero todo el maduro y luego todo el verde, cada grupo
// con su total; dentro de cada grupo, ordenadas por destino (y en maduro por
// lote), y las más recientes primero.
function renderPlatanoSalidasHist(enRango, textoFiltro) {
  const destinoDe = (r) => normalizarNombreSugerido(r.destino || "");
  const filas = platanoSalidas
    .filter(r => enRango(r.fecha))
    .filter(r => !textoFiltro || destinoDe(r).includes(textoFiltro))
    .sort(ordenarPlatanoPorFecha)
    .slice(0, 300) // las 300 más recientes; luego se agrupan
    .sort((a, b) => (a.producto === b.producto ? 0 : a.producto === "MADURO" ? -1 : 1)
      || destinoDe(a).localeCompare(destinoDe(b), "es")
      || (Number(a.lote) || 0) - (Number(b.lote) || 0)
      || ordenarPlatanoPorFecha(a, b));
  const grupos = [["MADURO", "Maduro"], ["VERDE", "Verde"]].map(([producto, titulo]) => {
    const del = filas.filter(r => r.producto === producto);
    if (!del.length) return "";
    const kg = del.reduce((s, r) => s + Number(r.peso_neto), 0);
    const can = del.reduce((s, r) => s + Number(r.canastas), 0);
    return `<tr class="plat-grupo plat-grupo-${producto.toLowerCase()}"><td colspan="8">${titulo} · ${del.length} salida${del.length > 1 ? "s" : ""} · ${fmtKgPlatano(kg)} · ${fmtCanastasPlatano(can)}</td></tr>`
      + del.map(filaPlatanoSalidaHist).join("");
  }).join("");
  document.getElementById("tablaPlatanoSalidasHist").innerHTML = grupos
    || `<tr class="empty-row"><td colspan="8">Sin salidas en ese rango.</td></tr>`;
  wirePlatanoAccionesEnTabla("tablaPlatanoSalidasHist");
}
function filaPlatanoSalidaHist(r) {
  return `
    <tr>
      <td>${r.fecha}</td>
      <td>${r.producto === "MADURO" ? "Maduro" + (r.lote ? ` (lote ${r.lote})` : "") : "Verde"}</td>
      <td>${escapeHtml(r.destino || "-")}</td>
      <td>${fmtKgPlatano(r.peso_bruto)}</td>
      <td>${fmtCanastasPlatano(r.canastas)}</td>
      <td>${fmtKgPlatano(r.peso_neto)}</td>
      <td>${r.es_pago_prestamo ? "Sí" : "-"}</td>
      ${filaAccionesPlatano("salida", r.id)}
    </tr>
  `;
}

// Maduración y ajustes agrupados: primero lo que pasó a maduración, luego los
// ajustes del maduro y al final los del verde, cada grupo con su total; dentro
// de cada grupo, por lote y tipo de ajuste, y los más recientes primero.
function renderPlatanoOtrosHist(enRango) {
  const items = [
    ...platanoMaduraciones.filter(r => enRango(r.fecha)).map(r => ({
      grupo: "maduracion", lote: Number(r.lote),
      tipo: "A maduración", origen: "maduracion", detalle: `Lote ${r.lote}`,
      bruto: r.peso_bruto, canastas: r.canastas, neto: r.peso_neto, fecha: r.fecha, creado_en: r.creado_en, id: r.id,
    })),
    ...platanoAjustes.filter(r => enRango(r.fecha)).map(r => ({
      grupo: r.ubicacion === "MADURO" ? "ajusteMaduro" : "ajusteVerde", lote: Number(r.lote) || 0,
      tipo: r.kilos ? `Ajuste (${r.concepto || "kilos"})` : "Ajuste canastas", origen: "ajuste",
      detalle: (r.ubicacion === "MADURO" ? `Lote ${r.lote}` : "Verde") + (r.nota ? ` · ${r.nota}` : ""),
      bruto: null, canastas: r.canastas, neto: r.kilos, fecha: r.fecha, creado_en: r.creado_en, id: r.id,
    })),
  ].sort(ordenarPlatanoPorFecha).slice(0, 300) // los 300 más recientes; luego se agrupan
    .sort((a, b) => a.lote - b.lote || a.tipo.localeCompare(b.tipo, "es") || ordenarPlatanoPorFecha(a, b));
  const GRUPOS = [
    ["maduracion", "Pasado a maduración", "plat-grupo-maduro"],
    ["ajusteMaduro", "Ajustes del maduro", "plat-grupo-maduro"],
    ["ajusteVerde", "Ajustes del verde", "plat-grupo-verde"],
  ];
  const conSigno = (fmtFn, valor) => (Number(valor) > 0 ? "+" : "") + fmtFn(valor);
  const html = GRUPOS.map(([clave, titulo, clase]) => {
    const del = items.filter(it => it.grupo === clave);
    if (!del.length) return "";
    const kg = del.reduce((s, it) => s + (Number(it.neto) || 0), 0);
    const can = del.reduce((s, it) => s + (Number(it.canastas) || 0), 0);
    const totales = clave === "maduracion"
      ? `${fmtKgPlatano(kg)} · ${fmtCanastasPlatano(can)}`
      : `${conSigno(fmtKgPlatano, kg)} · ${conSigno(fmtCanastasPlatano, can)}`;
    return `<tr class="plat-grupo ${clase}"><td colspan="7">${titulo} · ${del.length} registro${del.length > 1 ? "s" : ""} · ${totales}</td></tr>`
      + del.map(filaPlatanoOtroHist).join("");
  }).join("");
  document.getElementById("tablaPlatanoOtrosHist").innerHTML = html
    || `<tr class="empty-row"><td colspan="7">Sin maduración ni ajustes en ese rango.</td></tr>`;
  wirePlatanoAccionesEnTabla("tablaPlatanoOtrosHist");
}
function filaPlatanoOtroHist(it) {
    const conSigno = (fmtFn, valor) => (Number(valor) > 0 ? "+" : "") + fmtFn(valor);
    const canastasTexto = it.origen === "ajuste"
      ? (Number(it.canastas) ? conSigno(fmtCanastasPlatano, it.canastas) : "-")
      : fmtCanastasPlatano(it.canastas);
    const netoTexto = it.origen === "ajuste"
      ? (it.neto ? conSigno(fmtKgPlatano, it.neto) : "-")
      : (it.neto === null ? "-" : fmtKgPlatano(it.neto));
    return `
      <tr>
        <td>${it.fecha}</td>
        <td>${it.tipo}</td>
        <td>${escapeHtml(it.detalle)}</td>
        <td>${it.bruto === null ? "-" : fmtKgPlatano(it.bruto)}</td>
        <td>${canastasTexto}</td>
        <td>${netoTexto}</td>
        ${filaAccionesPlatano(it.origen, it.id)}
      </tr>
    `;
}

function renderPlatanoHistorial() {
  const filtroFecha = document.getElementById("filtroFechaPlatano").value || todayISO();
  document.getElementById("filtroFechaPlatano").value = filtroFecha;
  renderPlatanoComparativo();

  const desdeInput = document.getElementById("platMovDesde");
  const hastaInput = document.getElementById("platMovHasta");
  if (!desdeInput.value) desdeInput.value = todayISO();
  if (!hastaInput.value) hastaInput.value = todayISO();
  const desde = desdeInput.value;
  const hasta = hastaInput.value;
  const enRango = (fecha) => fecha >= desde && fecha <= hasta;
  const textoFiltro = normalizarNombreSugerido(document.getElementById("platMovTexto").value);

  renderPlatanoEntradasHist(enRango, textoFiltro);
  renderPlatanoSalidasHist(enRango, textoFiltro);
  renderPlatanoOtrosHist(enRango);
}
document.getElementById("filtroFechaPlatano").addEventListener("change", platanoFechasCambiaron);
["platMovDesde", "platMovHasta"].forEach(id => document.getElementById(id).addEventListener("change", platanoFechasCambiaron));
document.getElementById("platMovTexto").addEventListener("input", renderPlatanoHistorial);
document.getElementById("btnFiltrarPlatanoMov").addEventListener("click", platanoFechasCambiaron);

function buscarPlatanoRegistro(origen, id) {
  const arr = {
    entrada: platanoEntradas, maduracion: platanoMaduraciones,
    salida: platanoSalidas, ajuste: platanoAjustes,
  }[origen];
  return arr.find(r => String(r.id) === String(id));
}

async function eliminarPlatanoMovimiento(origen, id, justificacion, registro) {
  if (esSoloLecturaPlatano()) throw new Error("Estás en modo solo lectura, no puedes eliminar movimientos.");
  const tabla = {
    entrada: "platano_entradas", maduracion: "platano_maduracion",
    salida: "platano_salidas", ajuste: "platano_ajustes_canastas",
  }[origen];
  const { error: errAud } = await sb.from("platano_auditoria").insert({
    tabla, movimiento_id: id, accion: "eliminar", justificacion,
    detalle: JSON.stringify(registro || {}), fecha_movimiento: registro ? registro.fecha : null,
  });
  throwIfError(errAud);
  const { error } = await sb.from(tabla).delete().eq("id", id);
  throwIfError(error);
}

function abrirEliminarPlatanoConMotivo(origen, id) {
  const registro = buscarPlatanoRegistro(origen, id);
  abrirModal("Eliminar movimiento de plátano", `
    <div class="modal-body-grid">
      <div class="alerta-box">Esta acción no se puede deshacer.</div>
      <label>Motivo de la eliminación (obligatorio)
        <textarea id="emDelMotivo" rows="2" placeholder="Ej: Se registró por error, duplicado"></textarea>
      </label>
    </div>
  `, {
    textoConfirmar: "Eliminar",
    onConfirm: async () => {
      const motivo = document.getElementById("emDelMotivo").value.trim();
      if (!motivo) { toast("Escribe el motivo de la eliminación", true); return; }
      try {
        await eliminarPlatanoMovimiento(origen, id, motivo, registro);
        cerrarModal();
        toast("Movimiento eliminado");
        await cargarPlatano();
        renderPlatano();
      } catch (err) {
        toast(err.message || "No se pudo eliminar", true);
      }
    },
  });
}

async function editarPlatanoMovimiento(origen, id, cambios, justificacion, registroAnterior) {
  if (esSoloLecturaPlatano()) throw new Error("Estás en modo solo lectura, no puedes editar movimientos.");
  const tabla = {
    entrada: "platano_entradas", maduracion: "platano_maduracion",
    salida: "platano_salidas", ajuste: "platano_ajustes_canastas",
  }[origen];
  const { error } = await sb.from(tabla).update(cambios).eq("id", id);
  throwIfError(error);
  const { error: errAud } = await sb.from("platano_auditoria").insert({
    tabla, movimiento_id: id, accion: "editar", justificacion,
    detalle: `Antes: ${JSON.stringify(registroAnterior)} · Después: ${JSON.stringify(cambios)}`,
    fecha_movimiento: cambios.fecha || registroAnterior.fecha,
  });
  throwIfError(errAud);
}

function abrirEditarPlatanoMovimiento(origen, id) {
  if (esSoloLecturaPlatano()) { toast("Estás en modo solo lectura, no puedes editar movimientos.", true); return; }
  const r = buscarPlatanoRegistro(origen, id);
  if (!r) { toast("No se encontró el movimiento", true); return; }

  const motivoHtml = `
    <label>Motivo de la edición (obligatorio)
      <textarea id="emMotivo" rows="2" placeholder="Ej: El peso bruto estaba mal digitado"></textarea>
    </label>`;

  if (origen === "entrada") {
    abrirModal("Editar entrada de verde", `
      <div class="modal-body-grid">
        <label>Fecha
          <input type="date" id="emFecha" value="${r.fecha}">
        </label>
        <label>De quién entra
          <input type="text" id="emProveedor" value="${escapeHtml(r.proveedor || "")}">
        </label>
        <label>Peso bruto (kg)
          <input type="number" id="emBruto" min="0" step="0.01" value="${r.peso_bruto}">
        </label>
        <label>Canastas
          <input type="number" id="emCanastas" min="0" step="1" value="${r.canastas}">
        </label>
        <label class="campo-checkbox">
          <input type="checkbox" id="emEsPrestamo" ${r.es_prestamo ? "checked" : ""}>
          Es préstamo (el proveedor me presta este plátano)
        </label>
        ${motivoHtml}
      </div>
    `, { onConfirm: () => {
      const fecha = document.getElementById("emFecha").value;
      const proveedor = document.getElementById("emProveedor").value.trim();
      const bruto = Number(document.getElementById("emBruto").value) || 0;
      const canastas = Number(document.getElementById("emCanastas").value) || 0;
      const esPrestamo = document.getElementById("emEsPrestamo").checked;
      const motivo = document.getElementById("emMotivo").value.trim();
      if (!fecha) { toast("Selecciona la fecha", true); return; }
      if (!proveedor) { toast("Indica de quién entra la mercancía", true); return; }
      if (bruto <= 0) { toast("Ingresa el peso bruto", true); return; }
      if (canastas <= 0) { toast("Ingresa las canastas", true); return; }
      if (!motivo) { toast("Escribe el motivo de la edición", true); return; }
      guardarEdicionPlatano(origen, id, {
        fecha, proveedor, peso_bruto: bruto, canastas, peso_neto: pesoNetoPlatano(bruto, canastas), es_prestamo: esPrestamo,
      }, motivo, r);
    } });
    return;
  }

  if (origen === "maduracion") {
    abrirModal("Editar paso a maduración", `
      <div class="modal-body-grid">
        <label>Fecha
          <input type="date" id="emFecha" value="${r.fecha}">
        </label>
        <label>Lote
          <input type="number" id="emLote" min="1" step="1" value="${r.lote}">
        </label>
        <label>Peso bruto (kg)
          <input type="number" id="emBruto" min="0" step="0.01" value="${r.peso_bruto}">
        </label>
        <label>Canastas
          <input type="number" id="emCanastas" min="0" step="1" value="${r.canastas}">
        </label>
        ${motivoHtml}
      </div>
    `, { onConfirm: () => {
      const fecha = document.getElementById("emFecha").value;
      const lote = Number(document.getElementById("emLote").value) || 0;
      const bruto = Number(document.getElementById("emBruto").value) || 0;
      const canastas = Number(document.getElementById("emCanastas").value) || 0;
      const motivo = document.getElementById("emMotivo").value.trim();
      if (!fecha) { toast("Selecciona la fecha", true); return; }
      if (lote <= 0) { toast("Indica el lote", true); return; }
      if (bruto <= 0) { toast("Ingresa el peso bruto", true); return; }
      if (canastas <= 0) { toast("Ingresa las canastas", true); return; }
      if (!motivo) { toast("Escribe el motivo de la edición", true); return; }
      guardarEdicionPlatano(origen, id, {
        fecha, lote, peso_bruto: bruto, canastas, peso_neto: pesoNetoPlatano(bruto, canastas),
      }, motivo, r);
    } });
    return;
  }

  if (origen === "salida") {
    abrirModal("Editar salida", `
      <div class="modal-body-grid">
        <label>Fecha
          <input type="date" id="emFecha" value="${r.fecha}">
        </label>
        <label>Producto
          <select id="emProducto">
            <option value="VERDE">Verde</option>
            <option value="MADURO">Maduro</option>
          </select>
        </label>
        <label id="emLoteWrap">Lote
          <input type="number" id="emLote" min="1" step="1" value="${r.lote || ""}">
        </label>
        <label>A quién se despachó / a qué proveedor le pagas
          <input type="text" id="emDestino" value="${escapeHtml(r.destino || "")}">
        </label>
        <label>Peso bruto (kg)
          <input type="number" id="emBruto" min="0" step="0.01" value="${r.peso_bruto}">
        </label>
        <label>Canastas
          <input type="number" id="emCanastas" min="0" step="1" value="${r.canastas}">
        </label>
        <label class="campo-checkbox">
          <input type="checkbox" id="emEsPago" ${r.es_pago_prestamo ? "checked" : ""}>
          Préstamo
        </label>
        ${motivoHtml}
      </div>
    `, { onConfirm: () => {
      const fecha = document.getElementById("emFecha").value;
      const producto = document.getElementById("emProducto").value;
      const lote = producto === "MADURO" ? (Number(document.getElementById("emLote").value) || 0) : null;
      const destino = document.getElementById("emDestino").value.trim();
      const bruto = Number(document.getElementById("emBruto").value) || 0;
      const canastas = Number(document.getElementById("emCanastas").value) || 0;
      const esPago = document.getElementById("emEsPago").checked;
      const motivo = document.getElementById("emMotivo").value.trim();
      if (!fecha) { toast("Selecciona la fecha", true); return; }
      if (!destino) { toast("Indica a quién se despachó", true); return; }
      if (bruto <= 0) { toast("Ingresa el peso bruto", true); return; }
      if (producto === "MADURO" && !lote) { toast("Indica el lote", true); return; }
      if (!motivo) { toast("Escribe el motivo de la edición", true); return; }
      if (canastas <= 0 && !confirm("No ingresaste canastas: el peso bruto se toma como neto, sin descontar canastas. ¿Deseas seguir?")) return;
      guardarEdicionPlatano(origen, id, {
        fecha, producto, lote, destino, peso_bruto: bruto, canastas, peso_neto: pesoNetoPlatano(bruto, canastas), es_pago_prestamo: esPago,
      }, motivo, r);
    } });
    document.getElementById("emProducto").value = r.producto;
    const actualizarLoteWrap = () => { document.getElementById("emLoteWrap").hidden = document.getElementById("emProducto").value !== "MADURO"; };
    document.getElementById("emProducto").addEventListener("change", actualizarLoteWrap);
    actualizarLoteWrap();
    return;
  }

  if (origen === "ajuste") {
    abrirModal("Editar ajuste de canastas y kilos", `
      <div class="modal-body-grid">
        <label>Fecha
          <input type="date" id="emFecha" value="${r.fecha}">
        </label>
        <label>Ubicación
          <select id="emUbicacion">
            <option value="VERDE">Verde</option>
            <option value="MADURO">Maduro (por lote)</option>
          </select>
        </label>
        <label id="emLoteWrap">Lote
          <input type="number" id="emLote" min="1" step="1" value="${r.lote || ""}">
        </label>
        <label>Canastas a ajustar
          <input type="number" id="emCanastas" step="1" value="${r.canastas}">
        </label>
        <label>Kilos a ajustar
          <input type="number" id="emKilos" step="0.01" value="${r.kilos}">
        </label>
        <label>Concepto (para los kilos)
          <input type="text" id="emConcepto" value="${escapeHtml(r.concepto || "")}">
        </label>
        <label>Nota (opcional)
          <input type="text" id="emNota" value="${escapeHtml(r.nota || "")}">
        </label>
        ${motivoHtml}
      </div>
    `, { onConfirm: () => {
      const fecha = document.getElementById("emFecha").value;
      const ubicacion = document.getElementById("emUbicacion").value;
      const lote = ubicacion === "MADURO" ? (Number(document.getElementById("emLote").value) || 0) : null;
      const canastas = Number(document.getElementById("emCanastas").value) || 0;
      const kilos = Number(document.getElementById("emKilos").value) || 0;
      const concepto = document.getElementById("emConcepto").value.trim();
      const nota = document.getElementById("emNota").value.trim();
      const motivo = document.getElementById("emMotivo").value.trim();
      if (!fecha) { toast("Selecciona la fecha", true); return; }
      if (!canastas && !kilos) { toast("Ingresa canastas y/o kilos a ajustar", true); return; }
      if (kilos && !concepto) { toast("Indica el concepto de los kilos", true); return; }
      if (ubicacion === "MADURO" && !lote) { toast("Indica el lote", true); return; }
      if (!motivo) { toast("Escribe el motivo de la edición", true); return; }
      guardarEdicionPlatano(origen, id, {
        fecha, ubicacion, lote, canastas, kilos, concepto: kilos ? concepto : null, nota: nota || null,
      }, motivo, r);
    } });
    document.getElementById("emUbicacion").value = r.ubicacion;
    const actualizarLoteWrap = () => { document.getElementById("emLoteWrap").hidden = document.getElementById("emUbicacion").value !== "MADURO"; };
    document.getElementById("emUbicacion").addEventListener("change", actualizarLoteWrap);
    actualizarLoteWrap();
    return;
  }
}

async function guardarEdicionPlatano(origen, id, cambios, motivo, registroAnterior) {
  try {
    await editarPlatanoMovimiento(origen, id, cambios, motivo, registroAnterior);
    cerrarModal();
    toast("Movimiento editado");
    await cargarPlatano();
    renderPlatano();
  } catch (err) {
    toast(err.message || "No se pudo editar", true);
  }
}

function renderPlatano() {
  renderPlatanoResumen();
  renderPlatanoLotesTabla();
  renderPlatanoFormularios();
  renderPlatanoHistorial();
  renderPlatanoDeuda();
}

// Deuda de prestamos de platano: lo prestado por cada proveedor menos lo ya
// devuelto (todo el historico, no se reinicia). Saldo positivo = yo debo,
// saldo negativo = me deben (si se pago de mas).
function platanoDeudaPorProveedor() {
  const desdeResumen = platanoResumen ? platanoResumen.prestamos : null;
  const mapa = new Map();
  const sumar = (nombreCrudo, campo, valor) => {
    const nombre = (nombreCrudo || "Sin proveedor").trim();
    const key = normalizarNombreSugerido(nombre);
    const prev = mapa.get(key) || { nombre, prestado: 0, pagado: 0 };
    prev[campo] += valor;
    mapa.set(key, prev);
  };
  if (desdeResumen) {
    desdeResumen.forEach(p => { sumar(p.nombre, "prestado", Number(p.prestado)); sumar(p.nombre, "pagado", Number(p.pagado)); });
  } else {
    platanoEntradas.filter(r => r.es_prestamo).forEach(r => sumar(r.proveedor, "prestado", Number(r.peso_neto)));
    platanoSalidas.filter(r => r.es_pago_prestamo).forEach(r => sumar(r.destino, "pagado", Number(r.peso_neto)));
  }
  return Array.from(mapa.values()).map(v => ({ ...v, saldo: v.prestado - v.pagado }));
}

function renderPlatanoDeuda() {
  const filas = platanoDeudaPorProveedor().sort((a, b) => Math.abs(b.saldo) - Math.abs(a.saldo));
  document.getElementById("tablaPlatanoDeuda").innerHTML = filas.map(f => {
    const saldoTxt = Math.abs(f.saldo) < 0.05
      ? `<span>Saldado</span>`
      : f.saldo > 0
        ? `<span class="texto-debo">Debes ${fmtKgPlatano(f.saldo)}</span>`
        : `<span class="texto-me-deben">Te deben ${fmtKgPlatano(-f.saldo)}</span>`;
    return `
      <tr>
        <td>${escapeHtml(f.nombre)}</td>
        <td>${fmtKgPlatano(f.prestado)}</td>
        <td>${fmtKgPlatano(f.pagado)}</td>
        <td>${saldoTxt}</td>
      </tr>
    `;
  }).join("") || `<tr class="empty-row"><td colspan="4">No hay préstamos de plátano registrados.</td></tr>`;
}

async function guardarAjusteCanastas() {
  if (esSoloLecturaPlatano()) { toast("Estás en modo solo lectura, no puedes registrar ajustes.", true); return; }
  const ubicacion = document.getElementById("ajUbicacion").value;
  const lote = ubicacion === "MADURO" ? Number(document.getElementById("ajLote").value) : null;
  const canastas = Number(document.getElementById("ajCanastas").value) || 0;
  const kilos = Number(document.getElementById("ajKilos").value) || 0;
  const concepto = document.getElementById("ajConcepto").value.trim();
  const nota = document.getElementById("ajNota").value.trim();
  if (!canastas && !kilos) { toast("Ingresa canastas y/o kilos a ajustar (puede ser negativo)", true); return; }
  if (kilos && !concepto) { toast("Indica el concepto de los kilos (ej. Deshidrate)", true); return; }
  if (ubicacion === "MADURO" && !lote) { toast("Selecciona un lote", true); return; }
  try {
    const { error } = await sb.from("platano_ajustes_canastas").insert({
      fecha: fechaTrabajo(), ubicacion, lote, canastas, kilos,
      concepto: kilos ? concepto : null, nota: nota || null,
    });
    throwIfError(error);
    document.getElementById("ajCanastas").value = "0";
    document.getElementById("ajKilos").value = "0";
    document.getElementById("ajNota").value = "";
    toast("Ajuste registrado");
    await cargarPlatano();
    renderPlatano();
  } catch (err) {
    toast(err.message || "No se pudo registrar el ajuste", true);
  }
}
document.getElementById("btnGuardarAjusteCanastas").addEventListener("click", guardarAjusteCanastas);

async function guardarPlatanoEntrada(forzar) {
  if (esSoloLecturaPlatano()) { toast("Estás en modo solo lectura, no puedes registrar entradas.", true); return; }
  const proveedor = document.getElementById("peProveedor").value.trim();
  const brutoInput = document.getElementById("peBruto").value;
  const canastasInput = document.getElementById("peCanastas").value;
  const bruto = Number(brutoInput) || 0;
  const canastas = Number(canastasInput) || 0;
  if (!proveedor) { toast("Indica de quién entra la mercancía", true); return; }
  if (!brutoInput || bruto <= 0) { toast("Ingresa el peso bruto", true); return; }
  if (!canastasInput || canastas <= 0) { toast("Ingresa las canastas", true); return; }
  const inusual = platanoRatioInusual(bruto, canastas);
  if (inusual && !forzar) {
    abrirModal("Este dato se ve inusual", `
      <div class="alerta-box">
        Este ingreso da <strong>${inusual.ratio.toFixed(1)} kg por canasta</strong>, y lo usual según el histórico es cerca de <strong>${inusual.media.toFixed(1)} kg por canasta</strong> (${inusual.desviacionPct > 0 ? "+" : ""}${inusual.desviacionPct.toFixed(0)}%).<br>
        Revisa que el peso bruto y las canastas estén bien digitados.<br>¿Guardar de todas formas?
      </div>
    `, { textoConfirmar: "Sí, guardar igual", onConfirm: () => { cerrarModal(); guardarPlatanoEntrada(true); } });
    return;
  }
  const neto = pesoNetoPlatano(bruto, canastas);
  const esPrestamo = document.getElementById("peEsPrestamo").checked;
  try {
    const { error } = await sb.from("platano_entradas").insert({
      fecha: fechaTrabajo(), proveedor, peso_bruto: bruto, canastas, peso_neto: neto, es_prestamo: esPrestamo,
    });
    throwIfError(error);
    document.getElementById("peProveedor").value = "";
    document.getElementById("peBruto").value = "";
    document.getElementById("peCanastas").value = "";
    document.getElementById("peEsPrestamo").checked = false;
    toast(esPrestamo ? "Entrada registrada como préstamo" : "Entrada de verde registrada");
    await cargarPlatano();
    renderPlatano();
  } catch (err) {
    toast(err.message || "No se pudo registrar la entrada", true);
  }
}
document.getElementById("btnGuardarPlatanoEntrada").addEventListener("click", () => guardarPlatanoEntrada(false));

async function guardarPlatanoMaduracion(forzarRatio, forzarDisponible) {
  if (esSoloLecturaPlatano()) { toast("Estás en modo solo lectura, no puedes registrar maduración.", true); return; }
  const selectorLote = document.getElementById("pmLote");
  if (!selectorLote.value) { toast("Selecciona un lote", true); return; }
  const lote = selectorLote.value === "nuevo" ? platanoProximoLote() : Number(selectorLote.value);
  const brutoInput = document.getElementById("pmBruto").value;
  const canastasInput = document.getElementById("pmCanastas").value;
  const bruto = Number(brutoInput) || 0;
  const canastas = Number(canastasInput) || 0;
  if (!brutoInput || bruto <= 0) { toast("Ingresa el peso bruto", true); return; }
  if (!canastasInput || canastas <= 0) { toast("Ingresa las canastas", true); return; }
  const inusual = platanoRatioInusual(bruto, canastas);
  if (inusual && !forzarRatio) {
    abrirModal("Este dato se ve inusual", `
      <div class="alerta-box">
        Este ingreso da <strong>${inusual.ratio.toFixed(1)} kg por canasta</strong>, y lo usual según el histórico es cerca de <strong>${inusual.media.toFixed(1)} kg por canasta</strong> (${inusual.desviacionPct > 0 ? "+" : ""}${inusual.desviacionPct.toFixed(0)}%).<br>
        Revisa que el peso bruto y las canastas estén bien digitados.<br>¿Guardar de todas formas?
      </div>
    `, { textoConfirmar: "Sí, guardar igual", onConfirm: () => { cerrarModal(); guardarPlatanoMaduracion(true, forzarDisponible); } });
    return;
  }
  const neto = pesoNetoPlatano(bruto, canastas);
  const verde = platanoVerdeDisponible();
  if (neto > verde.kg && !forzarDisponible) {
    abrirModal("Vas a pasar más verde del disponible", `
      <div class="alerta-box">
        Verde disponible: <strong>${fmtKgPlatano(verde.kg)}</strong> ·
        Vas a pasar a maduración: <strong>${fmtKgPlatano(neto)}</strong><br>
        ¿Continuar de todas formas? El verde quedará en negativo.
      </div>
    `, { textoConfirmar: "Sí, continuar", onConfirm: () => { cerrarModal(); guardarPlatanoMaduracion(forzarRatio, true); } });
    return;
  }
  try {
    const { error } = await sb.from("platano_maduracion").insert({
      fecha: fechaTrabajo(), lote, peso_bruto: bruto, canastas, peso_neto: neto,
    });
    throwIfError(error);
    selectorLote.value = "";
    document.getElementById("pmBruto").value = "";
    document.getElementById("pmCanastas").value = "";
    toast(`Pasado a maduración en el lote ${lote}`);
    await cargarPlatano();
    renderPlatano();
  } catch (err) {
    toast(err.message || "No se pudo registrar la maduración", true);
  }
}
document.getElementById("btnGuardarPlatanoMaduracion").addEventListener("click", () => guardarPlatanoMaduracion(false, false));

async function guardarPlatanoSalida(forzarRatio, forzarDisponible, forzarSinCanastas) {
  if (esSoloLecturaPlatano()) { toast("Estás en modo solo lectura, no puedes registrar salidas.", true); return; }
  const producto = document.getElementById("psProducto").value;
  const destino = document.getElementById("psDestino").value.trim();
  const esPago = document.getElementById("psEsPago").checked;
  const lote = producto === "MADURO" ? Number(document.getElementById("psLote").value) : null;
  const brutoInput = document.getElementById("psBruto").value;
  const canastasInput = document.getElementById("psCanastas").value;
  const bruto = Number(brutoInput) || 0;
  const canastas = Number(canastasInput) || 0;
  if (!producto) { toast("Selecciona si es verde o maduro", true); return; }
  if (!destino) { toast(esPago ? "Indica el proveedor del préstamo" : "Indica a quién se despachó", true); return; }
  if (!brutoInput || bruto <= 0) { toast("Ingresa el peso bruto", true); return; }
  if (producto === "MADURO" && !lote) { toast("Selecciona un lote", true); return; }
  // Hay plátano que sale sin canastas (por ejemplo, el que entró sin ellas): se
  // avisa y, si se confirma, el peso bruto queda como neto.
  if (canastas <= 0 && !forzarSinCanastas) {
    abrirModal("No ingresaste canastas", `
      <div class="alerta-box">
        Esta salida no tiene canastas, así que el peso bruto (<strong>${fmtKgPlatano(bruto)}</strong>) se toma como neto, sin descontar canastas.<br>
        ¿Deseas seguir?
      </div>
    `, { textoConfirmar: "Sí, seguir sin canastas", onConfirm: () => { cerrarModal(); guardarPlatanoSalida(forzarRatio, forzarDisponible, true); } });
    return;
  }
  const inusual = platanoRatioInusual(bruto, canastas);
  if (inusual && !forzarRatio) {
    abrirModal("Este dato se ve inusual", `
      <div class="alerta-box">
        Este ingreso da <strong>${inusual.ratio.toFixed(1)} kg por canasta</strong>, y lo usual según el histórico es cerca de <strong>${inusual.media.toFixed(1)} kg por canasta</strong> (${inusual.desviacionPct > 0 ? "+" : ""}${inusual.desviacionPct.toFixed(0)}%).<br>
        Revisa que el peso bruto y las canastas estén bien digitados.<br>¿Guardar de todas formas?
      </div>
    `, { textoConfirmar: "Sí, guardar igual", onConfirm: () => { cerrarModal(); guardarPlatanoSalida(true, forzarDisponible, forzarSinCanastas); } });
    return;
  }
  const neto = pesoNetoPlatano(bruto, canastas);

  const disponible = producto === "VERDE"
    ? platanoVerdeDisponible().kg
    : (platanoTodosLosLotes().find(l => l.lote === lote) || { kg: 0 }).kg;

  if (neto > disponible && !forzarDisponible) {
    abrirModal("Estás despachando de más", `
      <div class="alerta-box">
        Disponible: <strong>${fmtKgPlatano(disponible)}</strong> ·
        Vas a despachar: <strong>${fmtKgPlatano(neto)}</strong><br>
        ¿Continuar de todas formas? Quedará registrado con saldo negativo.
      </div>
    `, { textoConfirmar: "Sí, despachar igual", onConfirm: () => { cerrarModal(); guardarPlatanoSalida(forzarRatio, true, forzarSinCanastas); } });
    return;
  }
  try {
    const { error } = await sb.from("platano_salidas").insert({
      fecha: fechaTrabajo(), destino, producto, lote, peso_bruto: bruto, canastas, peso_neto: neto, es_pago_prestamo: esPago,
    });
    throwIfError(error);
    document.getElementById("psProducto").value = "";
    document.getElementById("psDestino").value = "";
    document.getElementById("psBruto").value = "";
    document.getElementById("psCanastas").value = "";
    document.getElementById("psEsPago").checked = false;
    actualizarModoPagoPrestamo();
    toast(esPago ? "Salida de préstamo registrada" : "Salida registrada");
    await cargarPlatano();
    renderPlatano();
  } catch (err) {
    toast(err.message || "No se pudo registrar la salida", true);
  }
}
document.getElementById("btnGuardarPlatanoSalida").addEventListener("click", () => guardarPlatanoSalida(false, false, false));

/* ==========================================================================
   PEDIDO (pedido del dia de Bello y Colores + estado de despacho)
   Despacho (clave de edicion) marca cada producto; los demas solo ven el estado.
   ========================================================================== */

const PEDIDO_ESTADOS = {
  pendiente: "Pendiente",
  despachado: "Despachado",
  falta: "Falta",
  no_hay: "No hay",
};
const PEDIDO_SIMBOLOS = { despachado: "✓", falta: "!", no_hay: "✕" };
let pedidoFilas = [];
let pedidoError = "";
let pedidoFiltroEstado = "";
let pedidoEscribiendo = 0;

function pedidoCampo(destino, tipo) {
  return `${tipo}_${destino}`;
}

// Si el nombre que viene de la hoja esta vacio o es solo un numero, se usa el del catalogo.
function pedidoNombreReal(nombre, codigo) {
  const n = String(nombre || "").trim();
  if ((!n || /^\d+([.,]\d+)?$/.test(n)) && codigo) {
    const p = productos.find(x => String(x.codigo).trim() === String(codigo).trim());
    if (p) return p.nombre;
  }
  return n || String(codigo || "");
}
function pedidoNombre(f) {
  return pedidoNombreReal(f.nombre, f.codigo);
}

async function cargarPedido() {
  const { data, error } = await sb.from("pedido_dia").select("*").eq("fecha", fechaTrabajo()).order("orden", { ascending: true });
  if (error) {
    pedidoError = error.message || "Error";
    pedidoFilas = [];
    return;
  }
  pedidoError = "";
  pedidoFilas = data || [];
}

// Guarda el pedido pegado (codigo, producto, unidad, Bello, Colores) tal cual, incluidas
// las filas sin codigo (ofertas/mallas). Si se vuelve a pegar, se actualizan cantidades y
// orden pero se conservan las marcas ya hechas.
async function importarPedidoDia(texto, fecha) {
  if (!puedeMarcarPedido()) throw new Error("Solo la clave de edición puede importar el pedido.");
  const parseNum = (v) => {
    const n = Number(String(v ?? "").replace(/,/g, "").trim());
    return isNaN(n) ? 0 : n;
  };
  const porClave = new Map();
  texto.split(/\r?\n/).map(l => l.split("\t")).forEach((cols, idx) => {
    const codigo = String(cols[0] ?? "").trim();
    const nombre = String(cols[1] ?? "").trim();
    if (!codigo && !nombre) return;
    const clave = codigo ? "C:" + codigo : "N:" + normalizarNombreSugerido(nombre);
    const bello = parseNum(cols[3]);
    const colores = parseNum(cols[4]);
    const previo = porClave.get(clave);
    if (previo) {
      previo.bello += bello;
      previo.colores += colores;
      return;
    }
    porClave.set(clave, {
      fecha, clave, orden: idx, codigo: codigo || null, nombre: pedidoNombreReal(nombre, codigo),
      unidad: String(cols[2] ?? "").trim() || null, bello, colores,
    });
  });

  const { data: existentes, error: errExistentes } = await sb.from("pedido_dia").select("clave,orden").eq("fecha", fecha);
  throwIfError(errExistentes);
  const clavesExistentes = new Set((existentes || []).map(r => r.clave));
  const ahora = new Date().toISOString();
  // Filas sin pedido solo se guardan si ya existian (para poder ponerlas en 0).
  const aGuardar = Array.from(porClave.values())
    .filter(r => r.bello > 0 || r.colores > 0 || clavesExistentes.has(r.clave));
  // Si lo pegado no comparte ningun producto con lo que ya hay (por ejemplo, solo las
  // ofertas pegadas aparte), va al final en vez de mezclarse con los primeros.
  const solapa = aGuardar.some(r => clavesExistentes.has(r.clave));
  const desplazamiento = clavesExistentes.size && !solapa
    ? Math.max(...(existentes || []).map(r => Number(r.orden) || 0)) + 1
    : 0;
  aGuardar.forEach(r => { r.orden += desplazamiento; r.actualizado_en = ahora; });
  if (!aGuardar.length) return 0;
  const { error } = await sb.from("pedido_dia").upsert(aGuardar, { onConflict: "fecha,clave" });
  throwIfError(error);
  return aGuardar.filter(r => r.bello > 0 || r.colores > 0).length;
}

// Si ya se importo el sugerido del dia (antes de existir esta seccion) pero el pedido
// esta vacio, lo arma desde ese sugerido para no tener que pegarlo otra vez. Solo trae
// productos con codigo; un nuevo "Importar sugerido" lo completa (ofertas y orden de la hoja).
async function sembrarPedidoDesdeSugerido() {
  const porClave = new Map();
  estado.filter(it => it.tieneSugerido && (it.sugeridoBello > 0 || it.sugeridoColores > 0)).forEach((it, idx) => {
    const codigo = String(it.codigo || "").trim();
    if (!codigo) return;
    const clave = "C:" + codigo;
    const previo = porClave.get(clave);
    if (previo) {
      previo.bello += it.sugeridoBello;
      previo.colores += it.sugeridoColores;
      return;
    }
    porClave.set(clave, {
      fecha: fechaTrabajo(), clave, orden: idx, codigo, nombre: it.nombre,
      unidad: it.unidad ? String(it.unidad).toLowerCase() : null,
      bello: it.sugeridoBello, colores: it.sugeridoColores, actualizado_en: new Date().toISOString(),
    });
  });
  if (!porClave.size) return false;
  const { error } = await sb.from("pedido_dia").upsert(Array.from(porClave.values()), { onConflict: "fecha,clave" });
  return !error;
}

async function marcarPedido(id, destino, estado, nota) {
  if (!puedeMarcarPedido()) { toast("Solo despacho puede marcar el pedido.", true); return; }
  const campoEstado = pedidoCampo(destino, "estado");
  const campoNota = pedidoCampo(destino, "nota");
  const fila = pedidoFilas.find(f => f.id === id);
  const anterior = fila ? { estado: fila[campoEstado], nota: fila[campoNota] } : null;
  if (fila) {
    fila[campoEstado] = estado;
    fila[campoNota] = nota || null;
    renderPedido();
  }
  pedidoEscribiendo++;
  try {
    const { error } = await sb.from("pedido_dia").update({
      [campoEstado]: estado, [campoNota]: nota || null, actualizado_en: new Date().toISOString(),
    }).eq("id", id);
    throwIfError(error);
  } catch (err) {
    if (fila && anterior) {
      fila[campoEstado] = anterior.estado;
      fila[campoNota] = anterior.nota;
      renderPedido();
    }
    toast(err.message || "No se pudo guardar la marca", true);
  } finally {
    pedidoEscribiendo--;
  }
}

function abrirNotaPedido(fila, destino, estado) {
  const nombreDestino = destino === "bello" ? "Bello" : "Colores";
  const esFalta = estado === "falta";
  abrirModal(`${esFalta ? "Falta" : "No hay"} · ${pedidoNombre(fila)} (${nombreDestino})`, `
    <div class="modal-body-grid">
      <label>${esFalta ? "¿Cuánto falta o qué pasó? (opcional)" : "¿Por qué no se pudo? (opcional)"}
        <input type="text" id="pedNota" placeholder="${esFalta ? "Ej: faltan 5" : "Ej: no se consigue"}">
      </label>
    </div>
  `, {
    textoConfirmar: "Guardar",
    onConfirm: () => {
      const nota = document.getElementById("pedNota").value.trim();
      cerrarModal();
      marcarPedido(fila.id, destino, estado, nota);
    },
  });
  const input = document.getElementById("pedNota");
  input.addEventListener("keydown", (ev) => { if (ev.key === "Enter") document.getElementById("modalConfirmar").click(); });
  input.focus();
}

function pedidoConteos(destino) {
  const c = { total: 0, pendiente: 0, despachado: 0, falta: 0, no_hay: 0 };
  pedidoFilas.forEach(f => {
    if (!(Number(f[destino]) > 0)) return;
    c.total++;
    c[f[pedidoCampo(destino, "estado")]]++;
  });
  return c;
}

function pedidoCardHtml(titulo, c) {
  const pct = (n) => (c.total ? (n / c.total) * 100 : 0);
  return `
    <div class="ped-card">
      <div class="ped-card-titulo">${titulo}<span>${c.despachado} de ${c.total} despachados</span></div>
      <div class="ped-barra">
        <i class="b-despachado" style="width:${pct(c.despachado)}%"></i>
        <i class="b-falta" style="width:${pct(c.falta)}%"></i>
        <i class="b-no_hay" style="width:${pct(c.no_hay)}%"></i>
      </div>
      <div class="ped-card-detalle">${c.pendiente} pendientes · ${c.falta} con falta · ${c.no_hay} sin existencia</div>
    </div>
  `;
}

function pedidoCeldaHtml(fila, destino) {
  const cantidad = Number(fila[destino]);
  if (!(cantidad > 0)) return `<td class="ped-celda"><span class="ped-vacio">—</span></td>`;
  const estado = fila[pedidoCampo(destino, "estado")];
  const nota = fila[pedidoCampo(destino, "nota")];
  const cantidadTxt = cantidad.toLocaleString("es-CO", { maximumFractionDigits: 2 });
  // Con permiso de marcar, el estado se ve en los botones y el color de la celda;
  // sin permiso, se muestra la etiqueta del estado.
  const control = puedeMarcarPedido()
    ? `<span class="ped-botones">${["despachado", "falta", "no_hay"].map(e =>
        `<button type="button" class="ped-btn${estado === e ? " activo" : ""}" data-id="${fila.id}" data-destino="${destino}" data-estado="${e}" title="${PEDIDO_ESTADOS[e]}" aria-label="${PEDIDO_ESTADOS[e]}">${PEDIDO_SIMBOLOS[e]}</button>`).join("")}</span>`
    : `<span class="ped-estado ped-estado-${estado}">${PEDIDO_ESTADOS[estado]}</span>`;
  return `<td class="ped-celda ped-${estado}"><div class="ped-linea"><span class="ped-cant">${cantidadTxt}${fila.unidad ? ` <small>${escapeHtml(fila.unidad)}</small>` : ""}</span>${control}${nota ? `<span class="ped-nota">${escapeHtml(nota)}</span>` : ""}</div></td>`;
}

function renderPedido() {
  const tbody = document.getElementById("tablaPedido");
  document.getElementById("pedidoHint").textContent = `Pedido del ${fechaExcel(fechaTrabajo())}`;
  if (pedidoError) {
    document.getElementById("pedidoResumen").innerHTML = "";
    document.getElementById("pedidoChips").innerHTML = "";
    tbody.innerHTML = `<tr class="empty-row"><td colspan="3">Esta sección todavía no está activada (falta crear la tabla en Supabase).</td></tr>`;
    return;
  }
  const conPedido = pedidoFilas.filter(f => Number(f.bello) > 0 || Number(f.colores) > 0);
  document.getElementById("pedidoResumen").innerHTML =
    pedidoCardHtml("Bello", pedidoConteos("bello")) + pedidoCardHtml("Colores", pedidoConteos("colores"));

  const filaTieneEstado = (f, estado) =>
    (Number(f.bello) > 0 && f.estado_bello === estado) || (Number(f.colores) > 0 && f.estado_colores === estado);
  const chips = [["", "Todos"], ["pendiente", "Pendientes"], ["despachado", "Despachados"], ["falta", "Con falta"], ["no_hay", "No hay"]];
  document.getElementById("pedidoChips").innerHTML = chips.map(([clave, texto]) => {
    const n = clave ? conPedido.filter(f => filaTieneEstado(f, clave)).length : conPedido.length;
    return `<button type="button" class="chip${pedidoFiltroEstado === clave ? " active" : ""}" data-estado="${clave}">${texto} (${n})</button>`;
  }).join("");

  const texto = normalizarNombreSugerido(document.getElementById("pedidoBuscar").value);
  const visibles = conPedido
    .filter(f => !pedidoFiltroEstado || filaTieneEstado(f, pedidoFiltroEstado))
    .filter(f => !texto || normalizarNombreSugerido(pedidoNombre(f)).includes(texto) || String(f.codigo || "").includes(texto))
    .sort((a, b) => pedidoNombre(a).localeCompare(pedidoNombre(b), "es", { sensitivity: "base", numeric: true }));

  document.getElementById("pedidoLeyenda").hidden = !puedeMarcarPedido();
  tbody.innerHTML = visibles.length
    ? visibles.map(f => `<tr><td class="ped-prod"><strong>${escapeHtml(pedidoNombre(f))}</strong>${f.codigo ? `<span class="ped-cod">${escapeHtml(f.codigo)}</span>` : ""}</td>${pedidoCeldaHtml(f, "bello")}${pedidoCeldaHtml(f, "colores")}</tr>`).join("")
    : `<tr class="empty-row"><td colspan="3">${conPedido.length
        ? "Ningún producto coincide con el filtro."
        : "No hay pedido cargado para esta fecha." + (puedeMarcarPedido() ? " Pégalo en Despacho → Importar sugerido." : " Pídele a despacho que lo cargue.")}</td></tr>`;
}

document.getElementById("pedidoChips").addEventListener("click", (e) => {
  const chip = e.target.closest(".chip");
  if (!chip) return;
  pedidoFiltroEstado = chip.dataset.estado;
  renderPedido();
});
// Buscador del pedido con ✕ para borrar rápido y volver a escribir.
const pedidoBuscarInput = document.getElementById("pedidoBuscar");
const pedidoBuscarX = document.getElementById("pedidoBuscarX");
function limpiarBuscarPedido() {
  pedidoBuscarInput.value = "";
  pedidoBuscarX.hidden = true;
  renderPedido();
  pedidoBuscarInput.focus({ preventScroll: true });
}
pedidoBuscarInput.addEventListener("input", () => {
  pedidoBuscarX.hidden = !pedidoBuscarInput.value;
  renderPedido();
});
pedidoBuscarInput.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && pedidoBuscarInput.value) limpiarBuscarPedido();
});
pedidoBuscarX.addEventListener("click", limpiarBuscarPedido);
document.getElementById("tablaPedido").addEventListener("click", (e) => {
  const btn = e.target.closest(".ped-btn");
  if (!btn) return;
  const { id, destino, estado } = btn.dataset;
  const fila = pedidoFilas.find(f => f.id === id);
  if (!fila) return;
  if (fila[pedidoCampo(destino, "estado")] === estado) { marcarPedido(id, destino, "pendiente", ""); return; }
  if (estado === "despachado") { marcarPedido(id, destino, estado, ""); return; }
  abrirNotaPedido(fila, destino, estado);
});

// Los demas companeros ven los cambios sin recargar: con el tiempo real activo
// llegan al instante; si no esta activo, se refresca solo cada 20 s mientras la
// pestana esta abierta.
setInterval(async () => {
  if (realtimeActivo || !rolActual() || document.hidden || pedidoEscribiendo > 0) return;
  if (!document.getElementById("tab-pedido").classList.contains("active")) return;
  if (!document.getElementById("modalOverlay").hidden) return;
  await cargarPedido();
  renderPedido();
}, 20000);

/* ==========================================================================
   RESUMEN (buscador de movimientos: no muestra datos hasta que se busca)
   ========================================================================== */

function detalleHistorial(m) {
  const p = productosPorId[m.productoId];
  const unidad = p ? p.unidad : "";
  if (m.tipo === "inventario") {
    return `Conteo: <strong>${fmt(m.valor, unidad)}</strong> <small style="color:var(--muted)">(${m.modo})</small>`;
  }
  return `Bello: ${fmt(m.bello, unidad)} · Colores: ${fmt(m.colores, unidad)} · Expres: ${fmt(m.puntosExpres, unidad)} · Total: <strong>${fmt(m.totalDespachado, unidad)}</strong> · Queda: ${fmt(m.queda, unidad)}`;
}

const RES_LIMITE = 300;
const RES_ACCION_CORRECCION = { editar: "Editado", sumar: "Sumado", eliminar: "Eliminado" };
let resItems = [];

function horaDeTimestamp(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  return isNaN(d) ? "" : d.toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit", hour12: false });
}

function actualizarFiltrosResumen() {
  const tipo = document.getElementById("resTipo").value;
  document.getElementById("resDestinoWrap").hidden = tipo !== "despacho";
  document.getElementById("resMotivoWrap").hidden = tipo !== "desperdicio";
}

function rangoRapidoResumen(clave) {
  const hoy = new Date();
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const desplazar = (dias) => { const d = new Date(hoy); d.setDate(d.getDate() + dias); return d; };
  if (clave === "hoy") return [iso(hoy), iso(hoy)];
  if (clave === "ayer") return [iso(desplazar(-1)), iso(desplazar(-1))];
  if (clave === "7") return [iso(desplazar(-6)), iso(hoy)];
  return [iso(new Date(hoy.getFullYear(), hoy.getMonth(), 1)), iso(hoy)];
}

// Busca en el servidor solo lo que pide el filtro (nada de traer todo el historial).
async function buscarMovimientosResumen() {
  const tipo = document.getElementById("resTipo").value;
  const desde = document.getElementById("resDesde").value;
  const hasta = document.getElementById("resHasta").value;
  const destino = document.getElementById("resDestino").value;
  const motivo = document.getElementById("resMotivo").value;
  const texto = document.getElementById("resTexto").value.trim().toLowerCase();
  if (desde && hasta && desde > hasta) throw new Error("La fecha \"Desde\" no puede ser posterior a \"Hasta\"");

  let ids = null;
  if (texto) {
    ids = productos.filter(p => p.codigo.toLowerCase().includes(texto) || p.nombre.toLowerCase().includes(texto)).map(p => p.id);
    if (!ids.length) return [];
  }
  const filtrarEnServidor = ids && ids.length <= 60;
  const filtrarProducto = (q) => (filtrarEnServidor ? q.in("producto_id", ids) : q);
  const base = (tabla) => {
    let q = sb.from(tabla).select("*");
    if (desde) q = q.gte("fecha", desde);
    if (hasta) q = q.lte("fecha", hasta);
    return filtrarProducto(q).order("creado_en", { ascending: false }).limit(filtrarEnServidor || !ids ? RES_LIMITE : 1000);
  };

  const tareas = [];
  if (!tipo || tipo === "ingreso") {
    tareas.push(base("inventarios").then(({ data, error }) => { throwIfError(error); return (data || []).map(mapInventario); }));
  }
  if (!tipo || tipo === "despacho") {
    let q = base("despachos");
    if (tipo === "despacho" && destino) q = q.gt(destino === "expres" ? "puntos_expres" : destino, 0);
    tareas.push(q.then(({ data, error }) => { throwIfError(error); return (data || []).map(mapDespacho); }));
  }
  if (!tipo || tipo === "desperdicio") {
    let q = base("diferencias");
    if (tipo === "desperdicio" && motivo) q = q.eq("motivo", motivo);
    tareas.push(q.then(({ data, error }) => { throwIfError(error); return (data || []).map(d => ({ ...mapDiferencia(d), tipo: "diferencia", hora: horaDeTimestamp(d.creado_en) })); }));
  }
  if (!tipo || tipo === "correccion") {
    tareas.push(base("correcciones").then(({ data, error }) => { throwIfError(error); return (data || []).map(c => ({ ...mapCorreccion(c), tipo: "correccion", accion: c.tipo, hora: horaDeTimestamp(c.creado_en) })); }));
  }
  let items = (await Promise.all(tareas)).flat();
  if (ids && !filtrarEnServidor) {
    const set = new Set(ids);
    items = items.filter(m => set.has(m.productoId));
  }
  items.sort((a, b) => (b.fecha + (b.creadoEn || "")).localeCompare(a.fecha + (a.creadoEn || "")));
  return items;
}

function resFilaHtml(m) {
  const p = productosPorId[m.productoId];
  const unidad = p ? p.unidad : "";
  const producto = p ? escapeHtml(p.codigo + " · " + p.nombre) : "(eliminado)";
  let etiqueta, detalle, notas, borrar = "";
  if (m.tipo === "inventario") {
    etiqueta = "Ingreso"; detalle = detalleHistorial(m); notas = m.notas;
    borrar = `<button class="btn-icon danger" data-del-res="inventario|${m.id}">✕</button>`;
  } else if (m.tipo === "despacho") {
    etiqueta = "Despacho"; detalle = detalleHistorial(m); notas = m.notas;
    borrar = `<button class="btn-icon danger" data-del-res="despacho|${m.id}">✕</button>`;
  } else if (m.tipo === "diferencia") {
    etiqueta = "Desperdicio / diferencia";
    detalle = `Esperado: ${fmt(m.valorEsperado, unidad)} · Real: ${fmt(m.valorReal, unidad)} · Diferencia: <strong>${m.diferencia > 0 ? "+" : ""}${fmt(m.diferencia, unidad)}</strong> · ${escapeHtml(m.motivo || "-")}`;
    notas = m.nota;
  } else {
    etiqueta = `Corrección (${RES_ACCION_CORRECCION[m.accion] || m.accion})`;
    detalle = `Antes: ${fmt(m.valorAnterior, unidad)} · Después: ${m.valorNuevo === null || m.valorNuevo === undefined ? "-" : fmt(m.valorNuevo, unidad)} · ${escapeHtml(m.motivo || "-")}`;
    notas = m.nota;
  }
  return `<tr><td>${m.fecha}</td><td>${m.hora || ""}</td><td>${etiqueta}</td><td>${producto}</td><td>${detalle}</td><td>${escapeHtml(notas || "-")}</td><td>${borrar}</td></tr>`;
}

async function ejecutarBusquedaResumen() {
  const info = document.getElementById("resInfo");
  info.textContent = "Buscando...";
  try {
    resItems = await buscarMovimientosResumen();
  } catch (err) {
    info.textContent = "No se pudo buscar.";
    toast(err.message || "No se pudo buscar", true);
    return;
  }
  const total = resItems.length;
  const visibles = resItems.slice(0, RES_LIMITE);
  document.getElementById("resTablaWrap").hidden = false;
  document.getElementById("resTabla").innerHTML = visibles.map(resFilaHtml).join("")
    || `<tr class="empty-row"><td colspan="7">Sin resultados con estos filtros.</td></tr>`;
  info.textContent = total > RES_LIMITE
    ? `Mostrando los ${RES_LIMITE} más recientes de ${total}. Afina los filtros para ver el resto.`
    : `${total} resultado(s).`;
}

document.getElementById("resMotivo").innerHTML =
  `<option value="">Todos</option>` + MOTIVOS.map(m => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join("");
document.getElementById("resTipo").addEventListener("change", actualizarFiltrosResumen);
document.getElementById("btnBuscarResumen").addEventListener("click", ejecutarBusquedaResumen);
["resTexto"].forEach(id => document.getElementById(id).addEventListener("keydown", (e) => { if (e.key === "Enter") ejecutarBusquedaResumen(); }));
document.getElementById("btnLimpiarResumen").addEventListener("click", () => {
  ["resDesde", "resHasta", "resTipo", "resDestino", "resMotivo", "resTexto"].forEach(id => { document.getElementById(id).value = ""; });
  actualizarFiltrosResumen();
  resItems = [];
  document.getElementById("resTablaWrap").hidden = true;
  document.getElementById("resTabla").innerHTML = "";
  document.getElementById("resInfo").textContent = "Elige los filtros y pulsa Buscar.";
});
document.getElementById("resRapidos").addEventListener("click", (e) => {
  const chip = e.target.closest(".chip");
  if (!chip) return;
  const [desde, hasta] = rangoRapidoResumen(chip.dataset.rapido);
  document.getElementById("resDesde").value = desde;
  document.getElementById("resHasta").value = hasta;
  ejecutarBusquedaResumen();
});
document.getElementById("resTabla").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-del-res]");
  if (!btn) return;
  const [tipoMov, id] = btn.dataset.delRes.split("|");
  if (tipoMov === "inventario") {
    await quitarInventario(id);
    await ejecutarBusquedaResumen();
    return;
  }
  if (!confirm("¿Eliminar este movimiento? Solo se puede si es el último registrado para ese producto.")) return;
  try {
    await eliminarDespachoCloud(id);
    toast("Movimiento eliminado");
    await refrescarTodo();
    await ejecutarBusquedaResumen();
  } catch (err) {
    toast(err.message || "No se pudo eliminar", true);
  }
});

/* ==========================================================================
   PRODUCTOS
   ========================================================================== */

document.getElementById("buscarProducto").addEventListener("input", renderTablaProductos);

function renderTablaProductos() {
  const texto = document.getElementById("buscarProducto").value.trim().toLowerCase();
  const tbody = document.getElementById("tablaProductos");
  let filas = productos.filter(p => !texto || p.codigo.toLowerCase().includes(texto) || p.nombre.toLowerCase().includes(texto));
  filas = filas.slice(0, 400);
  tbody.innerHTML = filas.map(p => `
    <tr>
      <td>${escapeHtml(p.codigo)}</td>
      <td>${escapeHtml(p.nombre)}</td>
      <td>${p.unidad}</td>
      <td>
        <button class="btn-icon" data-edit="${p.id}">Editar</button>
        <button class="btn-icon danger" data-del="${p.id}">Eliminar</button>
      </td>
    </tr>
  `).join("") || `<tr class="empty-row"><td colspan="4">Sin productos.</td></tr>`;

  tbody.querySelectorAll("[data-edit]").forEach(b => b.addEventListener("click", () => editarProducto(b.dataset.edit)));
  tbody.querySelectorAll("[data-del]").forEach(b => b.addEventListener("click", () => eliminarProducto(b.dataset.del)));
}

function editarProducto(id) {
  const p = productosPorId[id];
  if (!p) return;
  editandoProductoId = id;
  document.getElementById("prodId").value = id;
  document.getElementById("prodCodigo").value = p.codigo;
  document.getElementById("prodNombre").value = p.nombre;
  document.getElementById("prodUnidad").value = p.unidad;
  document.getElementById("formProductoTitulo").textContent = "Editar producto";
  document.getElementById("btnGuardarProducto").textContent = "Guardar cambios";
  document.getElementById("btnCancelarProducto").hidden = false;
  document.getElementById("tab-productos").scrollIntoView({ behavior: "smooth" });
}
document.getElementById("btnCancelarProducto").addEventListener("click", resetFormProducto);
function resetFormProducto() {
  editandoProductoId = null;
  document.getElementById("formProducto").reset();
  document.getElementById("prodId").value = "";
  document.getElementById("formProductoTitulo").textContent = "Nuevo producto";
  document.getElementById("btnGuardarProducto").textContent = "Guardar producto";
  document.getElementById("btnCancelarProducto").hidden = true;
}

document.getElementById("formProducto").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (esSoloLectura()) { toast("Estás en modo solo lectura, no puedes guardar productos.", true); return; }
  const cuerpo = {
    codigo: document.getElementById("prodCodigo").value.trim(),
    nombre: document.getElementById("prodNombre").value.trim(),
    unidad: document.getElementById("prodUnidad").value,
  };
  if (!cuerpo.codigo || !cuerpo.nombre) { toast("Completa código y nombre", true); return; }
  try {
    if (editandoProductoId) {
      const { error } = await sb.from("productos").update(cuerpo).eq("id", editandoProductoId);
      throwIfError(error);
      toast("Producto actualizado");
    } else {
      const { data: existentes, error: e0 } = await sb.from("productos").select("id").eq("codigo", cuerpo.codigo);
      throwIfError(e0);
      if (existentes && existentes.length > 0) { toast("Ya existe un producto con ese código", true); return; }
      const { error } = await sb.from("productos").insert(cuerpo);
      throwIfError(error);
      toast("Producto creado");
    }
    resetFormProducto();
    await refrescarTodo();
  } catch (err) {
    toast(err.message || "No se pudo guardar el producto", true);
  }
});

async function eliminarProducto(id) {
  if (esSoloLectura()) { toast("Estás en modo solo lectura, no puedes eliminar productos.", true); return; }
  const p = productosPorId[id];
  if (!p) return;
  if (!confirm(`¿Eliminar "${p.nombre}"? También se borrará su historial de inventario y despachos.`)) return;
  try {
    const { error } = await sb.from("productos").delete().eq("id", id);
    throwIfError(error);
    toast("Producto eliminado");
    await refrescarTodo();
  } catch (err) {
    toast(err.message || "No se pudo eliminar", true);
  }
}

/* ==========================================================================
   RESPALDO (descarga todo como JSON)
   ========================================================================== */

document.getElementById("btnBackup").addEventListener("click", async () => {
  try {
    // Completo, de a 1000 filas (inventarios ya pasa de 2000).
    const todas = (tabla, orden = "id") => traerTodas(() => sb.from(tabla).select("*").order(orden));
    const [prods, stock, invs, desps, difs, corrs] = await Promise.all([
      todas("productos"), todas("stock", "producto_id"), todas("inventarios"),
      todas("despachos"), todas("diferencias"), todas("correcciones"),
    ]);
    const payload = {
      productos: prods, stock, inventarios: invs,
      despachos: desps, diferencias: difs, correcciones: corrs,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "inventario_respaldo_" + todayISO() + ".json";
    a.click();
    URL.revokeObjectURL(url);
  } catch (err) {
    toast("No se pudo generar el respaldo", true);
  }
});

/* ==========================================================================
   CAJA MENOR (acceso exclusivo con la clave de Caja; ni la de edición total
   la ve). Efectivo del día con una BASE que queda en caja de un día a otro.
   - Movimientos: ENTRADAS (reposición, venta de contado, abonos…) y SALIDAS
     (gastos menores, fletes, pagos…), cada uno con categoría (cuenta PUC
     sugerida), tercero, soporte y consecutivo propio: RC-00001 (recibo de
     caja) / CE-00001 (comprobante de egreso). No se borran: se ANULAN con
     motivo (queda la huella para auditoría).
   - Saldo del día = saldo inicial + entradas − salidas. Nunca queda negativo.
   - CIERRE diario: arqueo por billetes y monedas → diferencia (sobrante o
     faltante, con justificación) → lo que QUEDA de base para el día
     siguiente y lo que se ENTREGA.
   - Los días se cierran en orden; un día cerrado no admite movimientos y
     solo se puede reabrir el último cierre (con motivo).
   - Usa la misma "Fecha de trabajo" del encabezado que el resto de la app.
   ========================================================================== */

const CJ_DENOM = { billetes: [100000, 50000, 20000, 10000, 5000, 2000], monedas: [1000, 500, 200, 100, 50] };
const CJ_SOPORTES = { factura: "Factura", recibo: "Recibo de caja menor", sin: "Sin soporte" };
const CJ_TIPO = { entrada: "Entrada", salida: "Salida" };

let cajaConfig = null;     // { fecha_inicio, monto_inicio, base, responsable } | null si no está configurada
let cajaCats = [];
let cajaMovs = [];
let cajaCierres = {};      // { [fecha]: fila de caja_cierres }
let cajaReaperturas = [];
let cajaError = "";
const CJ = { vista: "dia", tipo: "salida", editId: null, arqueo: {}, mes: "", desde: "", hasta: "" };

function cjMoney(n) {
  const v = Math.round(Number(n) || 0);
  return (v < 0 ? "-$" : "$") + Math.abs(v).toLocaleString("es-CO");
}
function cjAddDays(iso, n) {
  const d = new Date(iso + "T12:00:00");
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
// Lee un valor en pesos escrito por el usuario o ya formateado con puntos de
// miles ("es-CO", p. ej. "231.000"). OJO: el punto ahí es separador de miles,
// no decimal, así que no se puede usar Number() directo (eso convertía
// "231.000" en 231). Como la caja siempre maneja pesos enteros, se quita
// cualquier punto o coma y se toma todo como dígitos.
function cjNumTexto(v) {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const neg = s.trim().startsWith("-");
  const digitos = s.replace(/[^\d]/g, "");
  if (!digitos) return null;
  const n = Number(digitos);
  return isNaN(n) ? null : (neg ? -n : n);
}

/* ---------------------------- Cálculos ---------------------------- */
function cjNum(m) { return `${m.tipo === "entrada" ? "RC" : "CE"}-${String(m.numero).padStart(5, "0")}`; }
function cjCat(id) { return cajaCats.find(k => k.id === id); }
function cjSigno(m) { return m.tipo === "entrada" ? Number(m.valor) : -Number(m.valor); }
function cjFechasCierre() { return Object.keys(cajaCierres).sort(); }
function cjUltimoCierre() { const f = cjFechasCierre(); return f.length ? cajaCierres[f[f.length - 1]] : null; }
function cjMovsDia(f) {
  return cajaMovs.filter(m => m.fecha === f)
    .sort((a, b) => (a.hora || "").localeCompare(b.hora || "") || (a.creado_en || "").localeCompare(b.creado_en || ""));
}
function cjTotales(f) {
  let e = 0, s = 0;
  for (const m of cajaMovs) if (m.fecha === f && !m.anulado_en) { if (m.tipo === "entrada") e += Number(m.valor); else s += Number(m.valor); }
  return { e, s };
}
// Saldo con que abre el día f: lo que quedó en el último cierre anterior (o la
// base inicial si no hay ninguno) más los movimientos de los días sin cerrar
// que haya en medio.
function cjSaldoInicial(f) {
  if (!cajaConfig) return 0;
  let desde = cajaConfig.fecha_inicio, saldo = Number(cajaConfig.monto_inicio);
  const antes = cjFechasCierre().filter(d => d < f);
  if (antes.length) { const u = antes[antes.length - 1]; saldo = Number(cajaCierres[u].queda); desde = cjAddDays(u, 1); }
  for (const m of cajaMovs) if (!m.anulado_en && m.fecha >= desde && m.fecha < f) saldo += cjSigno(m);
  return saldo;
}
function cjResumen(f) {
  const ini = cjSaldoInicial(f), { e, s } = cjTotales(f);
  return { ini, e, s, saldo: ini + e - s };
}
// Días en que se puede registrar: después del último cierre, desde el inicio y hasta hoy.
function cjBloqueo(f) {
  const u = cjUltimoCierre();
  if (!cajaConfig) return "La caja aún no está configurada.";
  if (f < cajaConfig.fecha_inicio) return `La caja empezó el ${fechaExcel(cajaConfig.fecha_inicio)}.`;
  if (f > todayISO()) return "No se registran movimientos en fechas futuras.";
  if (cajaCierres[f]) return "Este día ya está cerrado.";
  if (u && f < u.fecha) return `Ya hay un cierre posterior (${fechaExcel(u.fecha)}): este día quedó bloqueado.`;
  return "";
}
// Días con movimientos que no se han cerrado (antes de f; por defecto antes de hoy).
function cjDiasSinCerrar(antesDe = todayISO()) {
  const u = cjUltimoCierre()?.fecha || "";
  return [...new Set(cajaMovs.filter(m => !m.anulado_en && m.fecha > u && m.fecha < antesDe).map(m => m.fecha))].sort();
}
function cjSiguienteNumero(tipo) {
  return cajaMovs.filter(m => m.tipo === tipo).reduce((mx, m) => Math.max(mx, Number(m.numero) || 0), 0) + 1;
}
function cjSiguienteCierre() {
  const nums = Object.values(cajaCierres).map(c => Number(c.numero) || 0);
  return (nums.length ? Math.max(...nums) : 0) + 1;
}

// Valor en letras (pesos colombianos) para los comprobantes impresos.
function cjEnLetras(n) {
  n = Math.round(Math.abs(n || 0));
  if (!n) return "CERO PESOS M/CTE";
  const U = ["", "UN", "DOS", "TRES", "CUATRO", "CINCO", "SEIS", "SIETE", "OCHO", "NUEVE", "DIEZ", "ONCE", "DOCE", "TRECE", "CATORCE", "QUINCE",
    "DIECISÉIS", "DIECISIETE", "DIECIOCHO", "DIECINUEVE", "VEINTE", "VEINTIÚN", "VEINTIDÓS", "VEINTITRÉS", "VEINTICUATRO", "VEINTICINCO",
    "VEINTISÉIS", "VEINTISIETE", "VEINTIOCHO", "VEINTINUEVE"];
  const D = ["", "", "", "TREINTA", "CUARENTA", "CINCUENTA", "SESENTA", "SETENTA", "OCHENTA", "NOVENTA"];
  const C = ["", "CIENTO", "DOSCIENTOS", "TRESCIENTOS", "CUATROCIENTOS", "QUINIENTOS", "SEISCIENTOS", "SETECIENTOS", "OCHOCIENTOS", "NOVECIENTOS"];
  const cien = x => {
    if (!x) return "";
    if (x === 100) return "CIEN";
    const r = x % 100;
    const dec = r < 30 ? U[r] : D[Math.floor(r / 10)] + (r % 10 ? " Y " + U[r % 10] : "");
    return [C[Math.floor(x / 100)], dec].filter(Boolean).join(" ");
  };
  const mm = Math.floor(n / 1e6), mil = Math.floor((n % 1e6) / 1000), resto = n % 1000;
  const p = [];
  if (mm) p.push(mm === 1 ? "UN MILLÓN" : cien(mm) + " MILLONES");
  if (mil) p.push(mil === 1 ? "MIL" : cien(mil) + " MIL");
  if (resto) p.push(cien(resto));
  return p.join(" ") + (mm && !mil && !resto ? " DE PESOS" : " PESOS") + " M/CTE";
}

/* ---------------------------- Carga de datos ---------------------------- */
async function cargarCaja() {
  try {
    const [{ data: cfgRows, error: e0 }, { data: cats, error: e1 }, { data: movs, error: e2 }, { data: cierres, error: e3 }, { data: reap, error: e4 }] = await Promise.all([
      sb.from("caja_config").select("*"),
      sb.from("caja_categorias").select("*").order("orden"),
      traerTodas(() => sb.from("caja_movimientos").select("*").order("id")).then(data => ({ data, error: null })),
      traerTodas(() => sb.from("caja_cierres").select("*").order("fecha")).then(data => ({ data, error: null })),
      sb.from("caja_reaperturas").select("*").order("creado_en", { ascending: false }),
    ]);
    const err = e0 || e1 || e2 || e3 || e4;
    if (err) throw new Error(err.message || "Error");
    cajaError = "";
    cajaConfig = (cfgRows && cfgRows[0]) || null;
    cajaCats = cats || [];
    cajaMovs = movs || [];
    cajaCierres = {};
    (cierres || []).forEach(c => { cajaCierres[c.fecha] = c; });
    cajaReaperturas = reap || [];
  } catch (err) {
    cajaError = "Esta sección todavía no está activada (falta crear las tablas en Supabase: migration_v11.sql).";
  }
}

/* ---------------------------- Render ---------------------------- */
function renderCaja() {
  document.querySelectorAll("#cjSeg .chip").forEach(b => b.classList.toggle("active", b.dataset.cjv === CJ.vista));
  const cont = document.getElementById("cjContenido");
  if (cajaError) { cont.innerHTML = `<div class="panel"><p class="hint">${escapeHtml(cajaError)}</p></div>`; return; }
  if (!cajaConfig && CJ.vista !== "ajustes") cont.innerHTML = cjSetupHTML();
  else if (CJ.vista === "cierres") cont.innerHTML = cjCierresHTML();
  else if (CJ.vista === "reporte") cont.innerHTML = cjReporteHTML();
  else if (CJ.vista === "ajustes") cont.innerHTML = cjAjustesHTML();
  else cont.innerHTML = cjDiaHTML();
}

/* ---------------------------- Configuración inicial ---------------------------- */
function cjSetupHTML() {
  return `<div class="panel">
    <div class="panel-title-row"><h3>Configurar la caja menor</h3></div>
    <p class="hint">Escribe con cuánto efectivo arranca la caja (la <b>base</b>) y desde qué día. Cada día se cierra con un arqueo; la base queda en caja para el día siguiente y el resto se entrega.</p>
    <form id="cjSetupForm" class="form-grid">
      <label>Base inicial (efectivo en caja)<input id="cjSetupMonto" inputmode="numeric" placeholder="$ 0" required></label>
      <label>Desde el día<input type="date" id="cjSetupFecha" value="${todayISO()}" max="${todayISO()}"></label>
      <label>Base que queda cada día<input id="cjSetupBase" inputmode="numeric" placeholder="Igual a la base inicial"></label>
      <div class="form-actions full"><button class="btn-primary">Empezar caja menor</button></div>
    </form>
  </div>`;
}

/* ---------------------------- Vista del día ---------------------------- */
function cjDiaHTML() {
  const f = fechaTrabajo(), r = cjResumen(f), cierre = cajaCierres[f], bloq = cjBloqueo(f);
  const pend = cjDiasSinCerrar(f);
  const movs = cjMovsDia(f);
  const nEntradas = movs.filter(m => !m.anulado_en && m.tipo === "entrada").length;
  const nSalidas = movs.filter(m => !m.anulado_en && m.tipo === "salida").length;
  const aviso = pend.length
    ? `<div class="alerta-box">⚠ ${pend.length === 1 ? `El <b>${fechaExcel(pend[0])}</b> no se ha cerrado` : `Hay <b>${pend.length}</b> días sin cerrar (${pend.map(fechaExcel).join(", ")})`}. Los días se cierran en orden.<br>
        <button type="button" class="btn-ghost" data-cjir="${pend[0]}" style="margin-top:6px">Ir a cerrar el ${fechaExcel(pend[0])}</button></div>`
    : "";
  return `
    <div class="kpi-grid">
      <div class="kpi-card kpi-blue"><span class="kpi-label">Saldo inicial · ${fechaExcel(f)}</span><span class="kpi-value">${cjMoney(r.ini)}</span><span class="kpi-sub">${cjInicioTxt(f)}</span></div>
      <div class="kpi-card kpi-green"><span class="kpi-label">+ Entradas</span><span class="kpi-value">${cjMoney(r.e)}</span><span class="kpi-sub">${nEntradas} movimiento(s)</span></div>
      <div class="kpi-card kpi-danger"><span class="kpi-label">− Salidas</span><span class="kpi-value">${cjMoney(r.s)}</span><span class="kpi-sub">${nSalidas} movimiento(s)</span></div>
      <div class="kpi-card kpi-gold"><span class="kpi-label">${cierre ? "Contado al cierre" : "= Debe haber en caja"}</span><span class="kpi-value">${cjMoney(cierre ? cierre.contado : r.saldo)}</span><span class="kpi-sub">${cierre ? `Cierre N° ${cierre.numero} · queda ${cjMoney(cierre.queda)}` : "Según movimientos"}</span></div>
    </div>
    ${aviso}
    <div class="panel">
      <div class="panel-title-row"><h3>Movimientos del ${fechaExcel(f)}</h3><span class="badge ${cierre ? "badge-off" : bloq ? "badge-warn" : "badge-ok"}">${cierre ? "🔒 Cerrado" : bloq ? "Bloqueado" : "Caja abierta"}</span></div>
      ${cjFormHTML(f, bloq)}
      ${cjTablaMovsHTML(f, movs, r, cierre)}
    </div>
    <div class="panel">${cjCierreHTML(f, r, cierre, bloq, pend)}</div>`;
}
function cjInicioTxt(f) {
  const antes = cjFechasCierre().filter(d => d < f);
  if (antes.length) return `quedó del cierre del ${fechaExcel(antes[antes.length - 1])}`;
  return f === cajaConfig.fecha_inicio ? "base inicial" : "desde la base inicial";
}
function cjFormHTML(f, bloq) {
  const ed = CJ.editId && cajaMovs.find(m => m.id === CJ.editId);
  const tipo = ed ? ed.tipo : CJ.tipo;
  if (bloq && !ed) return `<div class="alerta-box">🔒 ${escapeHtml(bloq)}${cajaCierres[f] ? " Para corregir, reabre el cierre (más abajo)." : ""}</div>`;
  const cats = cajaCats.filter(k => k.tipo === tipo);
  const terceros = [...new Set(cajaMovs.map(m => m.tercero).filter(Boolean))].sort((a, b) => a.localeCompare(b, "es"));
  return `<form id="cjForm" class="form-grid" autocomplete="off" style="margin-bottom:16px">
    <div class="form-actions full" style="justify-content:space-between">
      <b>${ed ? `Editando ${cjNum(ed)}` : "Registrar movimiento"}</b>
      <span class="filtro-chip-row" style="margin:0">
        <button type="button" class="chip${tipo === "salida" ? " active" : ""}" data-cjtipo="salida"${ed ? " disabled" : ""}>− Salida</button>
        <button type="button" class="chip${tipo === "entrada" ? " active" : ""}" data-cjtipo="entrada"${ed ? " disabled" : ""}>+ Entrada</button>
      </span>
    </div>
    <label>Categoría<select id="cjCat">${cats.map(k => `<option value="${k.id}"${ed?.categoria_id === k.id ? " selected" : ""}>${escapeHtml(k.nombre)}</option>`).join("")}</select></label>
    <label class="full">Concepto / detalle<input id="cjConcepto" value="${escapeHtml(ed?.concepto || "")}" placeholder="${tipo === "salida" ? "¿En qué se gastó?" : "¿De dónde entra el dinero?"}" required></label>
    <label>${tipo === "salida" ? "Pagado a" : "Recibido de"}<input id="cjTercero" list="cjTerceros" value="${escapeHtml(ed?.tercero || "")}" placeholder="Nombre"></label>
    <datalist id="cjTerceros">${terceros.map(t => `<option value="${escapeHtml(t)}">`).join("")}</datalist>
    <label>NIT / C.C.<input id="cjNit" value="${escapeHtml(ed?.nit || "")}" placeholder="Opcional"></label>
    <label>Soporte<select id="cjSoporte">${Object.entries(CJ_SOPORTES).map(([k, v]) => `<option value="${k}"${(ed?.soporte || "recibo") === k ? " selected" : ""}>${v}</option>`).join("")}</select></label>
    <label>N° factura / soporte<input id="cjSoporteN" value="${escapeHtml(ed?.soporte_n || "")}" placeholder="Opcional"></label>
    <label>Valor<input id="cjValor" inputmode="numeric" value="${ed ? Math.round(ed.valor).toLocaleString("es-CO") : ""}" placeholder="$ 0" required></label>
    <div class="form-actions full">
      <button class="btn-primary">${ed ? "Guardar cambios" : tipo === "salida" ? "Registrar salida" : "Registrar entrada"}</button>
      ${ed ? `<button type="button" class="btn-ghost" id="cjCancelar">Cancelar</button>` : ""}
      <span class="hint">El saldo nunca queda negativo</span>
    </div>
  </form>`;
}
function cjTablaMovsHTML(f, movs, r, cierre) {
  let saldo = r.ini;
  const filas = movs.map(m => {
    if (!m.anulado_en) saldo += cjSigno(m);
    const k = cjCat(m.categoria_id);
    return `<tr class="${m.anulado_en ? "cj-anulado" : ""}">
      <td class="cod">${cjNum(m)}</td>
      <td>${escapeHtml(m.hora || "")}</td>
      <td><b>${escapeHtml(m.concepto)}</b><div class="hint">${escapeHtml(k?.nombre || "—")}${k?.cuenta ? " · " + escapeHtml(k.cuenta) : ""}${m.anulado_en ? ` · <span class="cj-anulado-txt">Anulado: ${escapeHtml(m.anulado_motivo || "")}</span>` : ""}</div></td>
      <td>${escapeHtml(m.tercero || "—")}${m.nit ? `<div class="hint">${escapeHtml(m.nit)}</div>` : ""}</td>
      <td>${m.soporte === "sin" ? "Sin soporte" : `${escapeHtml(CJ_SOPORTES[m.soporte] || "")}${m.soporte_n ? " " + escapeHtml(m.soporte_n) : ""}`}</td>
      <td class="num cj-e">${m.tipo === "entrada" ? cjMoney(m.valor) : ""}</td>
      <td class="num cj-s">${m.tipo === "salida" ? cjMoney(m.valor) : ""}</td>
      <td class="num">${m.anulado_en ? "" : `<b>${cjMoney(saldo)}</b>`}</td>
      <td class="cj-acc">
        <button type="button" class="btn-icon" data-cjprint="${m.id}" title="Imprimir">🖨</button>
        ${!cierre && !m.anulado_en ? `<button type="button" class="btn-icon" data-cjedit="${m.id}" title="Corregir">✎</button><button type="button" class="btn-icon danger" data-cjanular="${m.id}" title="Anular">⊘</button>` : ""}
      </td>
    </tr>`;
  }).join("");
  return `<div class="table-wrap"><table class="cj-tabla">
    <thead><tr><th>N°</th><th>Hora</th><th>Concepto</th><th>Tercero</th><th>Soporte</th><th class="num">Entrada</th><th class="num">Salida</th><th class="num">Saldo</th><th></th></tr></thead>
    <tbody>
      <tr class="cj-fila-tot"><td colspan="7">Saldo inicial</td><td class="num"><b>${cjMoney(r.ini)}</b></td><td></td></tr>
      ${filas || `<tr class="empty-row"><td colspan="9">Sin movimientos este día.</td></tr>`}
      ${cierre ? `
        <tr class="cj-fila-tot"><td colspan="7">Contado en el arqueo${cierre.diferencia ? ` · ${Number(cierre.diferencia) < 0 ? "faltante" : "sobrante"} ${cjMoney(Math.abs(cierre.diferencia))}` : ""}</td><td class="num"><b>${cjMoney(cierre.contado)}</b></td><td></td></tr>
        <tr><td colspan="6">Entrega al cierre</td><td class="num cj-s">${cjMoney(cierre.entrega)}</td><td></td><td></td></tr>
        <tr class="cj-fila-tot"><td colspan="7">Queda en caja para el día siguiente</td><td class="num"><b>${cjMoney(cierre.queda)}</b></td><td></td></tr>` : ""}
    </tbody></table></div>`;
}

/* ---------------------------- Cierre y arqueo ---------------------------- */
function cjArqueo(f) { return (CJ.arqueo[f] ||= { den: {}, queda: "", resp: cajaConfig?.responsable || "", nota: "" }); }
function cjContado(a) { return [...CJ_DENOM.billetes, ...CJ_DENOM.monedas].reduce((s, d) => s + d * (parseInt(a.den[d]) || 0), 0); }
function cjCierreHTML(f, r, cierre, bloq, pend) {
  if (cierre) {
    const ultimo = cjUltimoCierre()?.fecha === f;
    return `<div class="panel-title-row"><h3>🔒 Cierre N° ${cierre.numero}</h3><span class="hint">${new Date(cierre.creado_en).toLocaleString("es-CO", { dateStyle: "short", timeStyle: "short" })}</span></div>
      ${cjCuadroHTML(cierre)}
      ${cierre.nota ? `<p class="hint"><b>Observación:</b> ${escapeHtml(cierre.nota)}</p>` : ""}
      <p class="hint">Responsable: <b>${escapeHtml(cierre.responsable || "—")}</b></p>
      <div class="form-actions">
        <button type="button" class="btn-primary" data-cjprintcierre="${f}">🖨 Imprimir cierre</button>
        ${ultimo ? `<button type="button" class="btn-ghost" data-cjreabrir="${f}">Reabrir</button>` : `<span class="hint">Solo se puede reabrir el último cierre.</span>`}
      </div>`;
  }
  if (bloq) return `<div class="panel-title-row"><h3>Cierre de caja</h3></div><p class="hint">${escapeHtml(bloq)}</p>`;
  if (pend.length) return `<div class="panel-title-row"><h3>Cierre del ${fechaExcel(f)}</h3></div><p class="hint">Primero cierra el ${fechaExcel(pend[0])}: los días se cierran en orden para que la base de cada día cuadre.</p><button type="button" class="btn-ghost" data-cjir="${pend[0]}">Ir al ${fechaExcel(pend[0])}</button>`;
  const a = cjArqueo(f), contado = cjContado(a), dif = contado - r.saldo;
  const base = cajaConfig.base ?? cajaConfig.monto_inicio;
  const queda = a.queda === "" ? Math.min(base, contado) : (cjNumTexto(a.queda) || 0);
  const fila = (d) => `<tr><td>${cjMoney(d)}</td><td><input class="cj-den" data-cjden="${d}" inputmode="numeric" value="${escapeHtml(a.den[d] ?? "")}" placeholder="0"></td><td class="num" data-cjsub="${d}">${(parseInt(a.den[d]) || 0) ? cjMoney(d * parseInt(a.den[d])) : ""}</td></tr>`;
  return `<div class="panel-title-row"><h3>Cierre del ${fechaExcel(f)}</h3><span class="hint">Arqueo: cuenta el efectivo</span></div>
    <div class="table-wrap"><table class="cj-arqueo">
      <thead><tr><th>Billetes</th><th>Cantidad</th><th class="num">Subtotal</th></tr></thead>
      <tbody>${CJ_DENOM.billetes.map(fila).join("")}</tbody>
      <thead><tr><th>Monedas</th><th></th><th></th></tr></thead>
      <tbody>${CJ_DENOM.monedas.map(fila).join("")}</tbody>
    </table></div>
    <div id="cjCuadro">${cjCuadroHTML({ inicial: r.ini, entradas: r.e, salidas: r.s, esperado: r.saldo, contado, diferencia: dif, entrega: contado - queda, queda })}</div>
    <div class="form-grid" style="margin-top:10px">
      <label>Queda de base para el día siguiente<input id="cjQueda" inputmode="numeric" value="${a.queda === "" ? "" : escapeHtml(a.queda)}" placeholder="${cjMoney(Math.min(base, contado))} (base ${cjMoney(base)})"></label>
      <label>Responsable de caja<input id="cjResp" value="${escapeHtml(a.resp)}" placeholder="Quién entrega la caja"></label>
      <label class="full">Observaciones <span class="hint" id="cjNotaReq">${Math.abs(dif) >= 1 ? "(obligatorio: explica la diferencia)" : "(opcional)"}</span><input id="cjNota" value="${escapeHtml(a.nota)}" placeholder="Ej.: faltante por vueltas mal dadas"></label>
    </div>
    <div class="form-actions"><button type="button" class="btn-primary" id="cjCerrar">🔒 Cerrar caja del ${fechaExcel(f)}</button></div>`;
}
function cjCuadroHTML(x) {
  const dif = Number(x.diferencia), base = cajaConfig.base ?? cajaConfig.monto_inicio ?? 0;
  const falta = x.queda < base ? base - x.queda : 0;
  return `<div class="cj-cuadro">
    <div><span>Saldo inicial</span><b>${cjMoney(x.inicial)}</b></div>
    <div><span>+ Entradas</span><b class="cj-e">${cjMoney(x.entradas)}</b></div>
    <div><span>− Salidas</span><b class="cj-s">${cjMoney(x.salidas)}</b></div>
    <div class="cj-tot"><span>= Debe haber</span><b>${cjMoney(x.esperado)}</b></div>
    <div class="cj-tot"><span>Contado</span><b>${cjMoney(x.contado)}</b></div>
    <div class="cj-dif ${Math.abs(dif) < 1 ? "ok" : dif < 0 ? "falta" : "sobra"}"><span>${Math.abs(dif) < 1 ? "Diferencia" : dif < 0 ? "Faltante" : "Sobrante"}</span><b>${Math.abs(dif) < 1 ? "✓ Cuadra" : cjMoney(Math.abs(dif))}</b></div>
    <div><span>Entrega (se retira)</span><b>${cjMoney(x.entrega)}</b></div>
    <div class="cj-tot"><span>Queda en caja</span><b>${cjMoney(x.queda)}</b></div>
    ${falta ? `<div class="alerta-box">Faltan ${cjMoney(falta)} para completar la base de ${cjMoney(base)}: registra una <b>reposición de caja</b>.</div>` : ""}
  </div>`;
}
// Repinta solo el cuadro del arqueo (sin perder el foco de las casillas).
function cjActualizarCuadro() {
  const f = fechaTrabajo(), r = cjResumen(f), a = cjArqueo(f), contado = cjContado(a);
  const base = cajaConfig.base ?? cajaConfig.monto_inicio;
  const queda = a.queda === "" ? Math.min(base, contado) : (cjNumTexto(a.queda) || 0);
  document.getElementById("cjCuadro").innerHTML = cjCuadroHTML({ inicial: r.ini, entradas: r.e, salidas: r.s, esperado: r.saldo, contado, diferencia: contado - r.saldo, entrega: contado - queda, queda });
  document.querySelectorAll("[data-cjsub]").forEach(td => { const d = +td.dataset.cjsub, q = parseInt(a.den[d]) || 0; td.textContent = q ? cjMoney(d * q) : ""; });
  document.getElementById("cjQueda").placeholder = `${cjMoney(Math.min(base, contado))} (base ${cjMoney(base)})`;
  document.getElementById("cjNotaReq").textContent = Math.abs(contado - r.saldo) >= 1 ? "(obligatorio: explica la diferencia)" : "(opcional)";
}
async function cjCerrarDia() {
  const f = fechaTrabajo(), r = cjResumen(f), a = cjArqueo(f), contado = cjContado(a), dif = contado - r.saldo;
  const bloq = cjBloqueo(f);
  if (bloq) { toast(bloq, true); return; }
  if (cjDiasSinCerrar(f).length) { toast("Primero cierra los días anteriores.", true); return; }
  const base = cajaConfig.base ?? cajaConfig.monto_inicio;
  const queda = a.queda === "" ? Math.min(base, contado) : cjNumTexto(a.queda);
  if (queda == null || queda < 0) { toast("Revisa lo que queda de base.", true); document.getElementById("cjQueda").focus(); return; }
  if (queda > contado) { toast(`No puede quedar más de lo contado (${cjMoney(contado)}).`, true); document.getElementById("cjQueda").focus(); return; }
  if (Math.abs(dif) >= 1 && !a.nota.trim()) { toast(`Hay un ${dif < 0 ? "faltante" : "sobrante"} de ${cjMoney(Math.abs(dif))}: escribe la observación.`, true); document.getElementById("cjNota").focus(); return; }
  if (!a.resp.trim()) { toast("Escribe el responsable de caja.", true); document.getElementById("cjResp").focus(); return; }
  const msg = `¿Cerrar la caja del ${fechaExcel(f)}?\n\nDebe haber: ${cjMoney(r.saldo)}\nContado: ${cjMoney(contado)}\n${Math.abs(dif) >= 1 ? (dif < 0 ? "Faltante" : "Sobrante") + ": " + cjMoney(Math.abs(dif)) + "\n" : ""}Se entrega: ${cjMoney(contado - queda)}\nQueda en caja: ${cjMoney(queda)}\n\nDespués del cierre este día no admite movimientos (se puede reabrir si es el último cierre).`;
  if (!confirm(msg)) return;
  const cierre = {
    fecha: f, numero: cjSiguienteCierre(), inicial: r.ini, entradas: r.e, salidas: r.s, esperado: r.saldo,
    arqueo: Object.fromEntries(Object.entries(a.den).filter(([, q]) => parseInt(q) > 0).map(([d, q]) => [d, parseInt(q)])),
    contado, diferencia: dif, queda, entrega: contado - queda, responsable: a.resp.trim(), nota: a.nota.trim(),
  };
  try {
    const { error } = await sb.from("caja_cierres").insert(cierre);
    throwIfError(error);
    await sb.from("caja_config").update({ responsable: cierre.responsable, actualizado_en: new Date().toISOString() }).eq("id", true);
    delete CJ.arqueo[f];
    toast(`🔒 Caja del ${fechaExcel(f)} cerrada · queda ${cjMoney(queda)}${cierre.entrega ? " · entrega " + cjMoney(cierre.entrega) : ""}`);
    await cargarCaja();
    renderCaja();
  } catch (err) {
    toast(err.message || "No se pudo cerrar la caja", true);
  }
}
function cjReabrir(f) {
  const c = cajaCierres[f];
  if (!c || cjUltimoCierre()?.fecha !== f) { toast("Solo se puede reabrir el último cierre.", true); return; }
  abrirModal(`¿Reabrir la caja del ${fechaExcel(f)}?`, `
    <div class="modal-body-grid">
      <div class="alerta-box">El cierre N° ${c.numero} se anula y el día vuelve a admitir movimientos. Queda registrado.</div>
      <label>Motivo<input type="text" id="cjMotivoReabrir" placeholder="¿Por qué se reabre?"></label>
    </div>
  `, {
    textoConfirmar: "Sí, reabrir",
    onConfirm: async () => {
      const motivo = document.getElementById("cjMotivoReabrir").value.trim();
      if (!motivo) { toast("Escribe el motivo para reabrir.", true); return; }
      try {
        await sb.from("caja_reaperturas").insert({ fecha: f, motivo, cierre_anterior: c });
        const { error } = await sb.from("caja_cierres").delete().eq("fecha", f);
        throwIfError(error);
        cerrarModal();
        CJ.arqueo[f] = { den: Object.fromEntries(Object.entries(c.arqueo || {}).map(([d, q]) => [d, String(q)])), queda: String(c.queda), resp: c.responsable || "", nota: c.nota || "" };
        toast(`Caja del ${fechaExcel(f)} reabierta`);
        await cargarCaja();
        renderCaja();
      } catch (err) {
        toast(err.message || "No se pudo reabrir", true);
      }
    },
  });
  document.getElementById("cjMotivoReabrir").focus();
}

/* ---------------------------- Registrar / corregir / anular ---------------------------- */
async function cjGuardarMov() {
  const f = fechaTrabajo();
  const ed = CJ.editId && cajaMovs.find(m => m.id === CJ.editId);
  const bloq = cjBloqueo(ed ? ed.fecha : f);
  if (bloq) { toast(bloq, true); return; }
  const tipo = ed ? ed.tipo : CJ.tipo;
  const valor = Math.round(cjNumTexto(document.getElementById("cjValor").value) || 0);
  const concepto = document.getElementById("cjConcepto").value.trim();
  if (!concepto) { toast("Escribe el concepto.", true); document.getElementById("cjConcepto").focus(); return; }
  if (!(valor > 0)) { toast("Escribe un valor mayor a cero.", true); document.getElementById("cjValor").focus(); return; }
  const saldoSin = cjResumen(f).saldo - (ed && !ed.anulado_en ? cjSigno(ed) : 0);
  if (tipo === "salida" && valor > saldoSin) {
    toast(`No hay suficiente efectivo: en caja hay ${cjMoney(saldoSin)}. Registra primero una reposición.`, true);
    document.getElementById("cjValor").focus(); return;
  }
  const datos = {
    categoria_id: document.getElementById("cjCat").value || null,
    concepto,
    tercero: document.getElementById("cjTercero").value.trim() || null,
    nit: document.getElementById("cjNit").value.trim() || null,
    soporte: document.getElementById("cjSoporte").value,
    soporte_n: document.getElementById("cjSoporteN").value.trim() || null,
    valor, actualizado_en: new Date().toISOString(),
  };
  try {
    if (ed) {
      const { error } = await sb.from("caja_movimientos").update(datos).eq("id", ed.id);
      throwIfError(error);
      CJ.editId = null;
      toast(`${cjNum(ed)} corregido`);
    } else {
      const numero = cjSiguienteNumero(tipo);
      const { error } = await sb.from("caja_movimientos").insert({ ...datos, tipo, fecha: f, hora: horaActual(), numero });
      throwIfError(error);
      toast(`${tipo === "entrada" ? "RC" : "CE"}-${String(numero).padStart(5, "0")} · ${tipo === "entrada" ? "entrada" : "salida"} de ${cjMoney(valor)} registrada`);
    }
    await cargarCaja();
    renderCaja();
    setTimeout(() => document.getElementById("cjConcepto")?.focus(), 30);
  } catch (err) {
    toast(err.message || "No se pudo guardar el movimiento", true);
  }
}
function cjAnular(m) {
  abrirModal(`¿Anular ${cjNum(m)}?`, `
    <div class="modal-body-grid">
      <div class="hint">${escapeHtml(m.concepto)} · ${cjMoney(m.valor)}</div>
      <div class="alerta-box">No se borra: queda anulado con el motivo y deja de sumar en la caja.</div>
      <label>Motivo<input type="text" id="cjMotivoAnular" placeholder="¿Por qué se anula?"></label>
    </div>
  `, {
    textoConfirmar: "Sí, anular",
    onConfirm: async () => {
      const motivo = document.getElementById("cjMotivoAnular").value.trim();
      if (!motivo) { toast("Escribe el motivo de la anulación.", true); return; }
      if (m.tipo === "entrada" && cjResumen(m.fecha).saldo - Number(m.valor) < 0) { toast("No se puede anular: la caja quedaría en negativo.", true); return; }
      try {
        const { error } = await sb.from("caja_movimientos").update({ anulado_motivo: motivo, anulado_en: new Date().toISOString() }).eq("id", m.id);
        throwIfError(error);
        cerrarModal();
        toast(`${cjNum(m)} anulado`);
        await cargarCaja();
        renderCaja();
      } catch (err) {
        toast(err.message || "No se pudo anular", true);
      }
    },
  });
  document.getElementById("cjMotivoAnular").focus();
}

/* ---------------------------- Cierres (historial) ---------------------------- */
function cjCierresHTML() {
  const mes = CJ.mes || todayISO().slice(0, 7);
  const list = cjFechasCierre().filter(f => f.startsWith(mes)).reverse().map(f => cajaCierres[f]);
  const sum = (k) => list.reduce((s, c) => s + Number(c[k] || 0), 0);
  const reap = cajaReaperturas.filter(x => x.fecha.startsWith(mes));
  return `<div class="panel">
    <div class="filtros-bar">
      <label class="fecha-label">Mes<input type="month" id="cjMes" value="${mes}"></label>
      <span class="hint" style="align-self:center">${list.length} cierre(s)</span>
      <button type="button" class="btn-ghost" id="cjCierresCSV" style="margin-left:auto">Descargar CSV</button>
    </div>
    <div class="table-wrap"><table class="cj-tabla">
      <thead><tr><th>N°</th><th>Fecha</th><th class="num">Inicial</th><th class="num">Entradas</th><th class="num">Salidas</th><th class="num">Debe haber</th><th class="num">Contado</th><th class="num">Diferencia</th><th class="num">Entregado</th><th class="num">Quedó</th><th>Responsable</th><th></th></tr></thead>
      <tbody>${list.map(c => `<tr class="cj-fila-click" data-cjir="${c.fecha}">
        <td class="cod">${c.numero}</td><td>${fechaExcel(c.fecha)}</td>
        <td class="num">${cjMoney(c.inicial)}</td><td class="num cj-e">${cjMoney(c.entradas)}</td><td class="num cj-s">${cjMoney(c.salidas)}</td>
        <td class="num">${cjMoney(c.esperado)}</td><td class="num"><b>${cjMoney(c.contado)}</b></td>
        <td class="num ${Math.abs(c.diferencia) < 1 ? "" : c.diferencia < 0 ? "cj-s" : "cj-e"}" title="${escapeHtml(c.nota || "")}">${Math.abs(c.diferencia) < 1 ? "✓" : (c.diferencia < 0 ? "−" : "+") + cjMoney(Math.abs(c.diferencia))}</td>
        <td class="num">${cjMoney(c.entrega)}</td><td class="num">${cjMoney(c.queda)}</td><td>${escapeHtml(c.responsable || "")}</td>
        <td><button type="button" class="btn-icon" data-cjprintcierre="${c.fecha}" title="Imprimir cierre">🖨</button></td>
      </tr>`).join("") || `<tr class="empty-row"><td colspan="12">No hay cierres en este mes.</td></tr>`}</tbody>
    </table></div>
    ${list.length ? `<p class="hint">Totales del mes: entradas ${cjMoney(sum("entradas"))} · salidas ${cjMoney(sum("salidas"))} · entregado ${cjMoney(sum("entrega"))}</p>` : ""}
    ${reap.length ? `<p class="hint"><b>Reaperturas:</b> ${reap.map(x => `${fechaExcel(x.fecha)} (${new Date(x.creado_en).toLocaleString("es-CO", { dateStyle: "short", timeStyle: "short" })}): ${escapeHtml(x.motivo)}`).join(" · ")}</p>` : ""}
  </div>`;
}

/* ---------------------------- Reporte por cuenta (legalización) ---------------------------- */
function cjRango() {
  const hoy = todayISO();
  return { desde: CJ.desde || hoy.slice(0, 8) + "01", hasta: CJ.hasta || hoy };
}
function cjReporteDatos() {
  const { desde, hasta } = cjRango();
  const movs = cajaMovs.filter(m => !m.anulado_en && m.fecha >= desde && m.fecha <= hasta)
    .sort((a, b) => (a.fecha + (a.hora || "")).localeCompare(b.fecha + (b.hora || "")));
  const grupos = (tipo) => {
    const g = new Map();
    for (const m of movs.filter(x => x.tipo === tipo)) {
      const k = cjCat(m.categoria_id) || { id: m.categoria_id, nombre: "—", cuenta: "" };
      const x = g.get(k.id) || { k, n: 0, total: 0, sinSoporte: 0 };
      x.n++; x.total += Number(m.valor); if (m.soporte === "sin") x.sinSoporte += Number(m.valor);
      g.set(k.id, x);
    }
    return [...g.values()].sort((a, b) => b.total - a.total);
  };
  const cierres = cjFechasCierre().filter(f => f >= desde && f <= hasta).map(f => cajaCierres[f]);
  return { desde, hasta, movs, sal: grupos("salida"), ent: grupos("entrada"), cierres };
}
function cjReporteHTML() {
  const d = cjReporteDatos();
  const tot = (l) => l.reduce((s, x) => s + x.total, 0);
  const tabla = (titulo, l, cls) => `<p class="hint"><b>${titulo}</b> · ${cjMoney(tot(l))}</p>
    <div class="table-wrap"><table class="cj-tabla"><thead><tr><th>Cuenta</th><th>Categoría</th><th class="num">Mov.</th><th class="num">Sin soporte</th><th class="num">Total</th></tr></thead>
    <tbody>${l.map(x => `<tr><td class="cod">${escapeHtml(x.k.cuenta || "")}</td><td>${escapeHtml(x.k.nombre)}</td><td class="num">${x.n}</td><td class="num">${x.sinSoporte ? cjMoney(x.sinSoporte) : ""}</td><td class="num ${cls}"><b>${cjMoney(x.total)}</b></td></tr>`).join("") || `<tr class="empty-row"><td colspan="5">Nada en este rango.</td></tr>`}</tbody></table></div>`;
  const sinSop = d.movs.filter(m => m.tipo === "salida" && m.soporte === "sin").reduce((s, m) => s + Number(m.valor), 0);
  const dif = d.cierres.reduce((s, c) => s + Number(c.diferencia), 0);
  return `<div class="panel">
    <div class="filtros-bar">
      <label class="fecha-label">Desde<input type="date" id="cjDesde" value="${d.desde}"></label>
      <label class="fecha-label">Hasta<input type="date" id="cjHasta" value="${d.hasta}"></label>
      <button type="button" class="btn-ghost" id="cjRepCSV" style="margin-left:auto">Descargar detalle CSV</button>
      <button type="button" class="btn-primary" id="cjRepPrint">🖨 Imprimir legalización</button>
    </div>
    <div class="kpi-grid">
      <div class="kpi-card kpi-danger"><span class="kpi-label">Gastos y salidas</span><span class="kpi-value">${cjMoney(tot(d.sal))}</span><span class="kpi-sub">${d.movs.filter(m => m.tipo === "salida").length} comprobante(s) de egreso</span></div>
      <div class="kpi-card kpi-green"><span class="kpi-label">Entradas</span><span class="kpi-value">${cjMoney(tot(d.ent))}</span><span class="kpi-sub">${d.movs.filter(m => m.tipo === "entrada").length} recibo(s) de caja</span></div>
      <div class="kpi-card kpi-gold"><span class="kpi-label">Salidas sin soporte</span><span class="kpi-value">${cjMoney(sinSop)}</span><span class="kpi-sub">no deducibles sin documento</span></div>
      <div class="kpi-card kpi-blue"><span class="kpi-label">Sobrantes / faltantes</span><span class="kpi-value">${Math.abs(dif) < 1 ? "✓ $0" : (dif < 0 ? "−" : "+") + cjMoney(Math.abs(dif))}</span><span class="kpi-sub">${d.cierres.length} cierre(s) en el rango</span></div>
    </div>
    ${tabla("Salidas por cuenta", d.sal, "cj-s")}
    ${tabla("Entradas por cuenta", d.ent, "cj-e")}
    <p class="hint">Para pedir el <b>reembolso</b> de la caja, imprime la legalización: lista los gastos por cuenta con sus soportes. Las cuentas PUC son sugeridas; ajústalas con tu contador en Caja → Ajustes.</p>
  </div>`;
}
function cjCSV(filas) {
  return "﻿" + filas.map(f => f.map(v => { const s = String(v ?? ""); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(";")).join("\r\n");
}
function cjDescargar(nombre, contenido) {
  const blob = new Blob([contenido], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = nombre; a.click();
  URL.revokeObjectURL(url);
}
function cjDescargarDetalle() {
  const d = cjReporteDatos();
  const filas = [["Fecha", "Comprobante", "Tipo", "Cuenta", "Categoría", "Concepto", "Tercero", "NIT", "Soporte", "N° soporte", "Entrada", "Salida"]];
  for (const m of d.movs) {
    const k = cjCat(m.categoria_id);
    filas.push([m.fecha, cjNum(m), CJ_TIPO[m.tipo], k?.cuenta || "", k?.nombre || "", m.concepto, m.tercero, m.nit, CJ_SOPORTES[m.soporte], m.soporte_n, m.tipo === "entrada" ? m.valor : "", m.tipo === "salida" ? m.valor : ""]);
  }
  cjDescargar(`Caja_menor_${d.desde}_a_${d.hasta}.csv`, cjCSV(filas));
}
function cjDescargarCierres() {
  const mes = CJ.mes || todayISO().slice(0, 7);
  const filas = [["N°", "Fecha", "Saldo inicial", "Entradas", "Salidas", "Debe haber", "Contado", "Diferencia", "Entregado", "Quedó", "Responsable", "Observación"]];
  for (const f of cjFechasCierre().filter(x => x.startsWith(mes))) {
    const c = cajaCierres[f];
    filas.push([c.numero, c.fecha, c.inicial, c.entradas, c.salidas, c.esperado, c.contado, c.diferencia, c.entrega, c.queda, c.responsable, c.nota]);
  }
  cjDescargar(`Cierres_caja_${mes}.csv`, cjCSV(filas));
}

/* ---------------------------- Ajustes ---------------------------- */
function cjAjustesHTML() {
  if (!cajaConfig) return cjSetupHTML();
  const usados = new Set(cajaMovs.map(m => m.categoria_id));
  const fila = (k) => `<tr>
    <td><input data-cjkn="${k.id}" value="${escapeHtml(k.nombre)}"></td>
    <td><input data-cjkc="${k.id}" value="${escapeHtml(k.cuenta || "")}" style="width:110px" placeholder="PUC"></td>
    <td>${usados.has(k.id) ? `<span class="hint" title="Tiene movimientos: no se puede quitar">en uso</span>` : `<button type="button" class="btn-icon danger" data-cjkdel="${k.id}" title="Quitar">✕</button>`}</td></tr>`;
  const lista = (tipo) => `<div class="table-wrap"><table class="cj-tabla"><thead><tr><th>${tipo === "salida" ? "Categorías de salida" : "Categorías de entrada"}</th><th>Cuenta</th><th></th></tr></thead>
    <tbody>${cajaCats.filter(k => k.tipo === tipo).map(fila).join("")}</tbody></table></div>
    <button type="button" class="btn-ghost" data-cjkadd="${tipo}" style="margin-top:6px">+ Agregar categoría</button>`;
  return `<div class="panel">
    <div class="panel-title-row"><h3>Base de la caja</h3></div>
    <p class="hint">La caja empezó el <b>${fechaExcel(cajaConfig.fecha_inicio)}</b> con <b>${cjMoney(cajaConfig.monto_inicio)}</b>.</p>
    <div class="form-grid" style="max-width:420px">
      <label>Base que queda cada día (se sugiere al cerrar)<input id="cjBaseIn" inputmode="numeric" value="${Math.round(cajaConfig.base ?? cajaConfig.monto_inicio).toLocaleString("es-CO")}"></label>
    </div>
    <p class="hint">Si la base cambia (por ejemplo, la aumentas), registra el dinero como <b>entrada → Reposición de caja</b> y actualiza aquí la base.</p>
  </div>
  <div class="panel">
    <div class="panel-title-row"><h3>Categorías y cuentas contables</h3></div>
    <p class="hint">Cuentas PUC sugeridas: confírmalas con tu contador. Los cambios se guardan al salir de cada casilla.</p>
    ${lista("salida")}
    ${lista("entrada")}
  </div>`;
}

/* ---------------------------- Impresión ---------------------------- */
function cjImprimirMov(m) {
  const k = cjCat(m.categoria_id), egreso = m.tipo === "salida";
  document.getElementById("areaImprimirCaja").innerHTML = `<div class="hoja-imprimir">
    <h2>${egreso ? "Comprobante de egreso" : "Recibo de caja"}</h2>
    <div class="hoja-sub">Mercados y Carnes OR · Caja menor · N° ${cjNum(m)} · ${fechaExcel(m.fecha)} ${escapeHtml(m.hora || "")}</div>
    ${m.anulado_en ? `<p><b>ANULADO:</b> ${escapeHtml(m.anulado_motivo || "")}</p>` : ""}
    <p>${egreso ? "Pagado a" : "Recibido de"}: <b>${escapeHtml(m.tercero || "—")}</b>${m.nit ? " · NIT/C.C. " + escapeHtml(m.nit) : ""}</p>
    <p>Soporte: ${escapeHtml(CJ_SOPORTES[m.soporte] || "")}${m.soporte_n ? " N° " + escapeHtml(m.soporte_n) : ""}</p>
    <table>
      <thead><tr><th>Cuenta</th><th>Categoría</th><th>Concepto</th><th class="num">Valor</th></tr></thead>
      <tbody><tr><td>${escapeHtml(k?.cuenta || "")}</td><td>${escapeHtml(k?.nombre || "")}</td><td>${escapeHtml(m.concepto)}</td><td class="num">${cjMoney(m.valor)}</td></tr></tbody>
      <tfoot><tr><td colspan="3">La suma de: ${cjEnLetras(m.valor)}</td><td class="num">${cjMoney(m.valor)}</td></tr></tfoot>
    </table>
    <div class="cj-firmas"><div>Elaboró</div><div>Aprobó</div><div>${egreso ? "Recibí (firma y C.C.)" : "Entregó (firma y C.C.)"}</div></div>
  </div>`;
  window.print();
}
function cjImprimirCierre(f) {
  const c = cajaCierres[f]; if (!c) return;
  const movs = cjMovsDia(f).filter(m => !m.anulado_en);
  const den = Object.entries(c.arqueo || {}).sort((a, b) => b[0] - a[0]);
  document.getElementById("areaImprimirCaja").innerHTML = `<div class="hoja-imprimir">
    <h2>Cierre de caja N° ${c.numero}</h2>
    <div class="hoja-sub">Mercados y Carnes OR · Caja menor · ${fechaExcel(f)} · Responsable: ${escapeHtml(c.responsable || "—")}</div>
    <table>
      <thead><tr><th>N°</th><th>Cuenta</th><th>Concepto</th><th class="num">Entrada</th><th class="num">Salida</th></tr></thead>
      <tbody>${movs.map(m => `<tr><td>${cjNum(m)}</td><td>${escapeHtml(cjCat(m.categoria_id)?.cuenta || "")}</td><td>${escapeHtml(m.concepto)}${m.tercero ? " · " + escapeHtml(m.tercero) : ""}</td><td class="num">${m.tipo === "entrada" ? cjMoney(m.valor) : ""}</td><td class="num">${m.tipo === "salida" ? cjMoney(m.valor) : ""}</td></tr>`).join("") || `<tr><td colspan="5">Sin movimientos.</td></tr>`}</tbody>
      <tfoot>
        <tr><td colspan="4">Saldo inicial</td><td class="num">${cjMoney(c.inicial)}</td></tr>
        <tr><td colspan="4">+ Entradas</td><td class="num">${cjMoney(c.entradas)}</td></tr>
        <tr><td colspan="4">− Salidas</td><td class="num">${cjMoney(c.salidas)}</td></tr>
        <tr><td colspan="4">= Debe haber</td><td class="num">${cjMoney(c.esperado)}</td></tr>
        <tr><td colspan="4">Contado (arqueo: ${den.map(([dd, q]) => `${q}×${cjMoney(+dd)}`).join(", ") || "—"})</td><td class="num">${cjMoney(c.contado)}</td></tr>
        <tr><td colspan="4">${Math.abs(c.diferencia) < 1 ? "Diferencia" : (c.diferencia < 0 ? "Faltante" : "Sobrante")}</td><td class="num">${Math.abs(c.diferencia) < 1 ? "$0" : cjMoney(Math.abs(c.diferencia))}</td></tr>
        <tr><td colspan="4">Entrega</td><td class="num">${cjMoney(c.entrega)}</td></tr>
        <tr><td colspan="4"><b>Queda en caja</b></td><td class="num"><b>${cjMoney(c.queda)}</b></td></tr>
      </tfoot>
    </table>
    ${c.nota ? `<p><b>Observación:</b> ${escapeHtml(c.nota)}</p>` : ""}
    <div class="cj-firmas"><div>Entregó (responsable de caja)</div><div>Recibió / revisó</div></div>
  </div>`;
  window.print();
}
function cjImprimirLegalizacion() {
  const d = cjReporteDatos();
  const sal = d.movs.filter(m => m.tipo === "salida");
  document.getElementById("areaImprimirCaja").innerHTML = `<div class="hoja-imprimir">
    <h2>Legalización de caja menor</h2>
    <div class="hoja-sub">Mercados y Carnes OR · Del ${fechaExcel(d.desde)} al ${fechaExcel(d.hasta)}</div>
    <table>
      <thead><tr><th>Fecha</th><th>N°</th><th>Cuenta</th><th>Concepto / tercero</th><th>Soporte</th><th class="num">Valor</th></tr></thead>
      <tbody>${sal.map(m => `<tr><td>${fechaExcel(m.fecha)}</td><td>${cjNum(m)}</td><td>${escapeHtml(cjCat(m.categoria_id)?.cuenta || "")}</td><td>${escapeHtml(m.concepto)}${m.tercero ? " · " + escapeHtml(m.tercero) : ""}</td><td>${m.soporte === "sin" ? "SIN SOPORTE" : escapeHtml(CJ_SOPORTES[m.soporte]) + (m.soporte_n ? " " + escapeHtml(m.soporte_n) : "")}</td><td class="num">${cjMoney(m.valor)}</td></tr>`).join("") || `<tr><td colspan="6">Sin salidas en el rango.</td></tr>`}</tbody>
      <tfoot><tr><td colspan="5">A reembolsar (${sal.length} comprobante(s))</td><td class="num"><b>${cjMoney(sal.reduce((s, m) => s + Number(m.valor), 0))}</b></td></tr></tfoot>
    </table>
    <p>Son: ${cjEnLetras(sal.reduce((s, m) => s + Number(m.valor), 0))}</p>
    <div class="cj-firmas"><div>Responsable de caja</div><div>Revisó (contabilidad)</div><div>Aprobó</div></div>
  </div>`;
  window.print();
}

/* ---------------------------- Eventos ---------------------------- */
document.getElementById("cjSeg").addEventListener("click", (e) => {
  const b = e.target.closest("[data-cjv]"); if (!b) return;
  CJ.vista = b.dataset.cjv; CJ.editId = null; renderCaja();
});
document.getElementById("cjContenido").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (e.target.id === "cjForm") { cjGuardarMov(); return; }
  if (e.target.id === "cjSetupForm") {
    const monto = Math.round(cjNumTexto(document.getElementById("cjSetupMonto").value) || 0);
    const fecha = document.getElementById("cjSetupFecha").value || todayISO();
    if (monto < 0) { toast("Revisa la base inicial.", true); return; }
    const baseTxt = document.getElementById("cjSetupBase").value.trim();
    const base = baseTxt ? Math.round(cjNumTexto(baseTxt) || 0) : monto;
    try {
      const { error } = await sb.from("caja_config").upsert({ id: true, fecha_inicio: fecha, monto_inicio: monto, base, actualizado_en: new Date().toISOString() });
      throwIfError(error);
      toast(`Caja menor lista · base ${cjMoney(monto)}`);
      await cargarCaja();
      renderCaja();
    } catch (err) {
      toast(err.message || "No se pudo guardar", true);
    }
  }
});
document.getElementById("cjContenido").addEventListener("click", async (e) => {
  const t = e.target;
  const tipoBtn = t.closest("[data-cjtipo]");
  if (tipoBtn && !tipoBtn.disabled) { CJ.tipo = tipoBtn.dataset.cjtipo; renderCaja(); document.getElementById("cjConcepto")?.focus(); return; }
  const ir = t.closest("[data-cjir]");
  if (ir && !t.closest("button:not([data-cjir])")) {
    const f = ir.dataset.cjir > todayISO() ? todayISO() : ir.dataset.cjir;
    document.getElementById("fechaTrabajo").value = f;
    CJ.editId = null; CJ.vista = "dia";
    refrescarTodo();
    return;
  }
  const pr = t.closest("[data-cjprint]");
  if (pr) { const m = cajaMovs.find(x => x.id === pr.dataset.cjprint); if (m) cjImprimirMov(m); return; }
  const pc = t.closest("[data-cjprintcierre]");
  if (pc) { cjImprimirCierre(pc.dataset.cjprintcierre); return; }
  const ed = t.closest("[data-cjedit]");
  if (ed) { CJ.editId = ed.dataset.cjedit; renderCaja(); document.getElementById("cjValor")?.focus(); document.getElementById("cjValor")?.select(); return; }
  const an = t.closest("[data-cjanular]");
  if (an) { const m = cajaMovs.find(x => x.id === an.dataset.cjanular); if (m) cjAnular(m); return; }
  if (t.id === "cjCancelar") { CJ.editId = null; renderCaja(); return; }
  if (t.id === "cjCerrar") { cjCerrarDia(); return; }
  const re = t.closest("[data-cjreabrir]");
  if (re) { cjReabrir(re.dataset.cjreabrir); return; }
  if (t.id === "cjCierresCSV") { cjDescargarCierres(); return; }
  if (t.id === "cjRepCSV") { cjDescargarDetalle(); return; }
  if (t.id === "cjRepPrint") { cjImprimirLegalizacion(); return; }
  const kadd = t.closest("[data-cjkadd]");
  if (kadd) {
    const { data, error } = await sb.from("caja_categorias").insert({ tipo: kadd.dataset.cjkadd, nombre: "Nueva categoría", cuenta: "", orden: cajaCats.length }).select().maybeSingle();
    if (error) { toast(error.message, true); return; }
    cajaCats.push(data);
    renderCaja();
    const ins = document.querySelectorAll("[data-cjkn]");
    ins[ins.length - 1]?.select();
    return;
  }
  const kdel = t.closest("[data-cjkdel]");
  if (kdel) {
    const { error } = await sb.from("caja_categorias").delete().eq("id", kdel.dataset.cjkdel);
    if (error) { toast(error.message, true); return; }
    cajaCats = cajaCats.filter(k => k.id !== kdel.dataset.cjkdel);
    renderCaja();
  }
});
document.getElementById("cjContenido").addEventListener("input", (e) => {
  const t = e.target, f = fechaTrabajo();
  if (t.dataset.cjden) { cjArqueo(f).den[t.dataset.cjden] = t.value.replace(/\D/g, ""); cjActualizarCuadro(); return; }
  if (t.id === "cjQueda") { cjArqueo(f).queda = t.value.trim(); cjActualizarCuadro(); return; }
  if (t.id === "cjResp") { cjArqueo(f).resp = t.value; return; }
  if (t.id === "cjNota") { cjArqueo(f).nota = t.value; return; }
});
document.getElementById("cjContenido").addEventListener("change", async (e) => {
  const t = e.target;
  if (t.id === "cjMes") { CJ.mes = t.value; renderCaja(); return; }
  if (t.id === "cjDesde") { CJ.desde = t.value; renderCaja(); return; }
  if (t.id === "cjHasta") { CJ.hasta = t.value; renderCaja(); return; }
  if (t.id === "cjBaseIn") {
    const v = cjNumTexto(t.value);
    if (v == null || v < 0) { toast("Revisa la base.", true); return; }
    const base = Math.round(v);
    const { error } = await sb.from("caja_config").update({ base, actualizado_en: new Date().toISOString() }).eq("id", true);
    if (error) { toast(error.message, true); return; }
    cajaConfig.base = base;
    t.value = base.toLocaleString("es-CO");
    toast(`Base diaria: ${cjMoney(base)}`);
    return;
  }
  const kId = t.dataset.cjkn || t.dataset.cjkc;
  if (kId) {
    const cat = cjCat(kId); if (!cat) return;
    let patch;
    if (t.dataset.cjkn) { if (!t.value.trim()) { t.value = cat.nombre; return; } patch = { nombre: t.value.trim() }; }
    else patch = { cuenta: t.value.trim() };
    const { error } = await sb.from("caja_categorias").update(patch).eq("id", kId);
    if (error) { toast(error.message, true); return; }
    Object.assign(cat, patch);
    toast("Categoría guardada");
  }
});
// El valor se formatea con puntos de miles al salir de la casilla.
document.getElementById("cjContenido").addEventListener("focusout", (e) => {
  const t = e.target;
  if (["cjValor", "cjQueda", "cjSetupMonto", "cjSetupBase"].includes(t.id)) {
    const v = cjNumTexto(t.value);
    if (v != null && t.value.trim()) t.value = Math.round(v).toLocaleString("es-CO");
  }
});

/* ==========================================================================
   TIEMPO REAL: cuando otro equipo guarda algo, esta pantalla se entera al
   instante (Supabase Realtime) en vez de esperar a que alguien recargue.
   Los cambios del día (inventario, despachos, stock, sugerido, pedido) se
   aplican directo en memoria con lo que llega, sin volver a descargar todo.
   Plátano y Caja se recargan solo si esa pestaña está abierta. Necesita que
   las tablas estén en la publicación "supabase_realtime" (migration_v12.sql);
   si no, la app sigue funcionando como antes (el Pedido se refresca cada 20 s).
   ========================================================================== */
const RT_TABLAS = [
  "productos", "stock", "inventarios", "despachos", "sugeridos", "pedido_dia",
  "platano_entradas", "platano_maduracion", "platano_salidas", "platano_ajustes_canastas",
  "caja_config", "caja_categorias", "caja_movimientos", "caja_cierres", "caja_reaperturas",
];
let realtimeActivo = false;
const rtPendiente = new Set();
let rtTimer = null;

function rtProgramar(que) {
  rtPendiente.add(que);
  clearTimeout(rtTimer);
  rtTimer = setTimeout(rtAplicar, 250); // agrupa ráfagas (ej. importar el sugerido)
}
async function rtAplicar() {
  const que = new Set(rtPendiente);
  rtPendiente.clear();
  const activa = document.querySelector(".tab-panel.active")?.id;
  try {
    if (que.has("productos")) { await cargarProductos(); renderTablaProductos(); }
    if (que.has("dia") || que.has("productos")) {
      construirEstado();
      renderInventarioHoy();
      await renderDespachoHoy();
    }
    if (que.has("pedido") && activa === "tab-pedido") renderPedido();
    if (que.has("platano") && activa === "tab-platano") { await cargarPlatano(); renderPlatano(); }
    if (que.has("caja") && activa === "tab-caja") { await cargarCaja(); renderCaja(); }
  } catch (err) {
    // El siguiente cambio o el próximo refresco lo corrigen.
  }
}
function rtAlCambio(tabla, payload) {
  const borrado = payload.eventType === "DELETE";
  const nuevo = payload.new || {};
  const viejo = payload.old || {};
  if (tabla === "stock") {
    if (borrado) diaCache.stock.delete(viejo.producto_id); else diaCache.stock.set(nuevo.producto_id, nuevo);
    rtProgramar("dia");
  } else if (tabla === "inventarios" || tabla === "despachos") {
    const mapa = tabla === "inventarios" ? diaCache.inv : diaCache.desp;
    if (borrado) mapa.delete(viejo.id);
    else if (nuevo.fecha === diaCache.fecha) mapa.set(nuevo.id, nuevo);
    else mapa.delete(nuevo.id);
    rtProgramar("dia");
  } else if (tabla === "sugeridos") {
    if (borrado) { if (!viejo.fecha || viejo.fecha === diaCache.fecha) diaCache.sug.delete(viejo.producto_id); }
    else if (nuevo.fecha === diaCache.fecha) diaCache.sug.set(nuevo.producto_id, nuevo);
    rtProgramar("dia");
  } else if (tabla === "productos") {
    rtProgramar("productos");
  } else if (tabla === "pedido_dia") {
    if (borrado) {
      pedidoFilas = pedidoFilas.filter(f => f.id !== viejo.id);
    } else if (nuevo.fecha === fechaTrabajo()) {
      const i = pedidoFilas.findIndex(f => f.id === nuevo.id);
      if (i >= 0) pedidoFilas[i] = nuevo;
      else { pedidoFilas.push(nuevo); pedidoFilas.sort((a, b) => (Number(a.orden) || 0) - (Number(b.orden) || 0)); }
    }
    rtProgramar("pedido");
  } else if (tabla.startsWith("platano_")) {
    rtProgramar("platano");
  } else if (tabla.startsWith("caja_")) {
    rtProgramar("caja");
  }
}
function iniciarTiempoReal() {
  if (typeof sb.channel !== "function") return;
  const canal = sb.channel("plaza-or-cambios");
  RT_TABLAS.forEach(tabla => canal.on("postgres_changes", { event: "*", schema: "public", table: tabla }, (payload) => rtAlCambio(tabla, payload)));
  canal.subscribe((status) => { realtimeActivo = status === "SUBSCRIBED"; });
}

// Si la pestaña estuvo escondida un rato (equipo suspendido, otra ventana), al
// volver se refresca lo que se ve, por si se perdió algún aviso mientras tanto.
let ocultaDesde = 0;
document.addEventListener("visibilitychange", async () => {
  if (document.hidden) { ocultaDesde = Date.now(); return; }
  if (!ocultaDesde || Date.now() - ocultaDesde < 60000 || !rolActual()) return;
  ocultaDesde = 0;
  try {
    await cargarEstado();
    renderInventarioHoy();
    await renderDespachoHoy();
    const activa = document.querySelector(".tab-panel.active")?.id;
    if (activa === "tab-pedido") { await cargarPedido(); renderPedido(); }
    if (activa === "tab-platano") { await cargarPlatano(); renderPlatano(); }
    if (activa === "tab-caja") { await cargarCaja(); renderCaja(); }
  } catch (err) {
    // Sin conexión: el próximo cambio o refresco lo corrige.
  }
});

/* ==========================================================================
   RECORDATORIO DE MERCANCÍA DELICADA (solo con la clave de edición total,
   OR2026). Mientras se está despachando, avisa dos veces en la mañana (hacia
   las 7:00 y hacia las 8:00) que revisen con cuidado lo ya despachado de
   coliflor, cilantro, brócoli y demás refrigerados. Si la pestaña se abre
   después de esa hora igual avisa (no se pierde el aviso por abrir tarde),
   pero solo una vez por franja y por día (se recuerda en localStorage).
   ========================================================================== */
const RECORDATORIO_DELICADOS_HORAS = [7, 8];
function recordatorioDelicadosClave(hora) {
  return `inv_recordatorio_delicados_${todayISO()}_${hora}`;
}
// Sonido sutil (dos tonos suaves tipo "ding-dong"), generado con Web Audio
// para no depender de un archivo de audio aparte.
function sonarAlertaSutil() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const tono = (freq, inicio, dur, vol) => {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + inicio);
      gain.gain.exponentialRampToValueAtTime(vol, ctx.currentTime + inicio + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + inicio + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + inicio);
      osc.stop(ctx.currentTime + inicio + dur + 0.05);
    };
    tono(880, 0, 0.35, 0.16);
    tono(1175, 0.18, 0.4, 0.13);
  } catch (err) {
    // Si el navegador bloquea el audio (sin interacción previa), se omite el sonido sin romper nada.
  }
}
function mostrarRecordatorioDelicados() {
  sonarAlertaSutil();
  abrirModal("Recordatorio: mercancía delicada", `
    <div class="modal-body-grid">
      <div class="alerta-box">
        Antes de seguir despachando, revisa con cuidado lo que ya salió de
        <b>coliflor, cilantro, brócoli</b> y demás <b>productos refrigerados</b>:
        son delicados y se maltratan fácil. Confirma que se empacaron y
        despacharon con cuidado.
      </div>
    </div>
  `, { textoConfirmar: "Entendido", ocultarCancelar: true, onConfirm: () => cerrarModal() });
}
function revisarRecordatorioDelicados() {
  if (rolActual() !== "editar") return;
  if (!document.getElementById("gateOverlay").hidden) return; // todavía no ha iniciado sesión
  if (!document.getElementById("modalOverlay").hidden) return; // hay otro aviso abierto; se revisa en el siguiente minuto
  const ahora = new Date();
  const horaActualNum = ahora.getHours() + ahora.getMinutes() / 60;
  for (const hora of RECORDATORIO_DELICADOS_HORAS) {
    const clave = recordatorioDelicadosClave(hora);
    if (horaActualNum >= hora && !localStorage.getItem(clave)) {
      localStorage.setItem(clave, "1");
      mostrarRecordatorioDelicados();
      return; // si hay dos franjas pendientes a la vez, la otra sale en la siguiente revisión (cada minuto)
    }
  }
}
setInterval(revisarRecordatorioDelicados, 60000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) revisarRecordatorioDelicados(); });

/* ==========================================================================
   INICIO
   ========================================================================== */

document.getElementById("fechaTrabajo").value = todayISO();
refrescarTodo();
iniciarTiempoReal();
revisarRecordatorioDelicados();
