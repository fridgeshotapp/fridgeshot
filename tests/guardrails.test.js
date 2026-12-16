// Barandillas de arquitectura: reglas que, si se rompen, tumban producción.
// Cada test corresponde a un fallo real que ya ocurrió o a una regla de CLAUDE.md.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT } = require('./helpers');

const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const apiFiles = (dir = 'api') => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(d =>
  d.isDirectory() ? apiFiles(path.join(dir, d.name)) : d.name.endsWith('.js') ? [path.join(dir, d.name)] : []);
const endpoints = apiFiles().filter(f => !path.basename(f).startsWith('_'));
const vercel = JSON.parse(read('vercel.json'));
const appHtml = read('app.html');

test('cada endpoint está envuelto en withSentry()', () => {
  for (const f of endpoints) assert.match(read(f), /withSentry\(/, f);
});

test('rateLimit() siempre se llama con (req, res, ...) — el bug que rompió /api/image', () => {
  for (const f of apiFiles()) {
    const src = read(f);
    for (const m of src.matchAll(/await rateLimit\(([^)]*)\)/g)) {
      assert.match(m[1], /^\s*req\s*,\s*res\s*,/, `${f}: rateLimit(${m[1].slice(0, 40)}...)`);
    }
  }
});

test('no se supera el límite de 12 funciones del plan Hobby de Vercel', () => {
  assert.ok(endpoints.length <= 12, `${endpoints.length} funciones: ${endpoints.join(', ')}`);
});

test('el cron de keepalive apunta a un endpoint que existe y es diario', () => {
  for (const c of vercel.crons) {
    assert.ok(fs.existsSync(path.join(ROOT, c.path.replace(/^\//, '') + '.js')), c.path);
    assert.equal(c.schedule.split(' ')[2], '*', 'debe ejecutarse todos los días');
  }
});

test('CSP permite los orígenes que usa la app', () => {
  const csp = vercel.headers[0].headers.find(h => h.key === 'Content-Security-Policy').value;
  const directive = name => csp.split(';').map(s => s.trim()).find(s => s.startsWith(name + ' ')) || '';
  const supabase = 'https://amniuriaesnvgagfjhre.supabase.co';
  assert.ok(directive('connect-src').includes(supabase), 'connect-src sin Supabase');
  assert.ok(directive('img-src').includes(supabase), 'img-src sin Supabase Storage');
  assert.ok(directive('connect-src').includes('https://eu.i.posthog.com'), 'connect-src sin PostHog');
  assert.ok(directive('script-src').includes('https://eu-assets.i.posthog.com'), 'script-src sin PostHog');
  // El cliente de Supabase en app.html debe apuntar al mismo proyecto que la CSP
  assert.ok(appHtml.includes(`'${supabase}'`), 'app.html usa otro proyecto Supabase');
});

test('/app nunca se cachea en la CDN', () => {
  const app = vercel.headers.find(h => h.source === '/app');
  assert.match(app.headers.find(h => h.key === 'Cache-Control').value, /s-maxage=0/);
});

test('app.html: todo el JS inline es sintácticamente válido', () => {
  const scripts = [...appHtml.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  assert.ok(scripts.length > 0);
  scripts.forEach((s, i) => assert.doesNotThrow(() => new vm.Script(s), `script inline #${i}`));
});

test('app.html: el SDK de Supabase es self-hosted (las CDN se bloquean en redes corporativas)', () => {
  assert.match(appHtml, /<script src="\/assets\/supabase\.min\.js"><\/script>/);
  assert.doesNotMatch(appHtml, /<script[^>]+src="https:\/\/cdn\.jsdelivr\.net/);
  assert.ok(fs.statSync(path.join(ROOT, 'assets/supabase.min.js')).size > 50_000);
});

test('app.html: el callback de onAuthStateChange no es async (deadlock de supabase-js)', () => {
  const calls = [...appHtml.matchAll(/onAuthStateChange\(\s*(async\s*)?\(/g)];
  assert.ok(calls.length > 0, 'no se encontró onAuthStateChange');
  for (const m of calls) assert.ok(!m[1], 'onAuthStateChange(async ...) bloquea el login');
});

test('app.html: solo llama a /api/client-error y /api/stripe/* (las recetas salen del catálogo estático)', () => {
  const direct = [...appHtml.matchAll(/fetch\('\/api\/(\w[\w-]*)/g)].map(m => m[1]);
  assert.deepEqual(direct.filter(n => !['client-error'].includes(n) && !n.startsWith('stripe')), []);
});

test('sw.js: solo intercepta el propio origen y la caché tiene versión', () => {
  const sw = read('sw.js');
  assert.match(sw, /url\.origin !== self\.location\.origin\) return/);
  assert.match(sw, /const CACHE = 'fridgeshot-v\d+'/);
  const STATIC = JSON.parse(sw.match(/const STATIC = (\[[^\]]*\])/)[1].replace(/'/g, '"'));
  for (const p of STATIC) {
    if (p === '/app') continue;
    assert.ok(fs.existsSync(path.join(ROOT, p)), `sw.js STATIC incluye ${p}, que no existe (la instalación del SW fallaría)`);
  }
  assert.ok(STATIC.includes('/assets/match.js'), 'match.js debe estar precacheado (la app no busca sin él)');
  assert.match(sw, /pathname\.startsWith\('\/data\/'\)/, '/data/* debe ir por red con copia en caché (catálogo offline y actualizable)');
});

test('los iconos versionados que usan manifest/HTML existen', () => {
  const refs = new Set([...(read('manifest.json') + appHtml + read('index.html')).matchAll(/\/assets\/(icon-[\w-]+\.png)/g)].map(m => m[1]));
  for (const r of refs) assert.ok(fs.existsSync(path.join(ROOT, 'assets', r)), r);
});

test('.vercelignore excluye los archivos internos (sin él, Vercel los sirve públicamente)', () => {
  const ignored = read('.vercelignore').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  for (const p of ['CLAUDE.md', 'docs/', 'marketing/', 'tests/', 'test/', 'scripts/', 'e2e/', '.github/', '.githooks/']) {
    assert.ok(ignored.includes(p), `.vercelignore debe incluir ${p}`);
  }
  for (const p of ['api/', 'assets/', 'data/', 'recetas/', 'app.html', 'index.html', 'sw.js', 'manifest.json']) {
    assert.ok(!ignored.includes(p), `.vercelignore no debe excluir ${p} (se sirve en producción)`);
  }
});

test('index.html no promete límites ni planes de pago (Pro está dormido)', () => {
  const landing = read('index.html');
  assert.doesNotMatch(landing, /análisis (gratis )?(por|\/|esta) semana/i, 'la landing no debe anunciar el límite semanal');
  assert.doesNotMatch(landing, /3[.,]99|\bPro\b/, 'la landing no debe mencionar el plan Pro');
});

test('la landing reenvía los UTM a /app (PostHog solo vive en app.html)', () => {
  assert.match(read('index.html'), /a\[href="\/app"\][\s\S]{0,120}location\.search/);
});

test('sin IA: no quedan endpoints, variables ni llamadas a OpenAI', () => {
  for (const f of apiFiles()) assert.doesNotMatch(read(f), /openai/i, f);
  for (const n of ['analyze', 'recipes', 'chat', 'image']) {
    assert.ok(!fs.existsSync(path.join(ROOT, 'api', n + '.js')), `api/${n}.js no debería existir`);
    assert.doesNotMatch(appHtml, new RegExp(`/api/${n}\\b`), `app.html aún llama a /api/${n}`);
  }
});

test('catálogo: data/recipes.json es válido y completo', () => {
  const cat = JSON.parse(read('data/recipes.json'));
  const MEALS = ['desayuno', 'comida', 'cena'];
  assert.ok(cat.recipes.length >= 500, `solo ${cat.recipes.length} recetas`);
  assert.match(cat.license.recipes, /CC BY-SA/);
  const ids = new Set();
  const used = new Set();
  for (const r of cat.recipes) {
    assert.ok(r.id && !ids.has(r.id), `id repetido o vacío: ${r.id}`);
    ids.add(r.id);
    assert.ok(r.name && r.source, r.id);
    if (r.origin) assert.equal(r.origin, 'fridgeshot', `${r.id}: origin desconocido`);
    assert.ok(r.art && r.art.e && /^#[0-9A-Fa-f]{6}$/.test(r.art.c), `${r.id}: sin portada (art) válida`);
    assert.ok(r.meals.length && r.meals.every(m => MEALS.includes(m)), `${r.id}: meals ${r.meals}`);
    assert.ok(r.ingredients.length >= 1 && r.lines.length >= 2 && r.steps.length >= 1, r.id);
    r.ingredients.forEach(i => used.add(i));
    if (r.image) {
      assert.match(r.image.url, /^https:\/\/((upload|thumb)\.wikimedia\.org|live\.staticflickr\.com)\//, `${r.id}: foto de un host que la CSP no permite`);
      assert.ok(r.image.author && r.image.license && r.image.page, `${r.id}: foto sin atribución`);
    }
  }
  for (const m of MEALS) assert.ok(cat.recipes.filter(r => r.meals.includes(m)).length >= 50, `pocas recetas de ${m}`);
  for (const v of cat.vocabulary) assert.ok(used.has(v.name), `vocabulario sin recetas: ${v.name}`);
});

test('catálogo: la app lo carga, la CSP deja ver las fotos y se muestra la atribución', () => {
  assert.match(appHtml, /fetch\('\/data\/recipes\.json'\)/);
  assert.match(appHtml, /CC BY-SA 4\.0/);
  assert.match(appHtml, /Wikimedia Commons/);
  const csp = vercel.headers[0].headers.find(h => h.key === 'Content-Security-Policy').value;
  const img = csp.split(';').map(x => x.trim()).find(x => x.startsWith('img-src '));
  for (const host of ['https://upload.wikimedia.org', 'https://thumb.wikimedia.org', 'https://live.staticflickr.com']) {
    assert.ok(img.includes(host), `img-src sin ${host}: las fotos no cargarían`);
  }
});

test('páginas /recetas: generadas y al día con el catálogo (npm run pages), con atribución y sitemap', () => {
  const cat = JSON.parse(read('data/recipes.json'));
  // Colecciones temáticas (COLLECTIONS en scripts/build-pages.js): páginas propias, no recetas
  const builder = read('scripts/build-pages.js');
  const collections = [...builder.slice(builder.indexOf('const COLLECTIONS'), builder.indexOf('const byId')).matchAll(/slug: '([a-z0-9-]+)'/g)].map(m => m[1]);
  const dirs = new Set(fs.readdirSync(path.join(ROOT, 'recetas')).filter(d => !['con', 'desayuno', 'comida', 'cena', 'estilo.css', 'index.html', ...collections].includes(d)));
  const ids = new Set(cat.recipes.map(r => r.id));
  for (const id of ids) assert.ok(dirs.has(id), `falta recetas/${id}/ — ejecuta npm run pages`);
  for (const d of dirs) assert.ok(ids.has(d), `recetas/${d}/ ya no está en el catálogo — ejecuta npm run pages`);
  const sitemap = read('sitemap.xml');
  assert.ok(sitemap.includes('https://fridgeshot.app/recetas/tortilla-de-patatas/'), 'sitemap sin las recetas');
  for (const c of collections) {
    assert.ok(fs.existsSync(path.join(ROOT, 'recetas', c, 'index.html')), `falta la colección recetas/${c}/ — ejecuta npm run pages`);
    assert.ok(sitemap.includes(`https://fridgeshot.app/recetas/${c}/`), `colección ${c} fuera del sitemap`);
  }
  const wb = cat.recipes.find(r => r.origin !== 'fridgeshot');
  const html = read(`recetas/${wb.id}/index.html`);
  assert.match(html, /CC BY-SA 4\.0/, 'receta de Wikilibros sin licencia');
  assert.match(html, /es\.wikibooks\.org\/wiki\//, 'receta de Wikilibros sin enlace a la fuente');
  assert.match(html, /"@type":"Recipe"/);
  assert.match(html, new RegExp(`/app\\?receta=${wb.id}`), 'sin botón para abrir en la app');
  assert.match(read('robots.txt'), /Sitemap: https:\/\/fridgeshot\.app\/sitemap\.xml/);
  for (const [, href] of read('index.html').matchAll(/href="(\/recetas\/[^"]*)"/g)) {
    assert.ok(fs.existsSync(path.join(ROOT, href, 'index.html')), `la landing enlaza a ${href}, que no existe`);
  }
});

test('rate limit: Redis falla rápido y la librería nunca deja pasar por timeout (se usa el respaldo en memoria)', () => {
  const src = read('api/_ratelimit.js');
  assert.match(src, /retry:\s*\{\s*retries:\s*1/, 'el cliente Redis debe reintentar como mucho 1 vez');
  assert.match(src, /timeout:\s*0/, 'Ratelimit necesita timeout: 0 (si no, a los 5 s devuelve success:true)');
});
