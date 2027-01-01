'use strict';
const VERSION = 4;
let datos = null;
let verTodas = (() => { try { return JSON.parse(localStorage.getItem('galgomania_filtro')) === 'todas'; } catch(e) { return false; } })();
function guardarFiltro() {
  localStorage.setItem('galgomania_filtro', JSON.stringify(verTodas ? 'todas' : 'proximas'));
  if (window.SyncApp) SyncApp.changed();
}
function pintarFiltro() {
  $('f-proximas').classList.toggle('on', !verTodas);
  $('f-todas').classList.toggle('on', verTodas);
}
window.__galgoRefresh = () => {
  try { verTodas = JSON.parse(localStorage.getItem('galgomania_filtro')) === 'todas'; } catch(e) { verTodas = false; }
  pintarFiltro(); pintar();
};

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// Las horas de la fuente son del Reino Unido; en España es una hora más.
function horaEspana(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return String((h + 1) % 24).padStart(2, '0') + ':' + String(m).padStart(2, '0');
}
function minutosEspana(hhmm) {
  const [h, m] = horaEspana(hhmm).split(':').map(Number);
  return h * 60 + m;
}

function tarjeta(c, ahoraMin) {
  const pasada = minutosEspana(c.hora) < ahoraMin - 2;
  const reco = c.galgos.find(g => g.nombre === c.recomendado);
  const motivos = reco && reco.motivos.length ? reco.motivos.join('; ') : 'es el de mejor forma reciente de los seis';
  const galgos = c.galgos.map(g => `
    <div class="galgo${g.nombre === c.recomendado ? ' elegido' : ''}">
      <div class="cajon c${g.cajon}">${g.cajon}</div>
      <div class="g-info">
        <div class="g-nombre">${esc(g.nombre)}${g.nombre === c.recomendado ? ' ⭐' : ''}</div>
        <div class="g-detalle">Forma: ${esc(g.forma || '—')}${g.entrenador ? ' · Entrenador: ' + esc(g.entrenador) : ''}${g.cuota ? ' · Cuota pronóstico: ' + g.cuota : ''}${g.mejorTiempoAqui ? ' · Mejor tiempo aquí: ' + g.mejorTiempoAqui + 's' : ''}</div>
        <div class="barra"><i style="width:${g.probabilidad}%"></i></div>
        <details><summary>Ver historial</summary>
          <table class="tabla"><tr><th>Fecha</th><th>Pista</th><th>Dist.</th><th>Cajón</th><th>Pos.</th><th>Tiempo</th></tr>
          ${g.ultimas.map(u => `<tr><td>${esc(u.fecha)}</td><td>${esc(u.pista)}</td><td>${esc(u.distancia)}m</td><td>${u.cajon}</td><td>${u.posicion}º</td><td>${esc(u.tiempo)}</td></tr>`).join('')}
          </table></details>
      </div>
      <div class="g-pct">${g.probabilidad} %</div>
    </div>`).join('');
  return `<section class="card${pasada ? ' pasada' : ''}">
    <div class="carrera-cab"><h3>${esc(c.pista)}</h3><span class="hora">${horaEspana(c.hora)}</span></div>
    <p class="meta">Categoría ${esc(c.categoria)} · ${esc(c.distancia)} metros · ${c.galgos.length} galgos${pasada ? ' · ya corrida o a punto de salir' : ''}</p>
    <div class="reco">⭐ Apuesta a ganador: <strong>cajón ${reco ? reco.cajon : ''} · ${esc(c.recomendado)}</strong><br>
    Por qué: ${esc(motivos)}. Segundo en la lista: ${esc(c.segundo || '—')}.</div>
    ${galgos}
  </section>`;
}

function pintar() {
  if (!datos) return;
  // «Ahora» siempre en hora de España, igual que las horas de las carreras
  // (minutosEspana), no en la zona horaria que tenga el móvil.
  const partes = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date());
  const ahoraMin = Number(partes.find(p => p.type === 'hour').value) % 24 * 60 + Number(partes.find(p => p.type === 'minute').value);
  const futuras = datos.carreras.filter(c => minutosEspana(c.hora) >= ahoraMin - 2);
  let lista;
  if (verTodas) {
    lista = datos.carreras;
  } else {
    lista = futuras.filter(c => minutosEspana(c.hora) <= ahoraMin + 180);
    // Antes de que empiece la jornada (o en un hueco de más de 3 horas) la
    // ventana de 3 horas queda vacía aunque hoy haya carreras: en ese caso
    // se enseñan las 12 siguientes en vez de decir que ya no quedan.
    if (!lista.length) lista = futuras.slice(0, 12);
  }
  $('titulo-dia').textContent = 'Carreras del ' + datos.fecha.split('-').reverse().join('/');
  $('carreras').innerHTML = lista.length
    ? lista.map(c => tarjeta(c, ahoraMin)).join('')
    : '<div class="card"><p>Ya no quedan carreras hoy en la lista. Pulsa «Todas las de hoy» para ver las últimas, o vuelve mañana: la app se actualiza sola cada día.</p></div>';
}

async function cargar() {
  try {
    const r = await fetch('data/carreras.json?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status);
    datos = await r.json();
    pintar();
  } catch (e) {
    $('carreras').innerHTML = '<div class="card"><p>No se han podido cargar las carreras. Comprueba tu conexión y pulsa 🔄 Actualizar.</p></div>';
  }
}

$('f-proximas').onclick = () => { verTodas = false; guardarFiltro(); pintarFiltro(); pintar(); };
$('f-todas').onclick = () => { verTodas = true; guardarFiltro(); pintarFiltro(); pintar(); };
$('update-btn').onclick = async () => {
  $('update-btn').textContent = '🔄 Actualizando…';
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) await reg.update();
    }
    await cargar();
setInterval(cargar, 5 * 60 * 1000); // relee los datos sola cada 5 minutos
  } finally { $('update-btn').textContent = '🔄 Actualizar · v' + VERSION; }
};

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js?v=' + VERSION);
pintarFiltro();
cargar();
setInterval(cargar, 5 * 60 * 1000); // relee los datos sola cada 5 minutos
