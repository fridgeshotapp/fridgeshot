#!/usr/bin/env node
// scripts/build-pages.js — genera las páginas públicas de recetas (SEO) a partir de data/recipes.json.
//
//   recetas/index.html                 todas las recetas
//   recetas/<id>/index.html            una página por receta (con datos estructurados Recipe)
//   recetas/con/<ingrediente>/         "Recetas con calabacín", para ingredientes con ≥3 recetas
//   recetas/{desayuno,comida,cena}/    una página por comida
//   sitemap.xml                        landing + legales + todo lo anterior
//
// Son HTML estáticos (sin JS) que se suben al repo como data/recipes.json: Vercel los sirve tal
// cual y no gastan funciones. Cada página lleva la atribución obligatoria y un botón que abre la
// receta en la app (/app?receta=<id>). Se regeneran con `npm run catalog` (o `npm run pages`).

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'recetas');
const SITE = 'https://fridgeshot.app';
const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'recipes.json'), 'utf8'));

const MEALS = { desayuno: { label: 'Desayuno', emoji: '🌅' }, comida: { label: 'Comida', emoji: '☀️' }, cena: { label: 'Cena', emoji: '🌙' } };
const MIN_PER_INGREDIENT = 3;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const slug = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const diffLabel = d => !d ? null : d <= 2 ? 'Fácil' : d === 3 ? 'Media' : 'Difícil';
const isOriginal = r => r.origin === 'fridgeshot';
const wikibooksUrl = source => 'https://es.wikibooks.org/wiki/' + source.split('/').map(p => encodeURIComponent(p.replace(/ /g, '_'))).join('/');
const recipeUrl = r => `/recetas/${r.id}/`;
const art = (r, cls) => `<span class="art ${cls}" style="--art:${/^#[0-9a-f]{6}$/i.test(r.art?.c) ? r.art.c : '#5B4B9E'}"><span>${esc(r.art?.e || '🍽️')}</span></span>`;
const basics = new Set(cat.basics);
const mainIngs = r => r.ingredients.filter(i => !basics.has(i));

// Ingredientes con página propia
const byIng = new Map();
for (const r of cat.recipes) for (const i of mainIngs(r)) (byIng.get(i) || byIng.set(i, []).get(i)).push(r);
const ingPages = [...byIng].filter(([, list]) => list.length >= MIN_PER_INGREDIENT).map(([name, list]) => ({ name, slug: slug(name), list }))
  .sort((a, b) => b.list.length - a.list.length);
const ingSlug = new Map(ingPages.map(p => [p.name, p.slug]));

// Colecciones temáticas (páginas de temporada para compartir y para Google). Recetas elegidas a mano por id:
// si alguna desaparece del catálogo, el build falla para revisarla.
const COLLECTIONS = [
  {
    slug: 'sobras-de-navidad',
    title: 'Qué hacer con las sobras de Navidad: recetas de aprovechamiento | FridgeShot',
    h1: '🎄 Qué hacer con las sobras de Navidad',
    lead: 'Pollo o pavo asado, marisco, jamón, pan duro… Ideas caseras para que no se tire nada después de Nochebuena, Navidad y Nochevieja. Y si te queda algo más en la nevera, márcalo en la app y te decimos qué puedes hacer.',
    description: 'Recetas de aprovechamiento para las sobras de Navidad: croquetas de pollo, canelones, arroz tres delicias, migas, torrijas… Fáciles y con lo que ya tienes.',
    chip: '🎄 Sobras de Navidad',
    groups: [
      { title: '🍗 Si sobró pollo o pavo asado', ids: ['croquetas-de-pollo', 'canelones-de-carne', 'arroz-con-pollo-sencillo', 'sandwich-de-pavo-y-queso', 'club-sandwich', 'sopa-fuchifu-con-pollo'] },
      { title: '🦐 Si sobraron gambas o marisco', ids: ['arroz-tres-delicias', 'revuelto-de-gambas-y-setas', 'espaguetis-con-gambas-al-ajillo', 'ensalada-de-aguacate-y-gambas', 'garbanzos-con-langostinos', 'ensalada-templada-de-frutos-del-mar'] },
      { title: '🥓 Si sobró jamón', ids: ['croquetas-de-jamon', 'huevos-revueltos-con-jamon', 'tortilla-de-fideos', 'sopa-de-ajos'] },
      { title: '🥖 Si sobró pan', ids: ['torrijas-al-microondas', 'migas-del-pastor', 'sopa-de-ajo-de-luisa-pinazo', 'tortilla-de-pan-rallado'] },
      { title: '🥩 Si sobró carne o asado', ids: ['pastel-de-carne-y-patata', 'lasana-de-carne', 'empanadas-de-horno'] },
      { title: '🥗 Para el día después (algo ligero)', ids: ['sopa-de-verduras-en-el-microondas', 'sopa-con-huevo', 'crema-de-calabaza-y-setas-al-microondas', 'ensalada-mixta', 'ensalada-de-lentejas'] },
    ],
  },
];
const byId = new Map(cat.recipes.map(r => [r.id, r]));
for (const c of COLLECTIONS) for (const g of c.groups) for (const id of g.ids) if (!byId.has(id)) throw new Error(`colección ${c.slug}: no existe la receta ${id}`);

const reserved = new Set(['con', ...Object.keys(MEALS), ...COLLECTIONS.map(c => c.slug)]);
for (const r of cat.recipes) if (reserved.has(r.id)) throw new Error(`id de receta reservado: ${r.id}`);

const photoFirst = list => [...list].sort((a, b) => (b.image ? 1 : 0) - (a.image ? 1 : 0) || a.name.localeCompare(b.name, 'es'));

function layout({ title, description, canonical, image, body, jsonld }) {
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${SITE}${canonical}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="FridgeShot">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${SITE}${canonical}">
<meta property="og:image" content="${esc(image || SITE + '/assets/og-image.png')}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#0F1117">
<link rel="icon" type="image/svg+xml" href="/assets/favicon.svg">
<link rel="apple-touch-icon" sizes="180x180" href="/assets/icon-180-v2.png">
<link rel="stylesheet" href="/recetas/estilo.css">
${jsonld ? `<script type="application/ld+json">${JSON.stringify(jsonld).replace(/</g, '\\u003c')}</script>` : ''}
</head>
<body>
<header class="top"><a href="/" class="logo"><img src="/assets/favicon.svg" alt="" width="28" height="28"> FridgeShot</a><a href="/recetas/" class="top-link">Recetas</a></header>
<main>
${body}
</main>
<footer class="foot">
  <p><a href="/">FridgeShot</a> · Recetas con lo que tienes en la nevera. Gratis, sin registro.</p>
  <p><a href="/recetas/">Todas las recetas</a> · <a href="/privacidad">Privacidad</a> · <a href="/terminos">Términos</a></p>
</footer>
</body>
</html>
`;
}

const cta = (href, text = 'Abrir en FridgeShot') => `
<div class="cta">
  <p><b>¿Qué tienes en la nevera?</b> Marca tus ingredientes y FridgeShot te dice qué recetas puedes hacer y qué te falta.</p>
  <a class="btn" href="${href}">${esc(text)} →</a>
</div>`;

function cardList(list) {
  return `<ul class="cards">${list.map(r => `
  <li><a href="${recipeUrl(r)}">${r.image ? `<img src="${esc(r.image.url)}" alt="" loading="lazy" width="72" height="72">` : art(r, 'ph')}
    <span><b>${esc(r.name)}</b><small>${[r.time && `${r.time} min`, mainIngs(r).slice(0, 4).join(', ')].filter(Boolean).map(esc).join(' · ')}</small></span></a></li>`).join('')}
</ul>`;
}

function similar(r, n = 6) {
  const mine = new Set(mainIngs(r));
  return cat.recipes.filter(x => x !== r && x.meals.some(m => r.meals.includes(m)))
    .map(x => ({ x, s: mainIngs(x).filter(i => mine.has(i)).length / Math.max(mainIngs(x).length, 1) }))
    .filter(o => o.s > 0)
    .sort((a, b) => b.s - a.s || (b.x.image ? 1 : 0) - (a.x.image ? 1 : 0))
    .slice(0, n).map(o => o.x);
}

function credits(r) {
  const text = isOriginal(r)
    ? 'Receta original de FridgeShot.'
    : `Receta de <a href="${wikibooksUrl(r.source)}" rel="noopener">Wikilibros</a> (autores de Wikilibros), licencia <a href="https://creativecommons.org/licenses/by-sa/4.0/deed.es" rel="noopener">CC BY-SA 4.0</a>. Formato adaptado; esta página se distribuye bajo la misma licencia.`;
  const photo = r.image ? `<br>Foto: ${esc(r.image.author)} · <a href="${esc(r.image.page)}" rel="noopener">${esc(r.image.license)}</a>, vía ${r.image.via === 'Flickr' ? 'Flickr' : 'Wikimedia Commons'}.` : '';
  return `<p class="credits">${text}${photo}</p>`;
}

function recipePage(r) {
  const ings = mainIngs(r);
  const meta = [r.time && `⏱️ ${r.time} min`, r.servings && `👥 ${r.servings} raciones`, diffLabel(r.difficulty) && `📊 ${diffLabel(r.difficulty)}`,
    ...r.meals.map(m => `${MEALS[m].emoji} ${MEALS[m].label}`)].filter(Boolean);
  const description = `Receta de ${r.name.toLowerCase()} paso a paso${r.time ? ` en ${r.time} minutos` : ''}. Ingredientes: ${ings.slice(0, 5).join(', ')}. Mira qué te falta con lo que tienes en la nevera.`.slice(0, 158);
  const jsonld = {
    '@context': 'https://schema.org', '@type': 'Recipe', name: r.name,
    ...(r.image ? { image: [r.image.url] } : {}),
    author: isOriginal(r) ? { '@type': 'Organization', name: 'FridgeShot' } : { '@type': 'Organization', name: 'Autores de Wikilibros' },
    description,
    recipeCategory: r.meals.map(m => MEALS[m].label).join(', '),
    recipeCuisine: r.region || 'Española',
    ...(r.time ? { totalTime: `PT${r.time}M` } : {}),
    ...(r.servings ? { recipeYield: `${r.servings} raciones` } : {}),
    recipeIngredient: r.lines,
    recipeInstructions: r.steps.map(text => ({ '@type': 'HowToStep', text })),
    keywords: ings.join(', '),
    ...(!isOriginal(r) ? { license: 'https://creativecommons.org/licenses/by-sa/4.0/' } : {}),
  };
  const firstMeal = r.meals[0];
  const body = `
<nav class="crumbs"><a href="/recetas/">Recetas</a> › <a href="/recetas/${firstMeal}/">${MEALS[firstMeal].label}</a></nav>
<article>
  <h1>${esc(r.name)}</h1>
  <p class="meta">${meta.map(m => `<span>${esc(m)}</span>`).join('')}</p>
  ${r.image ? `<img class="hero" src="${esc(r.image.url)}" alt="${esc(r.name)}" width="640" height="420">` : art(r, 'hero hero-art')}
  ${cta(`/app?receta=${encodeURIComponent(r.id)}&utm_source=recetas&utm_medium=seo`, '¿Qué me falta? Ábrela en FridgeShot')}
  <h2>Ingredientes</h2>
  <ul class="lines">${r.lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>
  <p class="chips">${ings.map(i => ingSlug.has(i) ? `<a href="/recetas/con/${ingSlug.get(i)}/">${esc(cap(i))}</a>` : `<span>${esc(cap(i))}</span>`).join('')}</p>
  <h2>Preparación</h2>
  <ol class="steps">${r.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>
  ${credits(r)}
</article>
<section><h2>Recetas parecidas</h2>${cardList(similar(r))}</section>`;
  return layout({ title: `${r.name}: receta paso a paso | FridgeShot`, description, canonical: recipeUrl(r), image: r.image?.url, body, jsonld });
}

function ingredientPage(p) {
  const list = photoFirst(p.list);
  const title = `Recetas con ${p.name}: ${list.length} ideas fáciles | FridgeShot`;
  const description = `${list.length} recetas con ${p.name} para desayuno, comida o cena: ${list.slice(0, 4).map(r => r.name).join(', ')}… Con ingredientes y pasos.`.slice(0, 158);
  const body = `
<nav class="crumbs"><a href="/recetas/">Recetas</a> › Con ${esc(p.name)}</nav>
<h1>Recetas con ${esc(p.name)}</h1>
<p class="lead">${list.length} recetas que llevan ${esc(p.name)}. Si tienes más cosas en la nevera, márcalas en la app y te enseñamos primero las que puedes hacer sin comprar nada.</p>
${cta(`/app?utm_source=recetas&utm_medium=seo&utm_campaign=con-${p.slug}`, 'Buscar con lo que tengo')}
${cardList(list)}`;
  return layout({ title, description, canonical: `/recetas/con/${p.slug}/`, image: list.find(r => r.image)?.image.url, body });
}

function mealPage(meal) {
  const list = photoFirst(cat.recipes.filter(r => r.meals.includes(meal)));
  const { label } = MEALS[meal];
  const body = `
<nav class="crumbs"><a href="/recetas/">Recetas</a> › ${label}</nav>
<h1>${MEALS[meal].emoji} Recetas para ${label.toLowerCase()}</h1>
<p class="lead">${list.length} ideas de ${label.toLowerCase()} con ingredientes y pasos.</p>
${cta(`/app?utm_source=recetas&utm_medium=seo&utm_campaign=${meal}`, 'Buscar con lo que tengo')}
${cardList(list)}`;
  return layout({
    title: `Recetas para ${label.toLowerCase()}: ${list.length} ideas | FridgeShot`,
    description: `${list.length} recetas fáciles para ${label.toLowerCase()}: ${list.slice(0, 4).map(r => r.name).join(', ')}… Encuentra qué hacer con lo que tienes.`.slice(0, 158),
    canonical: `/recetas/${meal}/`, image: list.find(r => r.image)?.image.url, body,
  });
}

function collectionPage(c) {
  const all = c.groups.flatMap(g => g.ids.map(id => byId.get(id)));
  const body = `
<nav class="crumbs"><a href="/recetas/">Recetas</a> › ${esc(c.chip.replace(/^\S+\s/, ''))}</nav>
<h1>${esc(c.h1)}</h1>
<p class="lead">${esc(c.lead)}</p>
${cta(`/app?utm_source=recetas&utm_medium=seo&utm_campaign=${c.slug}`, 'Buscar con lo que me ha sobrado')}
${c.groups.map(g => `<h2>${esc(g.title)}</h2>\n${cardList(g.ids.map(id => byId.get(id)))}`).join('\n')}`;
  return layout({ title: c.title, description: c.description.slice(0, 158), canonical: `/recetas/${c.slug}/`, image: all.find(r => r.image)?.image.url, body });
}

function indexPage() {
  const body = `
<h1>Recetas con lo que tienes en la nevera</h1>
<p class="lead">${cat.recipes.length} recetas caseras de desayuno, comida y cena. Elige una, o marca tus ingredientes en la app y te decimos cuáles puedes hacer.</p>
${cta('/app?utm_source=recetas&utm_medium=seo&utm_campaign=indice', 'Buscar con lo que tengo')}
<h2>Especiales</h2>
<p class="chips big">${COLLECTIONS.map(c => `<a href="/recetas/${c.slug}/">${esc(c.chip)}</a>`).join('')}</p>
<h2>Por comida</h2>
<p class="chips big">${Object.entries(MEALS).map(([m, v]) => `<a href="/recetas/${m}/">${v.emoji} ${v.label}</a>`).join('')}</p>
<h2>Por ingrediente</h2>
<p class="chips">${ingPages.map(p => `<a href="/recetas/con/${p.slug}/">${esc(cap(p.name))} <small>${p.list.length}</small></a>`).join('')}</p>
<h2>Todas las recetas</h2>
<ul class="az">${[...cat.recipes].sort((a, b) => a.name.localeCompare(b.name, 'es')).map(r => `<li><a href="${recipeUrl(r)}">${esc(r.name)}</a></li>`).join('')}</ul>`;
  return layout({
    title: `Recetas fáciles con lo que tienes en casa (${cat.recipes.length}) | FridgeShot`,
    description: `${cat.recipes.length} recetas caseras de desayuno, comida y cena, por ingrediente. Gratis y sin registro: marca lo que tienes y mira qué puedes cocinar.`.slice(0, 158),
    canonical: '/recetas/', body,
  });
}

const CSS = `:root{--bg:#0F1117;--card:#1A1D27;--text:#F0F2F5;--muted:#8B949E;--green:#00C896;--orange:#F97316;--line:#2A2F3B}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
a{color:var(--green)}main{max-width:760px;margin:0 auto;padding:8px 18px 40px}
.top{display:flex;justify-content:space-between;align-items:center;max-width:760px;margin:0 auto;padding:14px 18px}
.logo{display:flex;gap:8px;align-items:center;color:var(--text);font-weight:800;text-decoration:none;font-size:18px}.top-link{color:var(--muted);text-decoration:none}
h1{font-size:30px;line-height:1.2;margin:8px 0 10px}h2{font-size:20px;margin:28px 0 10px}.lead{color:var(--muted)}
.crumbs{font-size:13px;color:var(--muted)}.crumbs a{color:var(--muted)}
.meta{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 14px}.meta span{background:var(--card);border:1px solid var(--line);border-radius:999px;padding:3px 11px;font-size:13px}
.hero{width:100%;height:auto;max-height:420px;object-fit:cover;border-radius:16px;display:block;background:var(--card)}
.cta{background:linear-gradient(135deg,rgba(0,200,150,.14),rgba(249,115,22,.10));border:1px solid rgba(0,200,150,.35);border-radius:16px;padding:16px 18px;margin:18px 0}
.cta p{margin:0 0 12px}.btn{display:inline-block;background:var(--green);color:#06281f;font-weight:800;text-decoration:none;padding:11px 18px;border-radius:12px}
.lines,.steps{padding-left:22px}.lines li,.steps li{margin:6px 0}.steps li::marker{color:var(--green);font-weight:800}
.chips{display:flex;flex-wrap:wrap;gap:8px}.chips a,.chips span{background:var(--card);border:1px solid var(--line);border-radius:999px;padding:4px 12px;font-size:14px;text-decoration:none;color:var(--text)}
.chips small{color:var(--muted)}.chips.big a{font-size:17px;padding:8px 16px}
.credits{color:var(--muted);font-size:12.5px;margin-top:22px}.credits a{color:var(--muted)}
.cards{list-style:none;padding:0;margin:0;display:grid;gap:10px}
.cards a{display:flex;gap:12px;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:8px;text-decoration:none;color:var(--text)}
.cards img,.cards .ph{width:72px;height:72px;border-radius:10px;object-fit:cover;flex:none;background:#232736;display:flex;align-items:center;justify-content:center;font-size:30px}
.art,.cards .art{display:flex;align-items:center;justify-content:center;position:relative;overflow:hidden;background:var(--art);background:radial-gradient(circle at 30% 25%,color-mix(in srgb,var(--art) 70%,white) 0%,var(--art) 55%,color-mix(in srgb,var(--art) 60%,black) 100%)}
.art>span{filter:drop-shadow(0 3px 6px rgba(0,0,0,.35))}.hero-art{height:220px}.hero-art>span{font-size:96px}
.cards b{display:block;line-height:1.3}.cards small{color:var(--muted);font-size:13px}
.az{columns:2;padding-left:18px;font-size:14px}.az li{break-inside:avoid}
.foot{border-top:1px solid var(--line);color:var(--muted);text-align:center;font-size:13px;padding:20px}.foot a{color:var(--muted)}
@media(max-width:520px){h1{font-size:25px}.az{columns:1}}
`;

// ── escribir ──
fs.rmSync(OUT, { recursive: true, force: true });
const write = (rel, html) => { const f = path.join(OUT, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, html); };
write('estilo.css', CSS);
write('index.html', indexPage());
for (const m of Object.keys(MEALS)) write(`${m}/index.html`, mealPage(m));
for (const c of COLLECTIONS) write(`${c.slug}/index.html`, collectionPage(c));
for (const p of ingPages) write(`con/${p.slug}/index.html`, ingredientPage(p));
for (const r of cat.recipes) write(`${r.id}/index.html`, recipePage(r));

const urls = [
  ['/', '1.0', 'weekly'], ['/recetas/', '0.9', 'weekly'],
  ...COLLECTIONS.map(c => [`/recetas/${c.slug}/`, '0.8', 'weekly']),
  ...Object.keys(MEALS).map(m => [`/recetas/${m}/`, '0.8', 'weekly']),
  ...ingPages.map(p => [`/recetas/con/${p.slug}/`, '0.7', 'monthly']),
  ...cat.recipes.map(r => [recipeUrl(r), '0.6', 'monthly']),
  ['/privacidad', '0.2', 'yearly'], ['/terminos', '0.2', 'yearly'],
];
fs.writeFileSync(path.join(ROOT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(([u, p, f]) => `  <url><loc>${SITE}${u}</loc><lastmod>${cat.generated}</lastmod><changefreq>${f}</changefreq><priority>${p}</priority></url>`).join('\n')}
</urlset>
`);
console.log(`✔ recetas/: ${cat.recipes.length} recetas · ${ingPages.length} ingredientes · ${Object.keys(MEALS).length} comidas · sitemap ${urls.length} URLs`);
