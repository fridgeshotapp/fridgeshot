#!/usr/bin/env node
// e2e/run.js — prueba la app en un Chromium real (Playwright) contra un servidor estático local.
// Se ejecuta en CI (.github/workflows/ci.yml, job "e2e"); en local:
//   npm i --no-save playwright && npx playwright install chromium && node e2e/run.js
// Falla si hay cualquier error de JS en la página o si algún paso del flujo no aparece.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const REWRITES = { '/app': '/app.html', '/privacidad': '/privacidad.html', '/terminos': '/terminos.html' };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  p = REWRITES[p] || p;
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('404'); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});

const errors = [];
let step = 0;
const ok = msg => console.log(`  ✓ ${++step}. ${msg}`);

(async () => {
  await new Promise(r => server.listen(0, r));
  const base = `http://localhost:${server.address().port}`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  // Sin red externa: PostHog, Supabase, fuentes y fotos se bloquean (no deben romper nada).
  await ctx.route(url => !url.href.startsWith(base), route => route.abort());
  await ctx.addInitScript(() => { localStorage.setItem('fridgeshot_onboarded', '1'); localStorage.setItem('cookie_consent', '0'); });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/Failed to load resource|net::ERR_FAILED|ERR_BLOCKED/.test(t)) return; // recursos externos bloqueados a propósito
    errors.push(`console.error: ${t}`);
  });

  // 1. App: inicio → ingredientes → recetas → detalle
  await page.goto(`${base}/app`);
  await page.waitForSelector('#screen-setup.active');
  ok('la app arranca');
  await page.click('.meal-option[data-meal="cena"]');
  await page.click('#setupNextBtn');
  await page.waitForSelector('#ingGroups .ing-chip');
  ok('selector de ingredientes');
  for (const ing of ['huevo', 'patata', 'cebolla']) await page.click(`#ingGroups .ing-chip[data-ing="${ing}"]`);
  await page.fill('#ingSearch', 'chori');
  await page.press('#ingSearch', 'Enter');
  if ((await page.evaluate(() => state.selected.length)) !== 4) throw new Error('no se marcaron 4 ingredientes');
  ok('marcar ingredientes (clic y búsqueda)');
  await page.click('#generateBtn');
  await page.waitForSelector('#screen-recipes.active #recipeCards .recipe-card');
  ok(`recetas: ${await page.textContent('#recipesSubtitle')}`);
  await page.click('#recipeCards .recipe-card');
  await page.waitForSelector('#screen-detail.active .steps-list li');
  ok(`detalle: ${await page.textContent('.recipe-detail-name')}`);

  // 2. Mi semana
  await page.click('button:has-text("Añadir a mi semana")');
  await page.click('#weekDayButtons .week-day-btn >> nth=0');
  await page.click('#detailBackBtn');
  await page.waitForSelector('#screen-recipes.active');
  await page.click('#screen-recipes .back-btn');
  await page.waitForSelector('#screen-ingredients.active');
  await page.click('#screen-ingredients .back-btn');
  await page.waitForSelector('#screen-setup.active');
  await page.click('#tabbar [data-tab="week"]');
  await page.waitForSelector('#screen-week.active #weekList .recipe-card');
  await page.click('button:has-text("Lista de la compra de la semana")');
  await page.waitForSelector('#shoppingModal.show');
  ok('menú semanal + lista de la compra');

  // 3. Enlace profundo desde una página pública
  await page.goto(`${base}/app?receta=tortilla-de-patatas`);
  await page.waitForSelector('#screen-detail.active');
  if (!/Tortilla de patatas/.test(await page.textContent('#detailContent'))) throw new Error('el enlace ?receta no abrió la receta');
  ok('/app?receta=<id> abre la receta');

  // 4. Páginas públicas (SEO)
  for (const p of ['/recetas/', '/recetas/tortilla-de-patatas/', '/recetas/con/huevo/', '/recetas/cena/', '/']) {
    const r = await page.goto(base + p);
    if (r.status() !== 200) throw new Error(`${p} → ${r.status()}`);
  }
  await page.goto(`${base}/recetas/tortilla-de-patatas/`);
  const ld = JSON.parse(await page.textContent('script[type="application/ld+json"]'));
  if (ld['@type'] !== 'Recipe' || !ld.recipeIngredient.length) throw new Error('JSON-LD Recipe inválido');
  await page.click('.cta .btn');
  await page.waitForSelector('#screen-detail.active');
  ok('páginas /recetas + botón "Ábrela en FridgeShot"');

  await browser.close();
  server.close();
  if (errors.length) { console.error('\n✖ Errores de JS:\n  ' + errors.join('\n  ')); process.exit(1); }
  console.log('\n✔ E2E OK');
})().catch(async e => {
  console.error('\n✖ ' + e.message + (errors.length ? '\n  ' + errors.join('\n  ') : ''));
  process.exit(1);
});
