// Descarga las carreras de galgos de hoy de Sporting Life (fuente pública, sin clave)
// y genera data/carreras.json. Si la fuente falla, no toca el JSON anterior.
import { writeFileSync, existsSync, readFileSync } from 'node:fs';

const UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml',
  'Accept-Language': 'en-GB,en;q=0.9'
};
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const espera = ms => new Promise(r => setTimeout(r, ms));

async function nextData(url) {
  // Reintentos: la fuente a veces responde 403/429 o tarda, sobre todo desde
  // los servidores de GitHub Actions. Sin reintentos, un solo tropiezo tumbaba
  // toda la actualización y la app se quedaba con las carreras del día anterior.
  let ultimo;
  for (let intento = 1; intento <= 3; intento++) {
    try {
      const r = await fetch(url, { headers: UA });
      if (!r.ok) throw new Error(url + ' -> ' + r.status);
      const html = await r.text();
      const m = html.match(/__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
      if (!m) throw new Error('Sin __NEXT_DATA__ en ' + url);
      return JSON.parse(m[1]).props.pageProps;
    } catch (e) {
      ultimo = e;
      if (intento < 3) await espera(intento * 5000);
    }
  }
  throw ultimo;
}

function parseOdds(s) { // "11/10" -> 2.1 ; "Evs" -> 2
  if (!s) return null;
  s = String(s).trim();
  if (/^evs$/i.test(s)) return 2;
  const m = s.match(/^(\d+)\/(\d+)$/);
  return m ? +(1 + (+m[1]) / (+m[2])).toFixed(2) : null;
}

function scoreDog(dog, race) {
  // Puntuación por forma reciente e historial. Sin cuotas en directo gratis:
  // se usa la forma (últimas posiciones), victorias, tiempos en esta pista/distancia
  // y resultados saliendo de este cajón.
  let pts = 0; const motivos = [];
  const prev = (dog.previous_results || []).filter(p => p.position > 0);
  const ultimas = prev.slice(0, 6);
  let victorias = 0, podios = 0;
  ultimas.forEach((p, i) => {
    const peso = 1 - i * 0.12;
    pts += Math.max(0, 7 - p.position) * 3 * peso;
    if (p.position === 1) victorias++;
    if (p.position <= 2) podios++;
  });
  if (victorias >= 2) motivos.push(`ha ganado ${victorias} de sus últimas ${ultimas.length} carreras`);
  else if (victorias === 1) motivos.push('viene de ganar una de sus últimas carreras');
  if (podios >= 3 && victorias < 2) motivos.push(`ha quedado entre los dos primeros en ${podios} de sus últimas ${ultimas.length}`);
  // Tiempos en esta pista y distancia
  const aqui = prev.filter(p => p.course_name === race.course_name && String(p.distance) === String(race.distance) && p.run_time);
  if (aqui.length) {
    const mejor = Math.min(...aqui.map(p => parseFloat(p.run_time)));
    dog._mejorAqui = mejor;
    pts += Math.min(12, aqui.length * 3);
    if (aqui.some(p => p.position === 1)) { pts += 8; motivos.push(`ya ha ganado en ${race.course_name} en esta distancia`); }
    else motivos.push(`conoce la pista de ${race.course_name}`);
  }
  // Cajón
  const cajon = prev.filter(p => p.trap_number === dog._trap);
  const cajonWins = cajon.filter(p => p.position === 1).length;
  if (cajonWins) { pts += cajonWins * 4; motivos.push(`ha ganado saliendo del cajón ${dog._trap}`); }
  // Cuota de pronóstico si la fuente la da
  if (dog._odds) { pts += Math.max(0, 30 - dog._odds * 6); }
  return { pts: Math.round(pts * 10) / 10, motivos };
}

async function main() {
  const hoy = new Date().toISOString().slice(0, 10);
  const idx = await nextData('https://www.sportinglife.com/greyhounds/racecards');
  const meetings = idx.meetings || [];
  // De madrugada la fuente aún no ha publicado las carreras del día y devuelve
  // la lista vacía: no es un fallo, se mantiene el JSON anterior y la siguiente
  // pasada (20 minutos) ya las trae. Antes esto salía con error y GitHub mandaba
  // el aviso de workflow fallido.
  if (!meetings.length) { console.warn('Sin reuniones publicadas todavía; se mantiene el JSON anterior'); return; }
  const fecha = meetings[0].meeting_summary.date;
  const todas = [];
  for (const m of meetings) for (const r of m.races) todas.push(r);
  // Solo carreras que aún no se han corrido (o de hoy si ya es tarde, para no dejar la app vacía)
  let pendientes = todas.filter(r => !/Final Result|Race Void/i.test(r.race_stage || ''));
  if (pendientes.length < 6) pendientes = todas.slice(-30);
  pendientes.sort((a, b) => a.time.localeCompare(b.time));
  console.log(`Fecha ${fecha}: ${todas.length} carreras, ${pendientes.length} por correr/últimas`);

  // Reutilizar carreras ya descargadas: permite refrescar cada 20 minutos sin
  // machacar la fuente; solo se piden las carreras nuevas.
  let previas = {};
  try {
    const ant = JSON.parse(readFileSync(new URL('../data/carreras.json', import.meta.url), 'utf8'));
    if (ant.fecha === fecha) for (const c of ant.carreras) previas[c.id] = c;
  } catch {}
  const carreras = [];
  const cola = [];
  for (const r of pendientes) {
    const id = r.race_summary_reference.id;
    if (previas[id]) carreras.push(previas[id]); else cola.push(r);
  }
  console.log('Reutilizadas', carreras.length, '· nuevas a descargar', cola.length);
  async function worker() {
    while (cola.length) {
      const r = cola.shift();
      const url = `https://www.sportinglife.com/greyhounds/racecards/${fecha}/${slug(r.course_name)}/racecard/${r.race_summary_reference.id}`;
      try {
        const pp = await nextData(url);
        const race = pp.race; if (!race || !race.runs?.length) continue;
        // Cuotas de pronóstico: "Nombre (11/10), Otro (N/A)"
        const forecast = {};
        (race.betting_forecast || '').split(/\),\s*/).forEach(part => {
          const m = part.match(/^(.*?)\s*\(([^)]*)\)?$/);
          if (m) forecast[m[1].trim()] = parseOdds(m[2]);
        });
        const galgos = race.runs.filter(x => !x.reserve).map(x => {
          const g = x.greyhound;
          const dog = { ...g, _trap: x.cloth_number, _odds: forecast[g.name] ?? null };
          const s = scoreDog(dog, r);
          return {
            cajon: x.cloth_number, nombre: g.name, edad: g.age ?? null,
            entrenador: g.trainer?.name || '', forma: g.formsummary?.display_text || '',
            cuota: dog._odds, mejorTiempoAqui: dog._mejorAqui ?? null,
            puntos: s.pts, motivos: s.motivos,
            ultimas: (g.previous_results || []).slice(0, 5).map(p => ({
              fecha: p.date, pista: p.course_name, distancia: p.distance, cajon: p.trap_number,
              posicion: p.position, tiempo: p.run_time || '', cuota: p.odds || '', categoria: p.race_class || ''
            }))
          };
        }).sort((a, b) => a.cajon - b.cajon);
        if (!galgos.length) continue;
        const orden = [...galgos].sort((a, b) => b.puntos - a.puntos);
        const total = galgos.reduce((s, g) => s + Math.max(1, g.puntos), 0);
        galgos.forEach(g => g.probabilidad = Math.round(100 * Math.max(1, g.puntos) / total));
        carreras.push({
          id: r.race_summary_reference.id, pista: r.course_name, hora: r.time, fecha,
          distancia: r.distance, categoria: r.race_class, nombre: r.name, estado: r.race_stage,
          galgos, recomendado: orden[0].nombre, segundo: orden[1]?.nombre || null
        });
      } catch (e) { console.warn('Fallo carrera', r.course_name, r.time, e.message); }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  carreras.sort((a, b) => a.hora.localeCompare(b.hora) || a.pista.localeCompare(b.pista));
  if (carreras.length < 3) throw new Error('Muy pocas carreras descargadas: ' + carreras.length);
  const salida = {
    actualizado: new Date().toISOString(), fecha, fuente: 'Sporting Life (sportinglife.com/greyhounds)',
    totalDia: todas.length, carreras
  };
  writeFileSync(new URL('../data/carreras.json', import.meta.url), JSON.stringify(salida, null, 1));
  console.log('OK', carreras.length, 'carreras guardadas');
}

main().catch(e => {
  // Fallo de la fuente: se mantiene el JSON anterior y se sale sin error para
  // que el workflow no marque fallo ni mande aviso; la siguiente pasada en
  // 20 minutos lo reintenta. El aviso queda en el registro de la ejecución.
  console.warn('AVISO:', e.message, existsSync(new URL('../data/carreras.json', import.meta.url)) ? '(se mantiene el JSON anterior)' : '');
});
