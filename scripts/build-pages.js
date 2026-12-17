#!/usr/bin/env node
// scripts/build-pages.js — genera las páginas públicas de recetas (SEO) a partir de data/recipes.json.
//
//   recetas/index.html                 todas las recetas
//   recetas/<id>/index.html            una página por receta (con datos estructurados Recipe)
//   recetas/con/<ingrediente>/         "Recetas con calabacín", para ingredientes con ≥3 recetas
//   recetas/{desayuno,comida,cena}/    una página por comida (+ <comida>/con-<ingrediente>/, "Cenas con huevo")
//   recetas/con/<a>-y-<b>/             combinaciones de dos ingredientes protagonistas con ≥6 recetas
//   recetas/<tema>/                    temas por reglas (THEMES: rápidas, baratas, vegetarianas…) y colecciones a mano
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
const GROUP = Object.fromEntries(cat.vocabulary.map(v => [v.name, v.group]));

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
// Páginas temáticas por reglas (se recalculan solas al cambiar el catálogo). Solo se publican si
// reúnen al menos MIN_THEME recetas. `test` recibe la receta; `pick` ordena/limita si hace falta.
const MIN_THEME = 8;
// Condimentos y acompañantes: combinan con todo, no definen el plato
const SUPPORT = new Set(['ajo', 'cebolla', 'caldo', 'vino', 'leche', 'mantequilla', 'pan rallado', 'levadura', 'maicena', 'perejil', 'laurel', 'pimentón', 'guindilla', 'tomate frito', 'nata']);
const nameRe = re => r => re.test(r.name);
const stepsTxt = r => r.steps.join(' ').toLowerCase();
const linesTxt = r => r.lines.join(' ').toLowerCase();
const MEAT_RE = /\b(pollo|gallina|carne|ternera|cerdo|lomo|costill|jam[oó]n|chorizo|beicon|bacon|panceta|tocino|salchich|morcilla|longaniza|butifarra|sobrasada|pavo|pato|cordero|cabrito|conejo|h[ií]gado|lac[oó]n|chicharr|manteca de cerdo|at[uú]n|bonito|pescado|merluza|bacalao|salm[oó]n|sardina|anchoa|boquer|gamba|langostin|camar[oó]n|calamar|sepia|pulpo|mejill|almeja|surimi|trucha|dorada|lubina|caballa|rape|marisco|gelatina)/;
const isVeggie = r => !MEAT_RE.test(linesTxt(r) + ' ' + r.name.toLowerCase()) && !/\bcaldo\b(?! de verdura)/.test(linesTxt(r));
const SWEET_RE = /az[uú]car|\bmiel\b|chocolate|cacao|mermelada|membrillo|dulce de leche|nutella|sirope|confitura|leche condensada/;
const isSweet = r => SWEET_RE.test(linesTxt(r)) || r.ingredients.some(i => ['plátano', 'fresa', 'manzana', 'arándano', 'canela', 'dátil', 'mango'].includes(i)) || /(bizcocho|magdalena|galleta|palmera|ensaimada|churro|tortita|panqu|gofre|donut|rosquilla|crep(e|a)s? dulce|kaiserschmarrn|torrija|porridge|granola)/i.test(r.name);
const MINOR_VEG = new Set(['ajo', 'cebolla', 'guindilla', 'tomate frito']);
const KIDS_DISH = /(macarr|espagueti|pasta|pizza|croqueta|nugget|tortilla|hamburguesa|alb[oó]ndiga|lasa|canel[oó]n|pollo|empanad|s[aá]ndwich|quesadilla|arroz a la cubana|arroz con tomate|crep|tortita|patatas|pur[eé]|salchich|fingers|tiras|filete|huevo|calzone|burrito|taco|wrap|ñoqui|gratin|sopa de letras|fideo)/i;
const usesOven = r => /\bhorno\b/.test(stepsTxt(r)) && !/microondas/i.test(r.name);
const CHEAP = new Set(['huevo', 'patata', 'arroz', 'pasta', 'lenteja', 'garbanzo', 'alubia', 'cebolla', 'ajo', 'tomate', 'tomate frito', 'zanahoria', 'pan', 'pan rallado', 'leche', 'pimiento', 'col', 'calabacín', 'calabaza', 'atún', 'pollo', 'perejil', 'pimentón', 'laurel', 'caldo', 'judía verde', 'espinaca', 'puerro', 'maíz', 'guisante', 'avena', 'plátano', 'manzana', 'naranja', 'limón', 'yogur', 'queso', 'salchicha', 'chorizo', 'sardina', 'harina', 'mantequilla']);
const KIDS_NO = /guindilla|picante|vino|cerveza|co[ñn]ac|brandy|whisky|vodka|ron\b|anchoa|h[ií]gado|caracol|morcilla|callos|sesos/;
const KIDS_YES = new Set(['pasta', 'pollo', 'huevo', 'patata', 'queso', 'arroz', 'salchicha', 'carne picada', 'jamón', 'pan', 'masa de pizza', 'tortilla de trigo', 'atún', 'maíz', 'plátano']);
const THEMES = [
  { slug: 'recetas-rapidas', chip: '⚡ Rápidas', h1: '⚡ Recetas rápidas en 20 minutos o menos', what: 'recetas rápidas',
    lead: 'Para cuando llegas tarde y con hambre: platos que están listos en 20 minutos o menos, de principio a fin.', test: r => r.time && r.time <= 20 },
  { slug: 'cenas-rapidas', chip: '🌙 Cenas rápidas', h1: '🌙 Cenas rápidas y fáciles', what: 'cenas rápidas',
    lead: 'Ideas de cena en 20 minutos o menos: revueltos, tostas, salteados, ensaladas templadas y más.', test: r => r.meals.includes('cena') && r.time && r.time <= 20 },
  { slug: 'comidas-rapidas', chip: '☀️ Comidas rápidas', h1: '☀️ Comidas rápidas para el día a día', what: 'comidas rápidas',
    lead: 'Platos de comida en media hora o menos, para los días con poco tiempo entre semana.', test: r => r.meals.includes('comida') && r.time && r.time <= 30 },
  { slug: 'desayunos-rapidos', chip: '🌅 Desayunos rápidos', h1: '🌅 Desayunos rápidos en 10 minutos', what: 'desayunos rápidos',
    lead: 'Desayunos que se preparan en 10 minutos o menos: tostadas, batidos, gachas de avena, huevos…', test: r => r.meals.includes('desayuno') && r.time && r.time <= 10 },
  { slug: 'desayunos-salados', chip: '🍳 Desayunos salados', h1: '🍳 Desayunos salados', what: 'desayunos salados',
    lead: 'Para quien prefiere empezar el día con huevos, tostadas con tomate, aguacate o queso en vez de dulce.', test: r => r.meals.includes('desayuno') && !isSweet(r) },
  { slug: 'desayunos-dulces', chip: '🥞 Desayunos dulces', h1: '🥞 Desayunos dulces caseros', what: 'desayunos dulces',
    lead: 'Tortitas, gachas, tostadas con fruta, batidos y bizcochos sencillos para un desayuno dulce hecho en casa.', test: r => r.meals.includes('desayuno') && isSweet(r) },
  { slug: 'recetas-faciles', chip: '👌 Fáciles', h1: '👌 Recetas fáciles para principiantes', what: 'recetas fáciles',
    lead: 'Recetas sencillas, con pocos pasos y técnicas básicas, para cocinar aunque no tengas mucha práctica.', test: r => r.difficulty === 1 && r.steps.length <= 6 },
  { slug: 'pocos-ingredientes', chip: '🧺 Pocos ingredientes', h1: '🧺 Recetas con pocos ingredientes', what: 'recetas con pocos ingredientes',
    lead: 'Platos con 4 ingredientes principales o menos (sin contar sal, aceite y otros básicos de cocina). Ideales para cuando la nevera está casi vacía.', test: r => mainIngs(r).length <= 4 },
  { slug: 'recetas-baratas', chip: '💶 Baratas', h1: '💶 Recetas baratas para comer bien gastando poco', what: 'recetas baratas',
    lead: 'Recetas con ingredientes económicos de toda la vida: huevos, patatas, legumbres, arroz, pasta y verduras de temporada. Perfectas para la cuesta de enero o para final de mes.', test: r => mainIngs(r).length <= 7 && mainIngs(r).every(i => CHEAP.has(i)) },
  { slug: 'vegetarianas', chip: '🥦 Vegetarianas', h1: '🥦 Recetas vegetarianas', what: 'recetas vegetarianas',
    lead: 'Recetas sin carne ni pescado: verduras, legumbres, huevos, pasta, arroz y quesos. Revisa siempre las etiquetas si sigues una dieta estricta.', test: isVeggie },
  { slug: 'recetas-de-verduras', chip: '🥬 De verduras', h1: '🥬 Recetas de verduras', what: 'recetas de verduras',
    lead: 'Platos en los que mandan las verduras y hortalizas: salteados, cremas, al horno, rellenas y más.', test: r => { if (!isVeggie(r) || /^(arroz|huevo|tortilla de patata|pan|bizcocho)/i.test(r.name)) return false; const lead = mainIngs(r).filter(i => !SUPPORT.has(i) && GROUP[i] !== 'Especias y hierbas'); const veg = lead.filter(i => GROUP[i] === 'Verduras y hortalizas' && !MINOR_VEG.has(i) && i !== 'patata'); return veg.length >= 2 && veg.length >= lead.length / 2; } },
  { slug: 'recetas-de-legumbres', chip: '🫘 Legumbres', h1: '🫘 Recetas de legumbres', what: 'recetas de legumbres',
    lead: 'Lentejas, garbanzos y alubias: guisos de cuchara, ensaladas, hummus y platos rápidos con legumbre cocida de bote.', test: r => r.ingredients.some(i => ['lenteja', 'garbanzo', 'alubia'].includes(i)) },
  { slug: 'recetas-de-pescado', chip: '🐟 Pescado y marisco', h1: '🐟 Recetas de pescado y marisco', what: 'recetas de pescado y marisco',
    lead: 'Merluza, bacalao, salmón, atún, gambas, mejillones… Recetas de pescado y marisco al horno, a la plancha, en salsa y en guiso.', test: r => r.ingredients.some(i => GROUP[i] === 'Pescado y marisco') },
  { slug: 'recetas-de-carne', chip: '🥩 Carne', h1: '🥩 Recetas de carne', what: 'recetas de carne',
    lead: 'Pollo, cerdo, ternera, cordero, carne picada… Guisos, asados, a la plancha y platos rápidos de carne.', test: r => r.ingredients.some(i => GROUP[i] === 'Carne') },
  { slug: 'ensaladas', chip: '🥗 Ensaladas', h1: '🥗 Ensaladas completas y fáciles', what: 'ensaladas',
    lead: 'Ensaladas frescas y templadas, de verano o de invierno, que sirven como plato único o como acompañamiento.', test: nameRe(/^ensalad/i) },
  { slug: 'sopas-y-cremas', chip: '🍲 Sopas y cremas', h1: '🍲 Sopas, cremas y caldos', what: 'sopas y cremas',
    lead: 'Sopas, cremas de verduras, purés, caldos y gazpachos para entrar en calor o refrescarse.', test: r => /^(sopas?|crema|caldo|consom[eé]|pur[eé]|gazpacho|salmorejo|ajoblanco|porrusalda|vichyssoise)\s/i.test(r.name + ' ') && !/crema (catalana|pastelera)/i.test(r.name) && !isSweet(r) },
  { slug: 'platos-de-cuchara', chip: '🥄 De cuchara', h1: '🥄 Platos de cuchara y guisos', what: 'platos de cuchara',
    lead: 'Guisos, potajes, estofados y cocidos de toda la vida, de los que se hacen sin prisa y saben mejor al día siguiente.', test: nameRe(/(guiso|guisad|estofad|potaje|cocido|fabada|olla|caldereta|lentejas|garbanzos|alubias|judiones|pochas|marmitako|puchero|ragú|chili|cazuela)/i) },
  { slug: 'arroces', chip: '🍚 Arroces', h1: '🍚 Recetas de arroz', what: 'arroces',
    lead: 'Paellas, arroces caldosos y melosos, risottos, arroz al horno y arroces rápidos para cualquier día.', test: nameRe(/^(arroz|paella|risotto|arancini)/i) },
  { slug: 'recetas-de-pasta', chip: '🍝 Pasta', h1: '🍝 Recetas de pasta', what: 'recetas de pasta',
    lead: 'Espaguetis, macarrones, lasañas, canelones y ñoquis: salsas clásicas y versiones rápidas para el día a día.', test: r => r.ingredients.some(i => ['pasta', 'ñoqui'].includes(i)) || /^(lasa|canelon)/i.test(r.name) },
  { slug: 'tortillas-y-huevos', chip: '🥚 Tortillas y huevos', h1: '🥚 Tortillas, revueltos y huevos', what: 'recetas de huevo',
    lead: 'Tortillas, revueltos, huevos rellenos, al plato, escalfados… El huevo es el comodín de cualquier nevera.', test: nameRe(/^(tortilla|revuelto|huevo|frittata|shakshuka|menemen|quiche|pisto con huevo)/i) },
  { slug: 'bocadillos-y-tostas', chip: '🥪 Bocadillos y tostas', h1: '🥪 Bocadillos, sándwiches y tostas', what: 'bocadillos y tostas',
    lead: 'Cenas de pan: sándwiches, tostas, bocadillos, quesadillas, wraps y hamburguesas caseras.', test: nameRe(/(s[aá]ndwich|tosta|tostada|bocadillo|montadito|wrap|quesadilla|burrito|hamburguesa|croque|bruschetta|pan con)/i) },
  { slug: 'al-microondas', chip: '📡 Al microondas', h1: '📡 Recetas al microondas', what: 'recetas al microondas',
    lead: 'Recetas que se hacen enteras en el microondas: sin sartén, sin horno y con muy poco que fregar.', test: r => /microondas/i.test(r.name) },
  { slug: 'al-horno', chip: '🔥 Al horno', h1: '🔥 Recetas al horno', what: 'recetas al horno',
    lead: 'Asados, gratinados, verduras, pescados y pastas al horno: metes la bandeja y te olvidas.', test: usesOven },
  { slug: 'sin-horno', chip: '🍳 Sin horno', h1: '🍳 Recetas sin horno', what: 'recetas sin horno',
    lead: 'Recetas que solo necesitan fuego o ni eso: perfectas si no tienes horno o no quieres encenderlo en verano.', test: r => !/\bhorno\b/.test(stepsTxt(r)) && !/horno/i.test(r.name) },
  { slug: 'sin-cocinar', chip: '🥒 Sin cocinar', h1: '🥒 Recetas sin cocinar', what: 'recetas sin cocinar',
    lead: 'Platos que se montan sin fuego: ensaladas, gazpachos, tostas frías, carpaccios y batidos. Para los días de calor o de pereza.', test: r => !/(horno|sart[eé]n|fre[ií]r|fr[ií]e|cuece|cocer|hierv|herv|olla|cazuela|cazo|plancha|microondas|tuesta|tostar|tostador|dora|sofr[ií]e|calienta|caliente|asa\b|asar|grill|gratina|rehoga|saltea|pocha|cocina|calent|ebullici|fuego|horne|vapor|cocid|derret|fundi|funde|templ|tibi|wok|olla gm|programa)/.test(stepsTxt(r)) && !/olla gm/i.test(r.name) && !/^(arroz|pasta|macarr|espagueti|enchilad|lenteja|garbanzo|alubia)/i.test(r.name) },
  { slug: 'cenas-ligeras', chip: '🌿 Cenas ligeras', h1: '🌿 Cenas ligeras', what: 'cenas ligeras',
    lead: 'Cenas sencillas a base de verduras, huevo, pescado o legumbre, sin fritos ni salsas pesadas.', test: r => r.meals.includes('cena') && !/(fre[ií]r|fr[ií]e|rebozad|reboza|nata|mantequilla|beicon|bacon|chorizo|panceta|tocino|morcilla|bechamel|mayonesa|hojaldre|evaporada|crema de leche|queso|frito)/.test(stepsTxt(r) + linesTxt(r)) && !r.ingredients.some(i => ['pasta', 'arroz', 'pan', 'masa de pizza'].includes(i)) && (!r.time || r.time <= 45) && mainIngs(r).some(i => ['Verduras y hortalizas', 'Pescado y marisco'].includes(GROUP[i]) || i === 'huevo') },
  { slug: 'para-llevar-en-tupper', chip: '🍱 Para el tupper', h1: '🍱 Recetas para llevar en tupper', what: 'recetas para el tupper',
    lead: 'Platos que aguantan bien de un día para otro y se recalientan sin problema: legumbres, arroces, pastas, guisos, tortillas y ensaladas completas.', test: r => r.meals.includes('comida') && /^(ensalada|arroz|pasta|espagueti|macarr|tallar|lasa|lentejas|garbanzos|alubias|guiso|estofado|potaje|quiche|tortilla|empanad|pisto|cuscús|quinoa|pollo al curry|curry|fideu)/i.test(r.name) },
  { slug: 'para-ninos', chip: '🧒 Para niños', h1: '🧒 Recetas que suelen gustar a los niños', what: 'recetas para niños',
    lead: 'Platos sencillos, sin picante ni alcohol, con ingredientes que suelen triunfar en casa: pasta, pollo, huevo, patata, arroz y queso.', test: r => r.difficulty <= 2 && (!r.time || r.time <= 45) && !KIDS_NO.test(linesTxt(r) + ' ' + r.name.toLowerCase()) && mainIngs(r).some(i => KIDS_YES.has(i)) && mainIngs(r).length <= 7 && KIDS_DISH.test(r.name) },
  { slug: 'de-aprovechamiento', chip: '♻️ Aprovechamiento', h1: '♻️ Recetas de aprovechamiento', what: 'recetas de aprovechamiento',
    lead: 'Pan duro, arroz o pollo del día anterior, verduras que se están quedando pochas… Ideas para no tirar comida.', test: r => /(sobra|pan duro|pan del d[ií]a|del d[ií]a anterior|aprovecha|restos de|reutiliza)/.test(r.name.toLowerCase() + ' ' + linesTxt(r)) || /^(croqueta|migas|torrija|ropa vieja|canelon|pastel de carne)/i.test(r.name) },
  { slug: 'recetas-con-queso', chip: '🧀 Con queso', h1: '🧀 Recetas con queso', what: 'recetas con queso',
    lead: 'Gratinados, pizzas, pastas, tostas y ensaladas con mozzarella, parmesano, queso de cabra, feta o queso fresco.', test: r => r.ingredients.includes('queso') },
  { slug: 'recetas-picantes', chip: '🌶️ Picantes', h1: '🌶️ Recetas picantes', what: 'recetas picantes',
    lead: 'Para los que les gusta que pique: platos con guindilla, chile, jalapeño, chipotle o curry.', test: r => r.ingredients.includes('guindilla') || /picante|curry|chile/i.test(r.name) },
];
const byId = new Map(cat.recipes.map(r => [r.id, r]));
for (const c of COLLECTIONS) for (const g of c.groups) for (const id of g.ids) if (!byId.has(id)) throw new Error(`colección ${c.slug}: no existe la receta ${id}`);

const reserved = new Set(['con', ...Object.keys(MEALS), ...COLLECTIONS.map(c => c.slug), ...THEMES.map(t => t.slug)]);
for (const r of cat.recipes) if (reserved.has(r.id)) throw new Error(`id de receta reservado: ${r.id}`);

const photoFirst = list => [...list].sort((a, b) => (b.image ? 1 : 0) - (a.image ? 1 : 0) || a.name.localeCompare(b.name, 'es'));

// Temas: se calculan y solo quedan los que tienen recetas suficientes
const MAX_CARDS = 150;
const themePages = THEMES.map(t => ({ ...t, list: photoFirst(cat.recipes.filter(t.test)) })).filter(t => {
  if (t.list.length < MIN_THEME) { console.warn(`  tema ${t.slug}: solo ${t.list.length} recetas, no se publica`); return false; }
  return true;
});

// Combinaciones de dos ingredientes protagonistas ("Recetas con pollo y patata") y comida + ingrediente
// ("Cenas con huevo"). Se excluyen condimentos y básicos, que combinan con todo y no aportan búsqueda.
const MIN_COMBO = 6;
const isLead = i => !basics.has(i) && !SUPPORT.has(i) && GROUP[i] !== 'Especias y hierbas' && ingSlug.has(i);
const comboMap = new Map();
for (const r of cat.recipes) {
  const m = [...new Set(r.ingredients.filter(isLead))].sort((a, b) => a.localeCompare(b, 'es'));
  for (let i = 0; i < m.length; i++) for (let j = i + 1; j < m.length; j++) {
    const k = m[i] + '|' + m[j]; (comboMap.get(k) || comboMap.set(k, []).get(k)).push(r);
  }
}
const comboPages = [...comboMap].filter(([, l]) => l.length >= MIN_COMBO).map(([k, list]) => {
  // el ingrediente con más recetas va primero: "pollo y patata", no "patata y pollo"
  const [a, b] = k.split('|').sort((x, y) => (byIng.get(y)?.length || 0) - (byIng.get(x)?.length || 0));
  return { a, b, slug: `${slug(a)}-y-${slug(b)}`, list: photoFirst(list) };
}).sort((x, y) => y.list.length - x.list.length);
const MEAL_PLURAL = { desayuno: 'Desayunos', comida: 'Comidas', cena: 'Cenas' };
const mealIngPages = [];
for (const meal of Object.keys(MEALS)) for (const p of ingPages) {
  if (!isLead(p.name)) continue;
  const list = p.list.filter(r => r.meals.includes(meal));
  if (list.length >= MIN_COMBO) mealIngPages.push({ meal, name: p.name, slug: `con-${p.slug}`, list: photoFirst(list) });
}
const ingSlugs = new Set(ingPages.map(p => p.slug));
for (const c of comboPages) if (ingSlugs.has(c.slug)) throw new Error(`combinación ${c.slug} choca con un ingrediente`);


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
${cardList(list)}
${chipsBlock('Por comida', mealIngPages.filter(o => o.name === p.name).map(o => [`/recetas/${o.meal}/${o.slug}/`, `${MEAL_PLURAL[o.meal]} con ${o.name}`]))}
${chipsBlock(`Combina ${p.name} con…`, comboPages.filter(o => o.a === p.name || o.b === p.name).slice(0, 24).map(o => [`/recetas/con/${o.slug}/`, `${cap(o.a)} y ${o.b}`]))}`;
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
${chipsBlock(`${MEAL_PLURAL[meal]} por ingrediente`, mealIngPages.filter(o => o.meal === meal).map(o => [`/recetas/${meal}/${o.slug}/`, `Con ${o.name}`]))}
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

// Página de lista genérica (temas, combinaciones, comida + ingrediente)
function listPage({ crumbs, h1, lead, list, canonical, title, description, campaign, related = '' }) {
  const shown = list.slice(0, MAX_CARDS);
  const body = `
<nav class="crumbs"><a href="/recetas/">Recetas</a> › ${crumbs}</nav>
<h1>${esc(h1)}</h1>
<p class="lead">${esc(lead)}</p>
${cta(`/app?utm_source=recetas&utm_medium=seo&utm_campaign=${campaign}`, 'Buscar con lo que tengo')}
${cardList(shown)}${list.length > shown.length ? `\n<p class="lead">Y ${list.length - shown.length} recetas más en la app: marca lo que tienes y te enseñamos las que puedes hacer.</p>` : ''}
${related}`;
  return layout({ title, description: description.slice(0, 158), canonical, image: list.find(r => r.image)?.image.url, body });
}
const chipsBlock = (title, links) => links.length ? `<h2>${esc(title)}</h2>\n<p class="chips">${links.map(([href, text]) => `<a href="${href}">${esc(text)}</a>`).join('')}</p>` : '';
const sample = list => list.slice(0, 4).map(r => r.name).join(', ');

function themePage(t) {
  const others = themePages.filter(o => o !== t).map(o => [`/recetas/${o.slug}/`, o.chip]);
  return listPage({
    crumbs: esc(t.chip.replace(/^\S+\s/, '')), h1: t.h1, lead: `${t.lead} ${t.list.length} recetas con ingredientes y pasos.`, list: t.list,
    canonical: `/recetas/${t.slug}/`, campaign: t.slug,
    title: `${cap(t.what)}: ${t.list.length} ideas caseras | FridgeShot`,
    description: `${t.list.length} ${t.what}: ${sample(t.list)}… Gratis y paso a paso.`,
    related: chipsBlock('Más ideas', others),
  });
}

function comboPage(c) {
  const rel = comboPages.filter(o => o !== c && (o.a === c.a || o.b === c.a || o.a === c.b || o.b === c.b)).slice(0, 16)
    .map(o => [`/recetas/con/${o.slug}/`, `${cap(o.a)} y ${o.b}`]);
  return listPage({
    crumbs: `<a href="/recetas/con/${ingSlug.get(c.a)}/">Con ${esc(c.a)}</a> › ${esc(c.b)}`,
    h1: `Recetas con ${c.a} y ${c.b}`,
    lead: `${c.list.length} recetas que llevan ${c.a} y ${c.b}. ¿Tienes algo más? Márcalo en la app y te enseñamos primero las que puedes hacer sin comprar nada.`,
    list: c.list, canonical: `/recetas/con/${c.slug}/`, campaign: `con-${c.slug}`,
    title: `Recetas con ${c.a} y ${c.b}: ${c.list.length} ideas | FridgeShot`,
    description: `${c.list.length} recetas con ${c.a} y ${c.b}: ${sample(c.list)}… Fáciles y paso a paso.`,
    related: chipsBlock('Otras combinaciones', [[`/recetas/con/${ingSlug.get(c.a)}/`, `Todas con ${c.a}`], [`/recetas/con/${ingSlug.get(c.b)}/`, `Todas con ${c.b}`], ...rel]),
  });
}

function mealIngPage(p) {
  const label = MEAL_PLURAL[p.meal];
  const otherMeals = mealIngPages.filter(o => o.name === p.name && o !== p).map(o => [`/recetas/${o.meal}/${o.slug}/`, `${MEAL_PLURAL[o.meal]} con ${o.name}`]);
  const sameMeal = mealIngPages.filter(o => o.meal === p.meal && o !== p).slice(0, 20).map(o => [`/recetas/${o.meal}/${o.slug}/`, `Con ${o.name}`]);
  return listPage({
    crumbs: `<a href="/recetas/${p.meal}/">${MEALS[p.meal].label}</a> › Con ${esc(p.name)}`,
    h1: `${MEALS[p.meal].emoji} ${label} con ${p.name}`,
    lead: `${p.list.length} ideas de ${MEALS[p.meal].label.toLowerCase()} con ${p.name}, con ingredientes y pasos.`,
    list: p.list, canonical: `/recetas/${p.meal}/${p.slug}/`, campaign: `${p.meal}-${p.slug}`,
    title: `${label} con ${p.name}: ${p.list.length} recetas fáciles | FridgeShot`,
    description: `${p.list.length} ideas de ${MEALS[p.meal].label.toLowerCase()} con ${p.name}: ${sample(p.list)}… Paso a paso.`,
    related: chipsBlock(`Más con ${p.name}`, [[`/recetas/con/${ingSlug.get(p.name)}/`, `Todas las recetas con ${p.name}`], ...otherMeals]) + chipsBlock(`Otras ideas de ${MEALS[p.meal].label.toLowerCase()}`, sameMeal),
  });
}

function indexPage() {
  const body = `
<h1>Recetas con lo que tienes en la nevera</h1>
<p class="lead">${cat.recipes.length} recetas caseras de desayuno, comida y cena. Elige una, o marca tus ingredientes en la app y te decimos cuáles puedes hacer.</p>
${cta('/app?utm_source=recetas&utm_medium=seo&utm_campaign=indice', 'Buscar con lo que tengo')}
<h2>Especiales</h2>
<p class="chips big">${COLLECTIONS.map(c => `<a href="/recetas/${c.slug}/">${esc(c.chip)}</a>`).join('')}</p>
<h2>Ideas</h2>
<p class="chips big">${themePages.map(t => `<a href="/recetas/${t.slug}/">${esc(t.chip)}</a>`).join('')}</p>
<h2>Por comida</h2>
<p class="chips big">${Object.entries(MEALS).map(([m, v]) => `<a href="/recetas/${m}/">${v.emoji} ${v.label}</a>`).join('')}</p>
<h2>Por ingrediente</h2>
<p class="chips">${ingPages.map(p => `<a href="/recetas/con/${p.slug}/">${esc(cap(p.name))} <small>${p.list.length}</small></a>`).join('')}</p>
<h2>Combinaciones populares</h2>
<p class="chips">${comboPages.slice(0, 60).map(c => `<a href="/recetas/con/${c.slug}/">${esc(cap(c.a))} y ${esc(c.b)} <small>${c.list.length}</small></a>`).join('')}</p>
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
for (const t of themePages) write(`${t.slug}/index.html`, themePage(t));
for (const c of comboPages) write(`con/${c.slug}/index.html`, comboPage(c));
for (const p of mealIngPages) write(`${p.meal}/${p.slug}/index.html`, mealIngPage(p));
for (const r of cat.recipes) write(`${r.id}/index.html`, recipePage(r));

const urls = [
  ['/', '1.0', 'weekly'], ['/recetas/', '0.9', 'weekly'],
  ...COLLECTIONS.map(c => [`/recetas/${c.slug}/`, '0.8', 'weekly']),
  ...Object.keys(MEALS).map(m => [`/recetas/${m}/`, '0.8', 'weekly']),
  ...themePages.map(t => [`/recetas/${t.slug}/`, '0.8', 'weekly']),
  ...mealIngPages.map(p => [`/recetas/${p.meal}/${p.slug}/`, '0.7', 'monthly']),
  ...comboPages.map(c => [`/recetas/con/${c.slug}/`, '0.6', 'monthly']),
  ...ingPages.map(p => [`/recetas/con/${p.slug}/`, '0.7', 'monthly']),
  ...cat.recipes.map(r => [recipeUrl(r), '0.6', 'monthly']),
  ['/privacidad', '0.2', 'yearly'], ['/terminos', '0.2', 'yearly'],
];
fs.writeFileSync(path.join(ROOT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(([u, p, f]) => `  <url><loc>${SITE}${u}</loc><lastmod>${cat.generated}</lastmod><changefreq>${f}</changefreq><priority>${p}</priority></url>`).join('\n')}
</urlset>
`);
console.log(`✔ recetas/: ${cat.recipes.length} recetas · ${ingPages.length} ingredientes · ${Object.keys(MEALS).length} comidas · ${themePages.length} temas · ${comboPages.length} combinaciones · ${mealIngPages.length} comida+ingrediente · sitemap ${urls.length} URLs`);
