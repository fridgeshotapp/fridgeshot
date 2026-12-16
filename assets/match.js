// assets/match.js — emparejamiento de recetas con los ingredientes que tiene el usuario.
// Lo usan app.html (window.FridgeMatch) y los tests de Node (require). Sin dependencias.
(function (root) {
  'use strict';

  const MAX_MISSING = 4; // con más de 4 ingredientes que faltan, la receta no se sugiere

  const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

  // catalog: { recipes, basics }  selected: string[]  meal: 'desayuno'|'comida'|'cena'|null
  // → [{ recipe, got, missing }] ordenados: primero las que menos te faltan; a igualdad,
  //   las que más aprovechan lo que tienes; y las que tienen foto antes.
  function matchRecipes(catalog, selected, meal, { maxMissing = MAX_MISSING } = {}) {
    const basics = catalog.basicSet || new Set(catalog.basics || []);
    const have = new Set(selected);
    const out = [];
    for (const r of catalog.recipes) {
      if (meal && !r.meals.includes(meal)) continue;
      const need = r.ingredients.filter(i => !basics.has(i));
      const got = need.filter(i => have.has(i)).length;
      const missing = need.filter(i => !have.has(i));
      if (have.size && (got === 0 || missing.length > maxMissing)) continue;
      out.push({ recipe: r, got, missing });
    }
    const photoFirst = (a, b) => (b.recipe.image ? 1 : 0) - (a.recipe.image ? 1 : 0);
    if (!have.size) {
      // Sin ingredientes: inspiración — con foto y sencillas primero
      return out.sort((a, b) => photoFirst(a, b) || a.recipe.ingredients.length - b.recipe.ingredients.length);
    }
    return out.sort((a, b) => a.missing.length - b.missing.length || b.got - a.got || photoFirst(a, b));
  }

  // ¿Esta línea de ingredientes ("1 frasco de lentejas") corresponde a algo que falta?
  // La coincidencia empieza en un límite de palabra: "arroz" no casa con "macarrones".
  function lineIsMissing(line, missing) {
    const n = ' ' + norm(line);
    return missing.some(m => {
      const s = norm(m);
      const stem = s.length > 4 ? s.slice(0, -1) : s;
      return new RegExp(`[^a-z0-9ñ]${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(n);
    });
  }

  // ── Suma de cantidades (lista de la compra de la semana) ──────────────────────
  // "4 huevos" + "2 huevos" → "6"; "200 g de chorizo" + "1 chorizo" → "1 · 200 g".
  // Lo que no se puede leer ("Sal", "Chorizo al gusto") se cuenta aparte como "al gusto".
  const WORD_NUM = { un: 1, una: 1, uno: 1, medio: 0.5, media: 0.5, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, ocho: 8, diez: 10, docena: 12 };
  const UNITS = [
    [/^(kg|kgs|kilos?|kilogramos?)$/, 'g', 1000], [/^(g|gr|grs|gramos?)$/, 'g', 1],
    [/^(l|lt|litros?)$/, 'ml', 1000], [/^(cl)$/, 'ml', 10], [/^(ml|mililitros?|cc)$/, 'ml', 1],
    [/^(cucharadas?|cdas?|c\/s)$/, 'cucharada', 1], [/^(cucharaditas?|cdtas?|cdita|c\/p)$/, 'cucharadita', 1],
    [/^(tazas?)$/, 'taza', 1], [/^(vasos?)$/, 'vaso', 1], [/^(latas?|botes?|frascos?)$/, 'lata', 1],
    [/^(dientes?)$/, 'diente', 1], [/^(lonchas?|lonchitas?)$/, 'loncha', 1], [/^(rebanadas?)$/, 'rebanada', 1],
    [/^(sobres?)$/, 'sobre', 1], [/^(paquetes?)$/, 'paquete', 1], [/^(manojos?)$/, 'manojo', 1], [/^(ramas?|ramitas?)$/, 'rama', 1],
    [/^(punados?)$/, 'puñado', 1], [/^(cabezas?)$/, 'cabeza', 1], [/^(chorritos?)$/, 'chorrito', 1],
  ];
  function parseQty(line) {
    const n = norm(line).replace(/½/g, ' 1/2').replace(/¼/g, ' 1/4').replace(/¾/g, ' 3/4').trim();
    const m = n.match(/^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?|[a-z]+)\s*(?:-\s*\d+(?:[.,]\d+)?\s*)?([a-z\/]+)?/);
    if (!m) return null;
    let qty;
    const q = m[1];
    if (/^\d+\s+\d+\/\d+$/.test(q)) { const [w, f] = q.split(/\s+/); const [a, b] = f.split('/'); qty = +w + a / b; }
    else if (q.includes('/')) { const [a, b] = q.split('/'); qty = a / b; }
    else if (/^\d/.test(q)) qty = parseFloat(q.replace(',', '.'));
    else if (WORD_NUM[q] !== undefined) qty = WORD_NUM[q];
    else return null;
    if (!isFinite(qty) || qty <= 0) return null;
    const u = m[2] && UNITS.find(([re]) => re.test(m[2]));
    return u ? { qty: qty * u[2], unit: u[1] } : { qty, unit: '' };
  }
  const fmtNum = x => (Math.round(x * 10) / 10).toString().replace('.', ',');
  function sumQuantities(lines) {
    const total = {};
    let unknown = 0;
    for (const l of lines) {
      const p = parseQty(l);
      if (!p) { unknown++; continue; }
      total[p.unit] = (total[p.unit] || 0) + p.qty;
    }
    const order = ['', 'g', 'ml'];
    const parts = Object.keys(total).sort((a, b) => (order.indexOf(a) + 1 || 9) - (order.indexOf(b) + 1 || 9)).map(u => {
      const v = total[u];
      if (u === 'g') return v >= 1000 ? `${fmtNum(v / 1000)} kg` : `${fmtNum(v)} g`;
      if (u === 'ml') return v >= 1000 ? `${fmtNum(v / 1000)} l` : `${fmtNum(v)} ml`;
      if (!u) return fmtNum(v);
      return `${fmtNum(v)} ${u}${v > 1 ? 's' : ''}`;
    });
    return { text: parts.join(' · '), unknown };
  }

  const api = { MAX_MISSING, norm, matchRecipes, lineIsMissing, parseQty, sumQuantities };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FridgeMatch = api;
})(typeof window !== 'undefined' ? window : globalThis);
