#!/usr/bin/env node
// scripts/build-catalog.js — genera data/recipes.json, el catálogo de recetas de la app (sin IA).
//
// Fuente: Wikilibros en español, libro "Artes culinarias" (es.wikibooks.org), ~1.000 recetas
// con licencia CC BY-SA 4.0. Las páginas usan la plantilla {{Artes culinarias/Datos de receta}}
// (comensales, tiempo, dificultad, ingredientes con {{ing|...}}, pasos numerados), así que se
// pueden parsear de forma fiable.
// Fotos: la de la propia receta o, si no tiene, la imagen principal del artículo de Wikipedia
// del plato (elegida por editores). Todas vienen de Wikimedia Commons con licencia libre; se
// guarda autor + licencia para mostrar la atribución, que es obligatoria.
//
// Recetas originales: scripts/originals/*.json (escritas para FridgeShot, propias) se añaden al
// catálogo con origin 'fridgeshot'. Formato: {name, meals, time, servings, difficulty 1-3,
// ingredients, lines, steps}.
// Fotos extra: si no hay foto en Commons/Wikipedia, se busca en Openverse (fotos CC de Flickr).
//
// Uso:  node scripts/build-catalog.js            (usa la caché de scripts/.cache si existe)
//       node scripts/build-catalog.js --refresh  (vuelve a descargar todo)
//
// Las APIs de Wikimedia limitan la frecuencia: el script espera 1,5 s entre peticiones y
// reintenta con backoff ante 429. Una descarga completa tarda ~3-4 minutos.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CACHE = path.join(__dirname, '.cache');
const OUT = path.join(ROOT, 'data', 'recipes.json');
const REFRESH = process.argv.includes('--refresh');
const UA = { 'User-Agent': 'FridgeShotCatalogBuilder/1.0 (offline recipe catalog build script)' };

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function api(host, params) {
  const url = `https://${host}/w/api.php?` + new URLSearchParams({ format: 'json', formatversion: '2', maxlag: '5', ...params });
  for (let attempt = 0; attempt < 8; attempt++) {
    await sleep(1500);
    const r = await fetch(url, { headers: UA });
    const text = await r.text();
    try { return JSON.parse(text); } catch {
      console.warn(`  ${host}: HTTP ${r.status}, reintento en ${10 * (attempt + 1)}s`);
      await sleep(10_000 * (attempt + 1));
    }
  }
  throw new Error(`${host}: demasiados reintentos`);
}

async function cached(name, fn) {
  const file = path.join(CACHE, name);
  if (!REFRESH && fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const data = await fn();
  fs.mkdirSync(CACHE, { recursive: true });
  saveJson(file, data);
  return data;
}

// ── 1. Descarga ────────────────────────────────────────────────────────────────
async function downloadWikibooks() {
  const host = 'es.wikibooks.org';
  const titles = [];
  let cont = {};
  do {
    const j = await api(host, { action: 'query', list: 'allpages', apprefix: 'Artes culinarias/Recetas/', aplimit: '500', apfilterredir: 'nonredirects', ...cont });
    titles.push(...j.query.allpages.map(p => p.title));
    cont = j.continue || null;
  } while (cont);
  console.log(`Wikilibros: ${titles.length} páginas`);
  const pages = [];
  for (let i = 0; i < titles.length; i += 50) {
    const j = await api(host, {
      action: 'query', prop: 'revisions|categories|pageimages', rvprop: 'content', rvslots: 'main',
      cllimit: 'max', piprop: 'name', titles: titles.slice(i, i + 50).join('|'),
    });
    for (const p of j.query.pages) {
      pages.push({
        title: p.title,
        cats: (p.categories || []).map(c => c.title.replace(/^Categoría:/, '')),
        image: p.pageimage || null,
        text: p.revisions?.[0]?.slots?.main?.content || '',
      });
    }
    process.stdout.write('.');
  }
  console.log();
  return pages;
}

// Imagen principal del artículo de Wikipedia (es) para cada título: { título: archivo }
async function wikipediaImages(titles) {
  const out = {};
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    const j = await api('es.wikipedia.org', { action: 'query', prop: 'pageimages', piprop: 'name', redirects: '1', titles: batch.join('|') });
    const alias = {};
    for (const n of [...(j.query.normalized || []), ...(j.query.redirects || [])]) alias[n.to] = n.from;
    for (const p of j.query.pages || []) {
      if (!p.pageimage) continue;
      let t = p.title;
      while (alias[t] && !batch.includes(t)) t = alias[t];
      out[t] = p.pageimage;
    }
    process.stdout.write('.');
  }
  console.log();
  return out;
}

// Fotos revisadas a mano que no muestran el plato (ilustraciones, lugares, otro plato).
const BAD_IMAGES = ['Stock_help', 'Allium_sativum', 'Hallstatt', 'HK_SW_', 'MedinaSidonia', 'Instant_miso_soup', 'Cherry_Vanilla_Malt',
  'Bandera_de', 'EspañaLoc', 'Pound_layer_cake', 'Iglesia', 'Escudo', 'Mapa', 'Plaza', 'Retrato'];
const isBadImage = f => BAD_IMAGES.some(b => f.replace(/ /g, '_').includes(b.replace(/ /g, '_')));

// Búsqueda en Commons por nombre del plato. Solo acepta un archivo cuyo nombre EMPIECE por el
// nombre del plato ("Pulpo a la gallega 2009.jpg" sí; "Iglesia colegial…" para "Colegial", no).
const STOP = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'con', 'en', 'al', 'a', 'y', 'o', 'estilo', 'olla', 'gm', 'microondas', 'receta', 'casero', 'casera']);
const words = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w));
const plain = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\.[a-z]+$/, '').replace(/[^a-z0-9]+/g, ' ').trim();
function goodSearchHit(name, file) {
  if (!/\.(jpe?g|png|webp)$/i.test(file) || isBadImage(file)) return false;
  return plain(file).startsWith(plain(name));
}
// Caché por clave: solo consulta las claves nuevas (p. ej. recetas originales añadidas después).
async function cachedLookup(name, keys, lookupOne) {
  const file = path.join(CACHE, name);
  const data = !REFRESH && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const todo = keys.filter(k => !(k in data));
  if (todo.length) console.log(`${name}: ${todo.length} consultas nuevas`);
  for (const [n, k] of todo.entries()) {
    data[k] = (await lookupOne(k)) ?? null;
    process.stdout.write(data[k] ? '+' : '.');
    if (n % 25 === 24) saveJson(file, data);   // guardado parcial: se puede interrumpir y seguir
  }
  if (todo.length) { saveJson(file, data); console.log(); }
  return data;
}

// Escritura atómica con reintentos: OneDrive/Dropbox bloquean a veces el archivo mientras sincronizan (EPERM).
function saveJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  for (let attempt = 0; ; attempt++) {
    try {
      fs.writeFileSync(tmp, JSON.stringify(data));
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      if (attempt >= 10 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500 * (attempt + 1));
    }
  }
}

async function commonsSearchOne(name) {
  const want = words(name);
  if (!want.length || want.length > 4) return null;
  const j = await api('commons.wikimedia.org', { action: 'query', list: 'search', srsearch: `${name} filetype:bitmap`, srnamespace: '6', srlimit: '10' });
  return (j.query?.search || []).map(h => h.title.replace(/^File:/, '')).find(t => goodSearchHit(name, t)) || null;
}

// Openverse (api.openverse.org): fotos CC agregadas, sobre todo de Flickr. Mismo criterio estricto:
// el título debe empezar por el nombre del plato. Solo Flickr (un único host que permitir en la CSP)
// y licencias que permiten uso comercial y modificación (by, by-sa, cc0, pdm).
// Fotos de Openverse revisadas a mano que no muestran el plato (personas, mesas, dibujos, otro plato).
// Los nombres de una sola palabra fallan mucho más: revisa sus fotos al añadir recetas nuevas.
const OV_REJECT = new Set(['Tortilla de atún', 'Crema de espinacas', 'Menemen', 'Tamagoyaki', 'Dutch baby', 'Patatas alioli', 'Tacos de carnitas', 'Pollo satay', 'Harira', 'Pulled pork', 'Tinga de pollo', 'Colegial', 'Gato Rojo', 'Moje', 'Pastela', 'Chapaleles', 'Dobladitas', 'Tahini', 'Pizza2',
  'Ratatouille 2', 'Escaldón', 'Brochetas de carne', 'Ajiaco', 'Salteña', 'Tiramisú', 'Arroz negro', 'Fideuá', 'Tarator', 'Ensaimada']);
const OV_LICENSES = { by: 'CC BY', 'by-sa': 'CC BY-SA', cc0: 'CC0', pdm: 'Dominio público' };
async function openverseOne(name) {
  if (!words(name).length || /\d/.test(name)) return null;
  const url = 'https://api.openverse.org/v1/images/?' + new URLSearchParams({ q: name, license: Object.keys(OV_LICENSES).join(','), source: 'flickr', page_size: '20', mature: 'false' });
  for (let attempt = 0; attempt < 5; attempt++) {
    await sleep(800);
    const r = await fetch(url, { headers: UA });
    if (r.status === 429) { await sleep(30_000 * (attempt + 1)); continue; }
    if (!r.ok) return null;
    const hit = ((await r.json()).results || []).find(x =>
      /^https:\/\/live\.staticflickr\.com\/.+_b\.jpg$/.test(x.url) && plain(x.title || '').startsWith(plain(name)) && !isBadImage(x.title || ''));
    if (!hit) return null;
    return {
      url: hit.url.replace(/_b\.jpg$/, '_z.jpg'),   // 640 px
      author: String(hit.creator || 'Autor desconocido').slice(0, 80),
      license: `${OV_LICENSES[hit.license] || hit.license.toUpperCase()}${hit.license_version && !['cc0', 'pdm'].includes(hit.license) ? ' ' + hit.license_version : ''}`,
      page: hit.foreign_landing_url,
      via: 'Flickr',
    };
  }
  return null;
}

// "Portada" para recetas sin foto: emoji + color del ingrediente que mejor representa el plato.
// Prioridad: pescado/marisco > carne > base del plato (pasta, arroz, legumbre…) > resto, en el orden de la receta.
const EMOJI = {
  'masa de pizza': '🍕', arándano: '🫐', mango: '🥭', 'pan de pita': '🫓', cruasán: '🥐', ñoqui: '🥔', quinoa: '🥣', cuscús: '🥣', 'fideos asiáticos': '🍜', nacho: '🌮', hummus: '🧆', requesón: '🧀', dátil: '🌰', chía: '🥣',
  gambas: '🦐', calamar: '🦑', sepia: '🦑', pulpo: '🐙', mejillón: '🦪', almeja: '🦪', salmón: '🐟', atún: '🐟', bacalao: '🐟',
  'pescado blanco': '🐟', sardina: '🐟', anchoa: '🐟', boquerón: '🐟', trucha: '🐟', dorada: '🐟', lubina: '🐟', caballa: '🐟', rape: '🐟',
  pollo: '🍗', pavo: '🍗', pato: '🍗', ternera: '🥩', 'carne picada': '🥩', cordero: '🥩', cabrito: '🥩', conejo: '🥩', cerdo: '🥓',
  beicon: '🥓', jamón: '🥓', lacón: '🥓', chorizo: '🌭', salchicha: '🌭', longaniza: '🌭', butifarra: '🌭', morcilla: '🌭', sobrasada: '🌭',
  pasta: '🍝', arroz: '🍚', lenteja: '🫘', garbanzo: '🫘', alubia: '🫘', 'tortilla de trigo': '🌯', hojaldre: '🥐', avena: '🥣',
  huevo: '🥚', queso: '🧀', leche: '🥛', yogur: '🥛', nata: '🥛', mantequilla: '🧈',
  patata: '🥔', tomate: '🍅', calabacín: '🥒', pepino: '🥒', berenjena: '🍆', champiñón: '🍄', seta: '🍄', zanahoria: '🥕',
  pimiento: '🫑', guindilla: '🌶️', maíz: '🌽', aguacate: '🥑', brócoli: '🥦', coliflor: '🥦', lechuga: '🥬', espinaca: '🥬',
  acelga: '🥬', col: '🥬', calabaza: '🎃', boniato: '🍠', cebolla: '🧅', puerro: '🧅', ajo: '🧄', guisante: '🫛', 'judía verde': '🫛',
  plátano: '🍌', manzana: '🍎', pera: '🍐', fresa: '🍓', naranja: '🍊', limón: '🍋', piña: '🍍', melocotón: '🍑', mango: '🥭',
  coco: '🥥', cereza: '🍒', uva: '🍇', kiwi: '🥝', chocolate: '🍫', cacao: '🍫', miel: '🍯', pan: '🍞', almendra: '🌰', nuez: '🌰',
};
const GROUP_COLOR = {
  'Pescado y marisco': '#1F6FA8', Carne: '#B3412E', 'Huevos y lácteos': '#C2901A', 'Verduras y hortalizas': '#3C8D4A',
  Despensa: '#9A6230', Fruta: '#C2457A', 'Especias y hierbas': '#5E7D2F',
};
const BASE = new Set(['pasta', 'arroz', 'lenteja', 'garbanzo', 'alubia', 'tortilla de trigo', 'hojaldre', 'avena']);
// Tipo de plato por la primera palabra del nombre (tiene prioridad sobre el ingrediente).
const DISH = [
  [/^(macarron|espagueti|tallarin|fideo|lasana|canelon|fettuccine|nyoqui|noqui|pasta)/, '🍝'], [/^(paella|arroz)/, '🥘'],
  [/^(ensalada|ensaladilla)/, '🥗'], [/^(sopa|crema|caldo|pure|potaje|cocido|guiso|estofado|gazpacho|salmorejo|porrusalda)/, '🍲'],
  [/^pizza/, '🍕'], [/^hamburguesa/, '🍔'], [/^(sandwich|bocadillo|croque|mollete|club)/, '🥪'], [/^(tostada|tosta)/, '🍞'],
  [/^(bizcocho|tarta|pastel|mug cake|muffin|magdalena)/, '🍰'], [/^(galleta|cookie)/, '🍪'], [/^(empanad)/, '🥟'],
  [/^(tortitas|pancake|crep)/, '🥞'], [/^gofre/, '🧇'], [/^(batido|zumo|smoothie)/, '🥤'], [/^(porridge|avena|bowl|granola)/, '🥣'],
  [/^(tortilla de patata|tortilla espanola)/, '🍳'], [/^(huevo|revuelto)/, '🍳'],
];
function recipeArt(r) {
  const dish = DISH.find(([re]) => re.test(plain(r.name)))?.[1];
  if (dish) {
    const main = r.ingredients.find(i => GROUP_OF[i] === 'Pescado y marisco') || r.ingredients.find(i => GROUP_OF[i] === 'Carne') || r.ingredients.find(i => GROUP_OF[i]);
    return { e: dish, c: GROUP_COLOR[GROUP_OF[main]] || '#5B4B9E' };
  }
  // 1º: el ingrediente que aparece antes en el nombre ("Lentejas con chorizo" → lenteja)
  const nm = ' ' + plain(r.name) + ' ';
  const inName = Object.keys(EMOJI).map(i => ({ i, at: nm.search(new RegExp(`\\s${plain(i)}(e?s)?\\s`)) }))
    .filter(x => x.at >= 0).sort((a, b) => a.at - b.at)[0]?.i;
  if (inName) return { e: EMOJI[inName], c: GROUP_COLOR[GROUP_OF[inName]] || '#5B4B9E' };
  const ings = r.ingredients.filter(i => EMOJI[i]);
  const pick = ings.find(i => GROUP_OF[i] === 'Pescado y marisco') || ings.find(i => GROUP_OF[i] === 'Carne')
    || ings.find(i => BASE.has(i)) || (/^(tostada|bizcoch|torta|galleta|magdalena|muffin|crep|gofre|tortita)/i.test(r.name) ? null : ings[0]);
  if (!pick) return { e: r.meals.length === 1 && r.meals[0] === 'desayuno' ? '🥐' : '🍽️', c: '#5B4B9E' };
  return { e: EMOJI[pick], c: GROUP_COLOR[GROUP_OF[pick]] || '#5B4B9E' };
}

// Recetas escritas para FridgeShot (texto propio).
function loadOriginals() {
  const dir = path.join(__dirname, 'originals');
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
    for (const r of JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))) {
      const ingredients = [...new Set(r.ingredients.map(normIng).filter(i => i && !BASICS.has(i)))];
      if (!r.name || !r.meals?.length || !ingredients.length || r.lines?.length < 2 || !r.steps?.length) {
        console.warn(`  original descartada (incompleta): ${r.name} [${f}]`);
        continue;
      }
      out.push({
        id: slug(r.name), name: r.name, meals: r.meals.filter(m => ['desayuno', 'comida', 'cena'].includes(m)),
        time: r.time || null, servings: r.servings || null, difficulty: { 1: 1, 2: 3, 3: 5 }[r.difficulty] || null,
        ingredients, lines: r.lines, steps: r.steps, source: 'fridgeshot', origin: 'fridgeshot', region: null,
        _img: null, _wp: null,
      });
    }
  }
  return out;
}

// Miniatura + autor + licencia de cada archivo de Commons: { archivo: {url, author, license, page} }
async function commonsInfo(files) {
  const out = {};
  for (let i = 0; i < files.length; i += 50) {
    const j = await api('commons.wikimedia.org', {
      action: 'query', prop: 'imageinfo', iiprop: 'url|extmetadata|mime', iiurlwidth: '640',
      iiextmetadatafilter: 'Artist|LicenseShortName|UsageTerms', titles: files.slice(i, i + 50).map(f => `File:${f}`).join('|'),
    });
    const alias = {};
    for (const n of j.query.normalized || []) alias[n.to] = n.from;
    for (const p of j.query.pages || []) {
      const ii = p.imageinfo?.[0];
      if (!ii || !/^image\/(jpeg|png|webp)/.test(ii.mime)) continue;
      const m = ii.extmetadata || {};
      const name = (alias[p.title] || p.title).replace(/^File:/, '');
      out[name] = {
        url: (ii.thumburl || ii.url).split('?')[0],
        author: stripHtml(m.Artist?.value || '').slice(0, 80) || 'Autor desconocido',
        license: m.LicenseShortName?.value || m.UsageTerms?.value || 'Licencia libre',
        page: ii.descriptionurl,
      };
    }
    process.stdout.write('.');
  }
  console.log();
  return out;
}

// ── 2. Limpieza de wikitexto ───────────────────────────────────────────────────
const stripHtml = s => s.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

// {{ing|nombre|texto}} → marcador ⟦nombre¦texto⟧ (se protege antes de partir por "|")
const markIng = s => s.replace(/\{\{\s*ing\s*\|([^{}|]*)(?:\|([^{}]*))?\}\}/gi, (_, a, b) => `⟦${a.trim()}¦${(b || a).trim()}⟧`);

function cleanText(s) {
  s = s.replace(/<!--[\s\S]*?-->/g, '').replace(/<ref[^>]*\/>/gi, '').replace(/<ref[\s\S]*?<\/ref>/gi, '');
  s = s.replace(/⟦[^¦⟧]*¦([^⟧]*)⟧/g, '$1');
  for (let k = 0; k < 5; k++) s = s.replace(/\{\{[^{}]*\}\}/g, '');
  s = s.replace(/\[\[(?:Archivo|File|Imagen|Image|Categoría|Category):[^\]]*\]\]/gi, '');
  s = s.replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, '$1').replace(/\[\[([^\]]*)\]\]/g, '$1');
  s = s.replace(/\[https?:\/\/\S+\s+([^\]]*)\]/g, '$1').replace(/\[https?:\/\/\S+\]/g, '');
  s = s.replace(/'''?/g, '').replace(/<br\s*\/?>/gi, ' ');
  // Plantillas mal cerradas ("{{ing|vinagre}") y paréntesis que quedan vacíos al quitar plantillas
  s = s.replace(/\{\{(?:[^{}|]*\|)?([^{}|]*)\}?/g, '$1').replace(/\}\}/g, '');
  s = s.replace(/\(\s*\)/g, '').replace(/\s+([,.;:])/g, '$1').replace(/\s{2,}/g, ' ');
  return stripHtml(s);
}

function templateParams(text) {
  const start = text.search(/\{\{\s*Artes culinarias\/Datos de receta/i);
  if (start < 0) return null;
  // Fin de la plantilla: equilibrar llaves (dentro solo quedan {{...}} que no son ing)
  let depth = 0, end = text.length;
  for (let i = start; i < text.length - 1; i++) {
    if (text[i] === '{' && text[i + 1] === '{') { depth++; i++; }
    else if (text[i] === '}' && text[i + 1] === '}') { depth--; i++; if (depth === 0) { end = i - 1; break; } }
  }
  const body = text.slice(start, end);
  const params = {};
  const re = /\n\s*\|\s*([a-záéíóúñ ]+?)\s*=/gi;
  const marks = [...body.matchAll(re)];
  marks.forEach((m, idx) => {
    const from = m.index + m[0].length;
    const to = idx + 1 < marks.length ? marks[idx + 1].index : body.length;
    params[m[1].toLowerCase().trim()] = body.slice(from, to).trim();
  });
  return { params, after: text.slice(end + 2) };
}

function parseMinutes(s) {
  s = cleanText(s || '').toLowerCase();
  if (!s) return null;
  let min = 0, found = false;
  const h = s.match(/(\d+(?:[.,]\d+)?)\s*(?:h\b|horas?)/);
  if (h) { min += parseFloat(h[1].replace(',', '.')) * 60; found = true; }
  if (/hora y media|h y media/.test(s)) { min += 30; }
  const m = s.match(/(\d+)\s*(?:min|minutos?|')/);
  if (m) { min += parseInt(m[1], 10); found = true; }
  // Número suelto: minutos. Los de 1-4 son casi siempre horas mal escritas → mejor sin tiempo que "2 min"
  if (!found && /^\d+$/.test(s)) { min = parseInt(s, 10); found = min > 4; }
  if (!found && /media hora/.test(s)) { min = 30; found = true; }
  if (!found && /(un|una) hora/.test(s)) { min = 60; found = true; }
  if (/d[ií]as?\b/.test(s) && !h && !m) return null;
  return found && min > 0 && min <= 24 * 60 ? Math.round(min) : null;
}

// ── 3. Ingredientes: normalización y grupos ────────────────────────────────────
const SYNONYMS = {
  'cebolleta': 'cebolla', 'cebolletas': 'cebolla', 'grelo': 'col', 'grelos': 'col', 'chipotle': 'guindilla', 'fideo de arroz': 'fideos asiáticos', 'fideo chino': 'fideos asiáticos', 'fideos de arroz': 'fideos asiáticos', 'fideos chinos': 'fideos asiáticos', 'oblea de gyoza': 'harina', 'arándanos': 'arándano', 'ñoquis': 'ñoqui', 'nachos': 'nacho',
  'papa': 'patata', 'papas': 'patata', 'patatas': 'patata', 'aceite de oliva': 'aceite', 'aceite de girasol': 'aceite',
  'aceite vegetal': 'aceite', 'huevos': 'huevo', 'yema': 'huevo', 'yemas': 'huevo', 'clara': 'huevo', 'claras': 'huevo',
  'tomates': 'tomate', 'jitomate': 'tomate', 'cebollas': 'cebolla', 'cebolleta': 'cebolla', 'pimientos': 'pimiento',
  'pimiento rojo': 'pimiento', 'pimiento verde': 'pimiento', 'morrón': 'pimiento', 'ajos': 'ajo', 'frijol': 'alubia',
  'frijoles': 'alubia', 'judías': 'alubia', 'judía': 'alubia', 'alubias': 'alubia', 'porotos': 'alubia', 'poroto': 'alubia',
  'garbanzos': 'garbanzo', 'lentejas': 'lenteja', 'guisantes': 'guisante', 'arvejas': 'guisante', 'arveja': 'guisante',
  'ejote': 'judía verde', 'ejotes': 'judía verde', 'judías verdes': 'judía verde', 'vainita': 'judía verde', 'chaucha': 'judía verde',
  'zanahorias': 'zanahoria', 'champiñones': 'champiñón', 'setas': 'seta', 'hongos': 'seta', 'calabacines': 'calabacín',
  'zapallito': 'calabacín', 'zapallo': 'calabaza', 'berenjenas': 'berenjena', 'espinacas': 'espinaca', 'puerros': 'puerro',
  'nata': 'nata', 'crema de leche': 'nata', 'crema': 'nata', 'manteca': 'mantequilla', 'margarina': 'mantequilla',
  'queso rallado': 'queso', 'queso fresco': 'queso', 'queso parmesano': 'queso', 'parmesano': 'queso', 'mozzarella': 'queso',
  'pollos': 'pollo', 'pechuga de pollo': 'pollo', 'pechuga': 'pollo', 'gallina': 'pollo', 'carne de res': 'ternera',
  'res': 'ternera', 'vaca': 'ternera', 'carne picada': 'carne picada', 'carne molida': 'carne picada', 'carne': 'ternera',
  'cerdo': 'cerdo', 'lomo': 'cerdo', 'costilla': 'cerdo', 'costillas': 'cerdo', 'panceta': 'beicon', 'bacon': 'beicon',
  'tocino': 'beicon', 'jamón serrano': 'jamón', 'jamón york': 'jamón', 'jamón cocido': 'jamón', 'langostinos': 'gambas',
  'langostino': 'gambas', 'gamba': 'gambas', 'camarones': 'gambas', 'camarón': 'gambas', 'almejas': 'almeja',
  'mejillones': 'mejillón', 'calamares': 'calamar', 'limones': 'limón', 'naranjas': 'naranja', 'manzanas': 'manzana',
  'plátanos': 'plátano', 'banana': 'plátano', 'guineo': 'plátano', 'aceitunas': 'aceituna', 'olivas': 'aceituna',
  'pimienta negra': 'pimienta', 'pimienta blanca': 'pimienta', 'pimentón dulce': 'pimentón', 'pimentón picante': 'pimentón',
  'ají': 'guindilla', 'chile': 'guindilla', 'chiles': 'guindilla', 'ají amarillo': 'guindilla', 'ají panca': 'guindilla',
  'arroz blanco': 'arroz', 'fideos': 'pasta', 'macarrones': 'pasta', 'espaguetis': 'pasta', 'tallarines': 'pasta',
  'spaghetti': 'pasta', 'harina de trigo': 'harina', 'pan rallado': 'pan rallado', 'miga de pan': 'pan', 'pan duro': 'pan',
  'vino blanco': 'vino', 'vino tinto': 'vino', 'caldo de pollo': 'caldo', 'caldo de carne': 'caldo', 'caldo de verduras': 'caldo',
  'pastilla de caldo': 'caldo', 'cubito de caldo': 'caldo', 'perejil fresco': 'perejil', 'hierbabuena': 'menta',
  'maíz': 'maíz', 'choclo': 'maíz', 'elote': 'maíz', 'palta': 'aguacate', 'atún en lata': 'atún', 'bonito': 'atún',
  'merluza': 'pescado blanco', 'pescadilla': 'pescado blanco', 'pescado': 'pescado blanco', 'leche entera': 'leche',
  'yogures': 'yogur', 'yogurt': 'yogur', 'nueces': 'nuez', 'almendras': 'almendra', 'pasas': 'pasa', 'repollo': 'col',
  'lombarda': 'col', 'pepinos': 'pepino', 'lechugas': 'lechuga', 'chorizos': 'chorizo', 'salchichas': 'salchicha',
  'limon': 'limón', 'champiñon': 'champiñón', 'champignon': 'champiñón', 'champignones': 'champiñón', 'maizena': 'maicena',
  'fideo': 'pasta', 'macarrón': 'pasta', 'piñones': 'piñón', 'carne de cerdo': 'cerdo', 'chuletas de cerdo': 'cerdo', 'chuleta de cerdo': 'cerdo',
  'queso mozzarella': 'queso', 'clavo de olor': 'clavo', 'paprika': 'pimentón', 'cebollín': 'cebolla', 'cebolla china': 'cebolla',
  'cebolla morada': 'cebolla', 'chalota': 'cebolla', 'habichuelas': 'judía verde', 'camote': 'boniato', 'batata': 'boniato',
  'salsa de tomate': 'tomate frito', 'pasta de tomate': 'tomate frito', 'tomate triturado': 'tomate', 'soya': 'salsa de soja',
  'sillao': 'salsa de soja', 'salsa de soya': 'salsa de soja', 'maní': 'cacahuete', 'ajonjolí': 'sésamo', 'manteca de cerdo': 'manteca de cerdo',
  'polvo para hornear': 'levadura', 'polvo de hornear': 'levadura', 'jalapeño': 'guindilla', 'ñora': 'pimiento', 'kión': 'jengibre',
  'choclo desgranado': 'maíz', 'harina de maíz': 'harina de maíz', 'perejil picado': 'perejil', 'ternasco': 'cordero', 'jarrete': 'ternera',
  'pan de molde': 'pan', 'queso crema': 'queso', 'pimiento choricero': 'pimiento', 'tinta de calamar': 'calamar',
  'cheddar': 'queso', 'manchego': 'queso', 'feta': 'queso', 'ricotta': 'queso', 'burrata': 'queso', 'gorgonzola': 'queso', 'roquefort': 'queso', 'emmental': 'queso', 'gouda': 'queso', 'mascarpone': 'queso', 'queso de cabra': 'queso', 'queso azul': 'queso', 'zucchini': 'calabacín', 'rúgula': 'rúcula', 'fideuá': 'pasta', 'rebollones': 'seta', 'rebollón': 'seta', 'níscalos': 'seta', 'níscalo': 'seta', 'boletus': 'seta', 'gírgolas': 'seta', 'chorizo picante': 'chorizo', 'atún claro': 'atún',
  'base de pizza': 'masa de pizza', 'masa para pizza': 'masa de pizza',
  'boquerones': 'boquerón', 'azúcar moreno': 'azúcar', 'azúcar glas': 'azúcar', 'sal gruesa': 'sal', 'agua caliente': 'agua', 'agua fría': 'agua',
};
const ALIAS_SKIP = new Set(['tinta de calamar', 'oblea de gyoza', 'crema', 'res', 'carne', 'pasta de tomate', 'fideo', 'fideos']);
const IGNORE = new Set(['opcional', 'al gusto', 'hielo', 'agua', 'sal']);
// Básicos que se suponen en cualquier cocina: no cuentan como "te falta".
const BASICS = new Set(['sal', 'agua', 'aceite', 'pimienta', 'azúcar', 'vinagre', 'harina']);

const GROUPS = {
  'Verduras y hortalizas': ['tomate', 'cebolla', 'ajo', 'pimiento', 'patata', 'zanahoria', 'calabacín', 'berenjena', 'espinaca', 'lechuga', 'pepino', 'puerro', 'champiñón', 'seta', 'calabaza', 'col', 'coliflor', 'brócoli', 'judía verde', 'guisante', 'apio', 'alcachofa', 'espárrago', 'maíz', 'aguacate', 'nabo', 'remolacha', 'boniato', 'haba', 'acelga', 'rábano', 'yuca', 'guindilla', 'rúcula', 'brote de soja'],
  'Carne': ['pollo', 'ternera', 'cerdo', 'carne picada', 'cordero', 'conejo', 'pavo', 'chorizo', 'jamón', 'beicon', 'morcilla', 'salchicha', 'longaniza', 'butifarra', 'hígado', 'pato', 'cabrito', 'chicharrón', 'lacón', 'sobrasada'],
  'Pescado y marisco': ['pescado blanco', 'bacalao', 'atún', 'salmón', 'sardina', 'anchoa', 'boquerón', 'gambas', 'calamar', 'sepia', 'pulpo', 'mejillón', 'almeja', 'surimi', 'trucha', 'dorada', 'lubina', 'caballa', 'rape'],
  'Huevos y lácteos': ['huevo', 'leche', 'queso', 'nata', 'mantequilla', 'yogur', 'requesón'],
  'Despensa': ['arroz', 'pasta', 'pan', 'pan rallado', 'garbanzo', 'lenteja', 'alubia', 'aceituna', 'caldo', 'tomate frito', 'harina', 'avena', 'levadura', 'maicena', 'mayonesa', 'mostaza', 'ketchup', 'vino', 'cerveza', 'almendra', 'nuez', 'pasa', 'cacao', 'chocolate', 'miel', 'mermelada', 'piñón', 'cacahuete', 'maní', 'sésamo', 'ajonjolí', 'tortilla de trigo', 'hojaldre', 'masa quebrada', 'leche de coco', 'quinoa', 'cuscús', 'chía', 'hummus', 'tahini', 'pan de pita', 'crema de cacahuete', 'ñoqui', 'nacho', 'fideos asiáticos', 'cruasán', 'whisky', 'vodka', 'masa de pizza'],
  'Fruta': ['limón', 'naranja', 'manzana', 'plátano', 'pera', 'fresa', 'piña', 'melocotón', 'uva', 'mango', 'coco', 'cereza', 'kiwi', 'higo', 'arándano', 'dátil'],
  'Especias y hierbas': ['perejil', 'laurel', 'pimentón', 'orégano', 'comino', 'canela', 'cilantro', 'azafrán', 'tomillo', 'romero', 'albahaca', 'menta', 'nuez moscada', 'clavo', 'jengibre', 'cúrcuma', 'anís', 'vainilla', 'curry', 'eneldo'],
};
const GROUP_OF = Object.fromEntries(Object.entries(GROUPS).flatMap(([g, list]) => list.map(i => [i, g])));

function normIng(raw) {
  let s = raw.toLowerCase().replace(/#.*$/, '').replace(/[()]/g, '').replace(/\s+/g, ' ').trim();
  if (SYNONYMS[s]) return SYNONYMS[s];
  if (GROUP_OF[s] || BASICS.has(s)) return s;
  // plural simple: "zanahorias" → "zanahoria", "limones" → "limón" (si el singular es conocido)
  const sing = [s.replace(/es$/, ''), s.replace(/s$/, '')].find(x => x !== s && (GROUP_OF[x] || SYNONYMS[x]));
  if (sing) return SYNONYMS[sing] || sing;
  // Prefijo conocido más largo: "carne picada de cerdo" → "carne picada", "jamón picado" → "jamón"
  const w = s.split(' ');
  for (let n = w.length - 1; n >= 1; n--) {
    const pre = w.slice(0, n).join(' ');
    if (SYNONYMS[pre] || GROUP_OF[pre] || BASICS.has(pre)) return SYNONYMS[pre] || pre;
  }
  return s;
}

// Para páginas sin {{ing}}: buscar ingredientes conocidos dentro de cada línea
const KNOWN = [...new Set([...Object.keys(GROUP_OF), ...Object.keys(SYNONYMS), ...BASICS])].sort((a, b) => b.length - a.length);
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const deaccent = s => s.normalize('NFD').replace(/n\u0303/g, 'ñ').replace(/[\u0300-\u036f]/g, '');
// Sin tildes y con plural opcional: "oregano", "fresas", "habas", "cominos" también cuentan
const KNOWN_RE = KNOWN.map(k => [k, new RegExp(`(^|[^a-zñü])${escapeRe(deaccent(k))}(?:e?s)?($|[^a-zñü])`, 'i')]);
// Frases donde un ingrediente conocido no es el ingrediente: "aceite de maíz", "vinagre de vino", "hojas de plátano"…
const SCAN_FIX = [
  [/aceite (de|con) [a-zñ]+/g, 'aceite'], [/vinagre de [a-zñ]+/g, 'vinagre'], [/hojas? de (platano|bijao|maiz|parra)/g, ''],
  [/chiles? pasas?/g, 'guindilla'], [/pasta (bona|brisa|quebrada|de hojaldre|de [a-z]+ para)/g, 'masa'], [/mosto de vino/g, 'mosto'],
  [/tortillas? de harina/g, 'tortilla de trigo'], [/para acompañar.*$/g, ''], [/fondo de [a-z]+/g, 'caldo'],
  [/(huevo|pimiento|tomate|cebolla|ajo) (en|de) polvo/g, ''], [/al gusto|opcional/g, ''],
  [/\([^)]*(sustitu|puede|sugerid|opcional|en el pan|si no|en su defecto|si se prefiere|o bien)[^)]*\)/g, ' '], // notas: "(puede sustituirse por medio pollo)"
  [/huevos? de (gallina|codorniz|campo|corral)/g, 'huevo'], [/pechugas? de pavo/g, 'pavo'], [/(carne|dulce) de membrillo/g, 'membrillo'], [/carne de (cerdo|cordero|conejo|pollo|pavo|ternera|res)/g, '$1'],
  [/lomos? de (bacalao|merluza|salmon|atun|pescado|dorada|lubina|rape)/g, '$1'], [/levadura (fresca )?de (cerveza|panaderia)/g, 'levadura'],
  [/panes? de levadura/g, 'levadura'], [/pasta de (achiote|curry|miso|sesamo|ajo|aji|guindilla|pimiento)/g, ''],
  [/(sobre de )?crema de (vinagre|balsamico|champiñon(es)?|[a-z]+ en polvo)/g, ''], [/harina de (papa|patata|yuca)/g, 'harina'],
];
// "caldo de carne o pollo", "pastilla de caldo de pollo" → solo "caldo" (el pollo no es un ingrediente de la receta)
const BROTH_RE = /\b(caldo|cubitos? de caldo|pastillas? de caldo)((\s+(de|o|y)\s+)(carne|pollo|pescado|verduras?|ave|gallina|ternera|cocido|jamón|marisco|vaca|res|cerdo))+/gi;
function scanLine(line) {
  let rest = deaccent(line.toLowerCase().replace(BROTH_RE, 'caldo'));
  for (const [re, to] of SCAN_FIX) rest = rest.replace(re, to);
  const found = [];
  for (const [k, re] of KNOWN_RE) if (re.test(rest)) { found.push(normIng(k)); rest = rest.replace(re, '$1 $2'); }
  return found;
}

// ── 4. Clasificación: desayuno / comida / cena ─────────────────────────────────
const EXCLUDE_CATS = new Set(['Postre', 'Bebidas', 'Bebidas alcohólicas', 'Salsa', 'Tarta', 'Conservación', 'Bechamel', 'Flan', 'Vino', 'Cócteles', 'Licores', 'Helados', 'Mermeladas', 'Dulces de Venezuela']);
const EXCLUDE_TITLE = /\b(salsa|mermelada|licor|helado|compota|almíbar|cóctel|coctel|ponche|sangría|horchata|zumo|jugo|jarabe|refresco|limonada|batido de|aguardiente|mistela|vermut|conserva|encurtid|aceitunas?|mojo|alioli|ajoaceite|bechamel|mayonesa|vinagreta|aliño|adobo|adobado|turrón|mazapán|flan|natillas|arroz con leche|pudin|pudding|mousse|tarta|pastel|bombón|caramelo|dulce de|chicha|agua de|té |café|infusión|masa para|masa de|bizcocho borracho|sorbete|granizado|caldo de|fondo de|leche frita|crema catalana|torrijas|galletas? de navidad)\b/i;
const BREAKFAST_CATS = new Set(['Bizcocho', 'Pan', 'Recetas de pan', 'Avena', 'Panificadora', 'Desayuno', 'Desayunos']);
const BREAKFAST_TITLE = /\b(tostadas?|magdalenas?|churros?|porras|bizcochos?|tortitas?|crepes?|crêpes?|filloas?|porridge|gachas|avena|batido|huevos? revueltos?|sándwich|sandwich|mollete|pan con tomate|pan tumaca|galletas?|rosquillas?|rosquetes?|ensaimadas?|croissants?|cruasán|muffins?|granola|yogur|bollos?|panecillos?|buñuelos?|arepas?|empanadillas? dulces?|tortas? de aceite|pan de|pan casero|pan integral|bagels?|gofres?|waffles?|tortilla francesa|huevos? fritos?|huevos? pasados?|huevos? cocidos?|migas)\b/i;
const HEAVY_CATS = new Set(['Legumbres', 'Platos de arroz', 'Arroz', 'Garbanzos', 'Lentejas', 'Judías', 'Recetas en olla a presión']);
const HEAVY_TITLE = /\b(cocido|fabada|potaje|paella|arroz|guiso|guisado|estofado|lentejas|garbanzos|alubias|judiones|callos|olla|puchero|caldereta|asado|fideuá|migas|gazpacho manchego|cordero|cabrito|lechazo|rabo|carrillada|pote|escudella|feijoada|chili)\b/i;

const HARD_EXCLUDE = /\b(salsa|flan|borracho|tocino de cielo|relleno|para sushi|arroz para|masa|natillas|tarta|mousse|helado|mermelada|licor|leche de|regañás|picatostes|croutons|caldo|fondo|sofrito|arroz con leche|dulce de leche|suspiros?|merengue|pasta brisa|pasta quebrada|hojaldre|arreglos|crema de mantequilla|crema inglesa|crema bávara|crema de limón|almíbar|glaseado|cobertura)\b/i;
const MAIN_CATS = new Set(['Primer plato', 'Segundo plato', 'Plato único', 'Plato de destino']);
// Bebidas, chucherías, compotas y postres que no son desayuno, comida ni cena
const NOT_A_MEAL = /\b(bebida|refresco|naranjada|limonada|c[óo]cteles?|guarapita|submarino|papel[óo]n|atol|gominolas?|caramelo|confitura|crema pastelera|membrillos?|yemas|huevos reales|trufas|melocotones|peras al vino|manzanas asadas|wonderful|sour)\b/i;
// Desayuno solo con prueba clara: el nombre EMPIEZA por algo típico de desayuno
const BREAKFAST_START = /^(tostadas?|magdalenas?|churros?|porras|bizcoch|tortitas?|crepes?|cr[êe]pes?|filloas?|frixuelos?|porridge|gachas|avena|batido|huevos? (revueltos?|fritos?|pasados?|cocidos?|a la plancha)|revuelto|tortilla francesa|s[áa]ndwich|club sandwich|mollete|pan( |$)|panecillos?|galletas?|rosquill|rosquetes?|ensaimadas?|croissants?|cruas[áa]n|muffins?|granola|yogur|bollos?|bu[ñn]uelos?|arepas?|cocas?( |$)|mona( |$)|rollos?( |$)|fritillas?|orelletes?|mantecados?|polvorones?|pastelitos?|rosegones?|tortas?( |$)|dobladitas?|quesadilla|congretes?|leicaj|jal[áa]|chip[áa]|gofres?|waffles?|bagels?|pain )/i;
const SAVORY_BREAKFAST = /^(huevos?|revuelto|tortilla|s[áa]ndwich|club|arepa|quesadilla|crep|pan (de|con) tomate|tostadas?)/i;
const SAVORY_NAME = /\b(verduras?|cebolla|tomate|espinacas?|pimientos?|sardinas?|carne|at[úu]n|bacalao|jam[óo]n|chorizo|pollo|queso)\b/i;
const SAVORY_VEG = new Set(['cebolla', 'tomate', 'espinaca', 'guisante', 'pimiento', 'calabacín', 'berenjena', 'acelga', 'puerro', 'col', 'alcachofa']);

// Revisadas a mano: no son un plato (postre, condimento), el texto está incompleto o duplican otra receta
const DROP_TITLES = new Set(['Tiramisú', 'Tahini', 'Chorizo al infierno', 'Suquet', 'Migas de pastor']);

function classify(title, cats, ingredients) {
  if (DROP_TITLES.has(title.split('/').pop().trim())) return [];
  const c = new Set(cats);
  const name = title.toLowerCase().trim();
  if (HARD_EXCLUDE.test(name) || NOT_A_MEAL.test(name) || name.length < 4) return [];
  const isMain = [...c].some(x => MAIN_CATS.has(x));
  const meatFish = ingredients.some(i => ['Carne', 'Pescado y marisco'].includes(GROUP_OF[i]));
  const heavy = [...c].some(x => HEAVY_CATS.has(x)) || HEAVY_TITLE.test(name);
  const startsBreakfast = BREAKFAST_START.test(name) && !heavy;
  const breakfastCat = [...c].some(x => BREAKFAST_CATS.has(x)) && !isMain && !meatFish;
  const sweet = !isMain && !meatFish
    && ingredients.some(i => ['azúcar', 'miel', 'chocolate', 'cacao', 'leche condensada'].includes(i))
    && !ingredients.some(i => ['cebolla', 'ajo', 'pimiento', 'tomate'].includes(i));

  // Dulces: solo si son de desayuno (bizcochos, rosquillas, magdalenas…); el resto son postres
  if (sweet) return startsBreakfast || breakfastCat ? ['desayuno'] : [];
  const excluded = [...c].some(x => EXCLUDE_CATS.has(x)) || EXCLUDE_TITLE.test(name);
  if (excluded) return startsBreakfast ? ['desayuno'] : [];
  // Salados de desayuno (huevos, sándwich, arepa…) también valen para cenar; los que llevan
  // carne, pescado o verdura (cocas de verduras, pan de carne, torta de sardinas…) son comida/cena
  if (startsBreakfast) {
    if (SAVORY_BREAKFAST.test(name)) return ['desayuno', 'cena'];
    if (meatFish || ingredients.some(i => SAVORY_VEG.has(i)) || SAVORY_NAME.test(name)) return ['comida', 'cena'];
    return ['desayuno'];
  }
  return heavy ? ['comida'] : ['comida', 'cena'];
}

// ── 5. Parseo de cada receta ───────────────────────────────────────────────────
const slug = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

// Títulos de Wikilibros con sufijo numérico: nombre visible mejor, mismo id (URLs estables)
const DISPLAY_NAME = { 'Pizza2': 'Pizza casera de masa rápida', 'Ratatouille 2': 'Ratatouille con alubias', 'Arroz al vino 2': 'Arroz al vino con caldo de cocido', 'Bizcocho 1 2 3': 'Bizcocho 1-2-3' };

function parseRecipe(page) {
  const name = page.title.split('/').pop().trim();
  const marked = markIng(page.text);
  const tp = templateParams(marked);
  if (!tp) return null;
  const { params, after } = tp;

  const ingLines = (params.ingredientes || '').split('\n').map(l => l.trim()).filter(l => /^[*#]/.test(l));
  const lines = [], ings = new Set();
  for (const l of ingLines) {
    const tagged = [...l.matchAll(/⟦([^¦⟧]*)¦/g)].map(m => normIng(m[1]));
    const text = cleanText(l.replace(/^[*#:\s]+/, ''));
    if (!text || text.length > 160 || !/[a-zñ0-9]/i.test(text)) continue;
    lines.push(text);
    // Etiquetas {{ing}} + escaneo de la línea: las etiquetas a veces cubren solo una palabra ("Pan" de "Pan rallado")
    for (const i of [...tagged, ...scanLine(text)]) if (i && !IGNORE.has(i) && i.length < 30) ings.add(i);
  }

  let procText = params.procedimiento || params.preparación || params.preparacion || '';
  if (!cleanText(procText)) {
    const sec = after.match(/==+\s*(?:Prepara|Elabora|Procedimiento|Modo de prepara)[^=]*==+([\s\S]*?)(?:\n==|$)/i);
    if (sec) procText = sec[1];
  }
  let steps = procText.split('\n').filter(l => /^\s*#/.test(l)).map(l => cleanText(l.replace(/^\s*#+[:*]?/, '')));
  if (!steps.length) steps = procText.split(/\n\s*\n|\n\*/).map(cleanText);
  steps = steps.filter(s => s.length > 8);

  if (lines.length < 2 || ings.size < 2 || !steps.length) return null;
  const meals = classify(name, page.cats, [...ings]);
  if (!meals.length) return null;

  const servings = parseInt(cleanText(params.comensales || '').match(/\d+/)?.[0] || '', 10) || null;
  const difficulty = Math.min(5, Math.max(1, parseInt(cleanText(params.dificultad || '').match(/\d/)?.[0] || '', 10) || 0)) || null;
  const imgFile = page.image || marked.match(/\[\[(?:Archivo|File|Imagen|Image):([^|\]]+)/i)?.[1]?.trim() || null;
  const wikipedia = marked.match(/\{\{\s*wikipedia\s*\|([^}|]+)/i)?.[1]?.trim() || name;

  return {
    id: slug(name), name: DISPLAY_NAME[name] || name, meals,
    time: parseMinutes(params.tiempo), servings: servings && servings <= 30 ? servings : null, difficulty,
    ingredients: [...ings], lines, steps,
    source: page.title, _img: imgFile, _wp: wikipedia,
    region: page.cats.find(c => /^(Gastronomía|Cocina) d/.test(c))?.replace(/^(Gastronomía|Cocina) (de |del |de la )?/, '') || null,
  };
}

// ── main ───────────────────────────────────────────────────────────────────────
(async () => {
  const pages = await cached('wikibooks.json', downloadWikibooks);
  let recipes = pages.map(parseRecipe).filter(Boolean);
  // ids únicos
  const seen = new Set();
  recipes = recipes.filter(r => !seen.has(r.id) && seen.add(r.id));
  console.log(`Recetas válidas: ${recipes.length} de ${pages.length} páginas`);

  const needWp = [...new Set(recipes.filter(r => !r._img).map(r => r._wp))];
  const wp = await cached('wikipedia-images.json', () => { console.log(`Wikipedia: buscando foto para ${needWp.length} platos`); return wikipediaImages(needWp); });
  for (const r of recipes) if (!r._img && wp[r._wp] && !isBadImage(wp[r._wp])) r._img = wp[r._wp];

  // Recetas originales: si un nombre coincide con otro ya existente, se unen las comidas.
  const byId = new Map(recipes.map(r => [r.id, r]));
  let nOrig = 0;
  for (const o of loadOriginals()) {
    const prev = byId.get(o.id);
    if (prev) { prev.meals = [...new Set([...prev.meals, ...o.meals])]; continue; }
    byId.set(o.id, o); recipes.push(o); nOrig++;
  }
  console.log(`Recetas originales de FridgeShot: ${nOrig}`);

  const needSearch = recipes.filter(r => !r._img).map(r => r.name);
  const cs = await cachedLookup('commons-search.json', needSearch, commonsSearchOne);
  for (const r of recipes) if (!r._img && cs[r.name] && goodSearchHit(r.name, cs[r.name])) r._img = cs[r.name];

  const files = [...new Set(recipes.map(r => r._img).filter(Boolean))].map(f => f.replace(/_/g, ' '));
  const info = await cached('commons-info.json', () => commonsInfo(files));
  const missingInfo = files.filter(f => !info[f]);
  if (missingInfo.length) Object.assign(info, await commonsInfo(missingInfo));
  saveJson(path.join(CACHE, 'commons-info.json'), info);
  for (const r of recipes) {
    const i = r._img && info[r._img.replace(/_/g, ' ')];
    if (i) r.image = { url: i.url, author: i.author, license: i.license, page: i.page };
    delete r._img; delete r._wp;
  }

  const ov = await cachedLookup('openverse.json', recipes.filter(r => !r.image).map(r => r.name), openverseOne);
  for (const r of recipes) if (!r.image && ov[r.name] && !OV_REJECT.has(r.name)) r.image = ov[r.name];
  for (const r of recipes) r.art = recipeArt(r);

  // Vocabulario de ingredientes (con nº de recetas) para el selector de la app
  const count = {};
  for (const r of recipes) for (const i of r.ingredients) count[i] = (count[i] || 0) + 1;
  const vocabulary = Object.entries(count)
    .filter(([i, n]) => n >= 2 || GROUP_OF[i])
    .sort((a, b) => b[1] - a[1])
    .map(([name, n]) => ({ name, group: GROUP_OF[name] || (BASICS.has(name) ? 'Básicos' : 'Otros'), count: n }));

  // Sinónimos útiles para el buscador de la app ("mozzarella" → queso): se omiten plurales triviales
  const inVocab = new Set(vocabulary.map(v => v.name));
  const aliases = Object.fromEntries(Object.entries(SYNONYMS)
    .filter(([k, v]) => k !== v && inVocab.has(v) && !k.startsWith(v) && !v.startsWith(k.replace(/e?s$/, '')) && !ALIAS_SKIP.has(k)));

  const byMeal = m => recipes.filter(r => r.meals.includes(m)).length;
  const catalog = {
    version: 1,
    generated: new Date().toISOString().slice(0, 10),
    license: {
      recipes: 'Recetas de Wikilibros (es.wikibooks.org, libro "Artes culinarias"), CC BY-SA 4.0. Texto adaptado (formato). Las recetas con origin "fridgeshot" son originales de FridgeShot.',
      recipesUrl: 'https://creativecommons.org/licenses/by-sa/4.0/deed.es',
      images: 'Fotos de Wikimedia Commons y Flickr (vía Openverse) con licencias libres; autor y licencia en cada receta.',
    },
    basics: [...BASICS],
    groups: [...Object.keys(GROUPS), 'Otros'],
    vocabulary,
    aliases,
    recipes,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  saveJson(OUT, catalog);
  const kb = Math.round(fs.statSync(OUT).size / 1024);
  console.log(`\n✔ ${OUT} — ${recipes.length} recetas (${kb} KB)`);
  console.log(`  desayuno ${byMeal('desayuno')} · comida ${byMeal('comida')} · cena ${byMeal('cena')}`);
  console.log(`  con foto ${recipes.filter(r => r.image).length} · con tiempo ${recipes.filter(r => r.time).length} · ingredientes en selector ${vocabulary.length}`);
})().catch(err => { console.error(err); process.exit(1); });
