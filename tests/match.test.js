// Emparejamiento de recetas (assets/match.js) contra el catálogo real (data/recipes.json).
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { ROOT } = require('./helpers');
const { matchRecipes, lineIsMissing, MAX_MISSING } = require(path.join(ROOT, 'assets/match.js'));
const catalog = require(path.join(ROOT, 'data/recipes.json'));

test('tortilla de patatas: con huevo, patata y cebolla no falta nada', () => {
  const res = matchRecipes(catalog, ['huevo', 'patata', 'cebolla'], 'cena');
  const tortilla = res.find(x => /^tortilla de patatas?$/i.test(x.recipe.name));
  assert.ok(tortilla, 'la tortilla de patatas debería salir para cenar');
  assert.deepEqual(tortilla.missing, []);
  assert.ok(res.indexOf(tortilla) < 30, 'debería salir entre las primeras');
});

test('orden: primero las que menos faltan; nunca recetas sin nada en común ni con demasiado que comprar', () => {
  const res = matchRecipes(catalog, ['pollo', 'arroz', 'tomate', 'ajo'], 'comida');
  assert.ok(res.length > 10);
  for (let i = 1; i < res.length; i++) assert.ok(res[i - 1].missing.length <= res[i].missing.length, `orden roto en ${i}`);
  for (const x of res) {
    assert.ok(x.got >= 1, x.recipe.name);
    assert.ok(x.missing.length <= MAX_MISSING, x.recipe.name);
    assert.ok(x.recipe.meals.includes('comida'), x.recipe.name);
    assert.ok(!x.missing.some(m => catalog.basics.includes(m)), `${x.recipe.name}: un básico cuenta como "falta"`);
  }
});

test('sin ingredientes: todas las recetas de esa comida, con foto primero', () => {
  const res = matchRecipes(catalog, [], 'desayuno');
  assert.equal(res.length, catalog.recipes.filter(r => r.meals.includes('desayuno')).length);
  const firstNoPhoto = res.findIndex(x => !x.recipe.image);
  if (firstNoPhoto > 0) assert.ok(res.slice(firstNoPhoto).every(x => !x.recipe.image));
});

test('sin comida elegida: busca en todo el catálogo', () => {
  const all = matchRecipes(catalog, ['huevo'], null);
  const cena = matchRecipes(catalog, ['huevo'], 'cena');
  assert.ok(all.length > cena.length);
});

test('lineIsMissing: reconoce el ingrediente en la línea (plurales incluidos)', () => {
  assert.equal(lineIsMissing('1 frasco de lentejas en conserva', ['lenteja']), true);
  assert.equal(lineIsMissing('300 g de chorizo', ['chorizo']), true);
  assert.equal(lineIsMissing('2 huevos', ['lenteja', 'chorizo']), false);
  assert.equal(lineIsMissing('Sal', []), false);
});
