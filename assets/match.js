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
  function lineIsMissing(line, missing) {
    const n = norm(line);
    return missing.some(m => {
      const s = norm(m);
      return n.includes(s) || (s.length > 4 && n.includes(s.slice(0, -1)));
    });
  }

  const api = { MAX_MISSING, norm, matchRecipes, lineIsMissing };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FridgeMatch = api;
})(typeof window !== 'undefined' ? window : globalThis);
