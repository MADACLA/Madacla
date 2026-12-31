/* El movil como lector de la caja. Ver index.html. */
(function () {
  "use strict";
  var $ = function (i) { return document.getElementById(i); };
  function lee(k, d) { try { return JSON.parse(localStorage.getItem("mv-" + k)) || d; } catch (e) { return d; } }
  function pon(k, v) { try { localStorage.setItem("mv-" + k, JSON.stringify(v)); } catch (e) {} }
  var m = /^#([0-9a-f]{32})$/.exec(location.hash), llave = m ? m[1] : lee("llave", "");
  if (m) pon("llave", llave);
  var cfg = lee("cfg", null), cola = lee("cola", []), malas = lee("malas", []), lista = lee("lista", []);
  var que = { familia: "", tipo: "", talla: "", copa: "" }, hoja = "guardar", listo = false, rec = { abierto: false, vistas: 0, total: 0 };
  function euros(n) { return Number(n).toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €"; }
  function precio() { var t = $("precio").value.trim().replace(",", "."); return /^\d{1,5}(\.\d{1,2})?$/.test(t) ? Number(t) : 0; }
  function nombre(p) { return (p.tipo || p.familia) + (p.talla ? " talla " + p.talla : "") + " · " + euros(p.precio); }
  function talla() { return que.copa ? (que.talla || "copa") + " " + que.copa : que.talla; }      // «105 C», igual que la caja
  function azar(n) { return hex(crypto.getRandomValues(new Uint8Array(n))); }
  function hex(b) { return Array.from(new Uint8Array(b), function (x) { return ("0" + x.toString(16)).slice(-2); }).join(""); }
  function firma(texto) {
    var e = new TextEncoder();
    return crypto.subtle.importKey("raw", e.encode(llave), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
      .then(function (k) { return crypto.subtle.sign("HMAC", k, e.encode(texto)); }).then(hex);
  }

  // ---------- pitidos (se despiertan con el boton «Escanear») ----------
  var audio = null;
  function pitido(tipo) {
    try {
      if (!audio) return; if (audio.state !== "running") audio.resume();
      ({ bien: [[1320, 0, .1]], mal: [[220, 0, .2], [180, .26, .32]], espera: [[700, 0, .09]] })[tipo].forEach(function (n) {
        var o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + n[1];
        o.type = tipo === "mal" ? "square" : "sine"; o.frequency.value = n[0];
        g.gain.setValueAtTime(.35, t); g.gain.exponentialRampToValueAtTime(.001, t + n[2]);
        o.connect(g); g.connect(audio.destination); o.start(t); o.stop(t + n[2]);
      });
    } catch (e) {}
  }

  // ---------- la conexion con la caja ----------
  var peer = null, con = null, vuelve = null, visto = 0, intentos = 0, turno = 0, mio = "";
  function pintarEstado() {
    var n = cola.length;
    $("estado").className = "estado" + (listo ? " si" : "");
    $("estado").lastElementChild.textContent = !llave ? "Sin conectar" : listo ? "Conectado con la caja" + (n > 1 ? " · mandando " + n : "")
      : (intentos > 2 ? "No encuentro la caja. ¿Está encendida y tú en el wifi de la tienda?" : "Buscando la caja…") + (n ? " " + n + (n === 1 ? " apuntada" : " apuntadas") + " en el móvil" : "");
  }
  function soltar() { turno++; listo = false; clearTimeout(vuelve); try { if (peer) peer.destroy(); } catch (e) {} peer = con = null; pintarEstado(); }
  function otraVez(ms) { intentos++; ms = Math.min(30000, (ms || 4000) * Math.min(6, intentos)); soltar(); vuelve = setTimeout(conectar, ms || 4000); }
  function conectar() {
    if (!llave) return;
    soltar(); var yo = turno;
    vuelve = setTimeout(function () { otraVez(2000); }, 20000);        // si en 20 s no hay nada, de nuevo
    crypto.subtle.digest("SHA-256", new TextEncoder().encode("caja" + llave)).then(function (h) {
      if (yo !== turno) return;
      peer = new Peer();
      peer.on("error", function () { if (yo === turno) otraVez(5000); });
      peer.on("open", function () {
        if (yo !== turno) return;
        con = peer.connect("madacla-" + hex(h).slice(0, 32), { reliable: true, serialization: "json" });
        con.on("data", function (d) { if (yo === turno) llega(d); });
        con.on("close", function () { if (yo === turno) otraVez(3000); });
      });
    });
  }
  function llega(d) {
    visto = Date.now();
    if (d.t === "reto") { mio = azar(16); firma("movil" + d.r).then(function (f) { con.send({ t: "llave", f: f, r: mio }); }); return; }
    if (d.t === "fuera") { soltar(); llave = ""; pon("llave", ""); pantalla(); return; }
    if (d.t === "listo") {
      firma("caja" + mio).then(function (f) {
        if (f !== d.f) { otraVez(8000); return; }
        clearTimeout(vuelve); listo = true; intentos = 0; cfg = d.cfg; pon("cfg", cfg); rec = d.recuento;
        cola.forEach(function (x) { x.fuera = false; });
        pantalla(); mandar();
      }); return;
    }
    if (d.t === "pong" && d.recuento) { rec = d.recuento; if (hoja === "contar" && !vivo) pantalla(false); return; }
    if (d.t === "r" && listo) respuesta(d);
  }
  setInterval(function () {
    if (!listo) return;
    if (Date.now() - visto > 25000) { otraVez(500); return; }
    try { con.send({ t: "ping" }); } catch (e) {}
  }, 8000);
  function mandar() {                       // de una en una y en orden
    pintarEstado();
    var x = cola[0]; if (!listo || !x || x.fuera) return;
    x.fuera = true; x.veces = (x.veces || 0) + 1; pon("cola", cola);
    try { con.send({ t: x.t, i: x.i, d: x.d }); } catch (e) { otraVez(1000); }
  }
  function apuntar(t, d) { cola.push({ i: azar(8), t: t, d: d }); pon("cola", cola); mandar(); }
  function mala(titulo, texto) { malas.unshift({ a: titulo, b: texto }); malas.length = Math.min(malas.length, 60); pon("malas", malas); pintarListas(); }
  function respuesta(r) {
    var x = cola[0]; if (!x || x.i !== r.i) return;
    if (r.luego) { x.fuera = false; setTimeout(mandar, 5000); return; }     // la caja se esta reiniciando
    cola.shift(); pon("cola", cola);
    var d = x.d, p = r.prenda;
    if (r.error || (x.t === "guardar" && !r.nueva) || (x.t === "contar" && !r.ok)) delete pasadas[d.codigo];   // esa se puede volver a pasar
    if (r.error) { pitido("mal"); letrero("mal", "No se ha guardado", r.error); mala(d.codigo + " no se ha hecho", r.error); }
    else if (x.t === "guardar") {
      var igual = p && p.estado === "tienda" && p.familia === d.familia && (p.tipo || "") === d.tipo && p.precio === d.precio && (p.talla || "") === d.talla;
      if (r.nueva || (igual && x.veces > 1)) {        // veces > 1: se corto justo al contestar
        lista.unshift({ codigo: p.codigo, familia: p.familia, tipo: p.tipo, talla: p.talla, precio: p.precio, nota: p.nota }); lista.length = Math.min(lista.length, 200); pon("lista", lista);
        pitido("bien"); letrero("bien", nombre(p), "Guardada · " + p.codigo + (p.nota ? " · " + p.nota : ""));
      } else {
        pitido("mal");
        var como = p.estado === "vendida" ? "Ya se vendió. Pon otra pegatina" : p.estado === "prueba" ? "La tiene una clienta. Pon otra pegatina" : igual ? "No se ha guardado dos veces" : "Si es OTRA prenda, ponle otra pegatina";
        letrero("mal", "Ya estaba guardada", nombre(p) + ". " + como);
        if (!igual) mala(p.codigo + " ya era de otra", "Consta como " + nombre(p) + ". Tú ibas a poner " + nombre(d) + ". " + como);
      }
    } else if (x.t === "contar") {
      if (r.ok) { rec.vistas = r.vistas; rec.total = r.total; pitido("bien"); letrero("bien", r.repetida ? "Esa ya estaba" : nombre(p), rec.vistas + " de " + rec.total); }
      else { pitido("mal"); var t = !p ? "Sin guardar: no tiene precio" : p.estado === "vendida" ? "Consta como vendida" : "Consta que la tiene una clienta"; letrero("mal", t, d.codigo + ". Apártala"); mala(d.codigo, t); }
    } else if (x.t === "quitar") {
      lista = lista.filter(function (q) { return q.codigo !== d.codigo; }); delete pasadas[d.codigo]; pon("lista", lista); letrero("", "Quitada", d.codigo + ". Ya la puedes volver a pasar");
    }
    pintarListas(); mandar();
  }

  // ---------- la camara ----------
  var flujo = null, vivo = false, lienzo = document.createElement("canvas"), anterior = "", ultimo = "", ultimoT = 0, pasadas = {}, luz = null;
  var LEER = { formats: ["Code128"], tryHarder: true, maxNumberOfSymbols: 6 }, pasada = 0, anteriorT = 0;
  ZXingWASM.prepareZXingModule({ overrides: { locateFile: function (f, p) { return /\.wasm$/.test(f) ? "zxing_reader.wasm" : p + f; } }, fireImmediately: true });
  function abrir() {
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch (e) {}   // que pite aunque este en silencio
    try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch (e) {}
    if (!navigator.mediaDevices) { letrero("mal", "Este navegador no deja usar la cámara", "Ábrelo con Safari"); return Promise.resolve(); }
    return navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } } }).then(function (s) {
      cerrarCamara(); flujo = s; $("video").srcObject = s; vivo = true;
      // De cerca el iPhone no enfoca: mejor un poco lejos y con aumento.
      var pista = s.getVideoTracks()[0], z = pista.getCapabilities && pista.getCapabilities().zoom;
      if (z && z.max >= 2) pista.applyConstraints({ advanced: [{ zoom: Math.max(z.min, 2) }] }).catch(function () {});
      if (navigator.wakeLock) navigator.wakeLock.request("screen").then(function (l) { luz = l; }).catch(function () {});
      return $("video").play();
    }).then(vuelta).catch(function (e) {
      if (e.name === "AbortError") return;
      letrero("mal", "No puedo usar la cámara", e.name === "NotAllowedError" ? "Dale permiso: en Safari, toca el botón de la barra de la dirección y permite la cámara" : "Cierra las otras apps que la usen y vuelve a entrar");
    });
  }
  function cerrarCamara() { vivo = false; if (flujo) flujo.getTracks().forEach(function (t) { t.stop(); }); flujo = null; if (luz) luz.release().catch(function () {}); luz = null; }
  function vuelta() {
    if (!vivo) return;
    var v = $("video"), w = v.videoWidth, h = v.videoHeight;
    if (!w || v.readyState < 2) { setTimeout(vuelta, 100); return; }
    // Solo lo que se ve dentro del marco: en el perchero hay otras pegatinas al lado.
    var c = v.getBoundingClientRect(), esc = Math.max(c.width / w, c.height / h);
    var sw = c.width * .84 / esc, sh = c.height * .4 / esc, k = Math.min(++pasada % 2 ? 1 : 1.6, 1400 / sw);   // tal cual y ampliada, por turnos: cada una lee lo que la otra no
    if (!(sw > 10 && sh > 10)) { setTimeout(vuelta, 200); return; }
    lienzo.width = Math.round(sw * k); lienzo.height = Math.round(sh * k);
    var g = lienzo.getContext("2d", { willReadFrequently: true });
    g.drawImage(v, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 0, lienzo.width, lienzo.height);
    ZXingWASM.readBarcodes(g.getImageData(0, 0, lienzo.width, lienzo.height), LEER).then(function (rs) {
      var cx = lienzo.width / 2, cy = lienzo.height / 2, mejor = "", cerca = 1e9;
      rs.forEach(function (r) {
        if (!r.isValid || !/^M\d{6,9}$/.test(r.text)) return;
        var p = r.position, d = Math.hypot((p.topLeft.x + p.bottomRight.x) / 2 - cx, (p.topLeft.y + p.bottomRight.y) / 2 - cy);
        if (d < cerca) { cerca = d; mejor = r.text; }
      });
      if (!mejor) return;
      if (mejor === anterior && Date.now() - anteriorT < 1000) leida(mejor);   // dos lecturas iguales, o no vale
      anterior = mejor; anteriorT = Date.now();
    }).catch(function () {}).then(function () { setTimeout(vuelta, 60); });
  }
  function leida(codigo) {
    if (!vivo) return;
    var ahora = Date.now(), misma = codigo === ultimo && ahora - ultimoT < 1500;
    ultimo = codigo; ultimoT = ahora;
    if (misma) return;                                         // sigue delante de la camara
    if (pasadas[codigo] === hoja) { letrero("", "Esa ya la has pasado", codigo); return; }
    if (hoja === "guardar") {
      apuntar("guardar", { codigo: codigo, familia: que.familia, tipo: que.tipo, precio: precio(), talla: talla(), nota: $("nota").value.trim() }); $("nota").value = "";
    } else apuntar("contar", { codigo: codigo });
    pasadas[codigo] = hoja;
    if (!listo) { pitido("espera"); letrero("espera", "Apuntada en el móvil", codigo + ". Se mandará sola cuando encuentre la caja"); }
  }

  // ---------- la pantalla ----------
  function letrero(clase, a, b) {
    var r = $("res"); r.className = "res " + clase; r.textContent = "";
    var x = document.createElement("b"); x.textContent = a; r.appendChild(x); r.appendChild(document.createTextNode(b || ""));
  }
  function chips(donde, cosas, elegido, al) {
    var z = $(donde); z.textContent = "";
    cosas.forEach(function (n) { var b = document.createElement("button"); b.textContent = n; b.className = n === elegido ? "on" : ""; b.setAttribute("aria-pressed", n === elegido); b.addEventListener("click", function () { al(n); pintarElegir(); }); z.appendChild(b); });
  }
  function pintarElegir() {
    if (!cfg) return;
    if (cfg.familias.indexOf(que.familia) < 0) que = { familia: cfg.familias[0], tipo: "", talla: "", copa: "" };
    var ts = cfg.tipos[que.familia] || [], ta = cfg.tallas[que.familia] || [];
    chips("familias", cfg.familias, que.familia, function (n) { if (n !== que.familia) que = { familia: n, tipo: "", talla: "", copa: "" }; });
    chips("tipos", ts, que.tipo, function (n) { que.tipo = n; que.talla = que.copa = ""; }); $("zTipos").hidden = !ts.length;
    chips("tallas", ta, que.talla, function (n) { que.talla = que.talla === n ? "" : n; }); $("zTallas").hidden = !ta.length;
    var co = (cfg.copas || {})[que.familia] || [];
    chips("copas", co, que.copa, function (n) { que.copa = que.copa === n ? "" : n; }); $("zCopas").hidden = !co.length;
    var falta = ts.length && !que.tipo ? "Toca qué prenda es" : !(precio() > 0) ? "Escribe el precio" : "";
    $("empezar").disabled = !!falta; $("falta").textContent = falta;
  }
  function pintarListas() {
    function fila(z, a, b, clase, boton, al) {
      var d = document.createElement("div"), s = document.createElement("span"), p = document.createElement("small"), t = document.createElement("button");
      s.textContent = a; s.className = clase; p.textContent = b; s.appendChild(p); t.textContent = boton; t.addEventListener("click", al); d.appendChild(s); d.appendChild(t); z.appendChild(d);
    }
    $("malas").textContent = ""; $("lista").textContent = "";
    malas.forEach(function (x) { fila($("malas"), x.a, x.b, "mal", "Visto", function () { malas.splice(malas.indexOf(x), 1); pon("malas", malas); pintarListas(); }); });
    lista.slice(0, 40).forEach(function (p) { fila($("lista"), nombre(p), p.codigo + (p.nota ? " · " + p.nota : ""), "", "Quitar", function () { if (confirm("¿Quitar " + nombre(p) + " (" + p.codigo + ")?")) apuntar("quitar", { codigo: p.codigo }); }); });
    $("avisos").hidden = !malas.length; $("hechas").hidden = !lista.length || hoja !== "guardar"; $("cuantas").textContent = "Últimas guardadas con este móvil";
  }
  function pantalla(escaneando) {
    var si = !!(llave && cfg); $("sinLlave").hidden = !!llave; $("todo").hidden = !si;
    if (escaneando === undefined) escaneando = vivo;
    $("hGuardar").className = hoja === "guardar" ? "on" : ""; $("hContar").className = hoja === "contar" ? "on" : "";
    $("elegir").hidden = escaneando || hoja !== "guardar"; $("contar").hidden = escaneando || hoja !== "contar"; $("escaner").hidden = !escaneando;
    $("contarTexto").textContent = rec.abierto ? "Recuento en marcha: " + rec.vistas + " de " + rec.total + ". Ve pasando todas las prendas, en el orden que quieras."
      : "El recuento se empieza en la caja: Guardar prendas → Recuento → Empezar.";
    $("empezarContar").disabled = !rec.abierto;
    $("nota").hidden = hoja !== "guardar"; $("cambiar").textContent = hoja === "guardar" ? "Cambiar precio o prenda" : "Parar";
    if (si) { pintarElegir(); pintarListas(); } pintarEstado();
  }
  function escanear() {
    $("que").textContent = hoja === "guardar" ? nombre({ tipo: que.tipo, familia: que.familia, talla: talla(), precio: precio() }) : "Recuento";
    letrero("", "Apunta a la pegatina", "que quede dentro del marco"); pantalla(true); window.scrollTo(0, 0); abrir();
  }
  $("precio").addEventListener("input", pintarElegir);
  $("empezar").addEventListener("click", escanear); $("empezarContar").addEventListener("click", escanear);
  $("cambiar").addEventListener("click", function () { cerrarCamara(); pantalla(false); });
  $("hGuardar").addEventListener("click", function () { cerrarCamara(); hoja = "guardar"; pantalla(false); });
  $("hContar").addEventListener("click", function () { cerrarCamara(); hoja = "contar"; pantalla(false); if (listo) try { con.send({ t: "ping" }); } catch (e) {} });
  document.addEventListener("visibilitychange", function () {     // al volver al movil, camara y caja otra vez
    if (document.hidden) return;
    if (!$("escaner").hidden) abrir();
    if (!listo || Date.now() - visto > 12000) conectar();
  });
  window.addEventListener("hashchange", function () { location.reload(); });
  pantalla(false); conectar();
})();
