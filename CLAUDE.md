# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

FridgeShot is a PWA recipe finder (954 recipes: ~583 from Wikilibros + ~371 originals in scripts/originals/): the user marks what's in the fridge, picks desayuno/comida/cena, and gets real recipes ranked by how few ingredients are missing. Live at fridgeshot.app. **There is no AI and no per-use cost** (since 2026-12, after the OpenAI account ran out of credits): recipes come from a static catalog built offline from Wikilibros, and matching runs in the browser. No framework, no build step — vanilla JS frontend + Vercel serverless Node.js backend (only health, client-error, waitlist and dormant Stripe).

## Working copy

Work in `~/Developer/fridgeshot` (a plain clone, outside OneDrive). Do NOT run builds from a copy inside OneDrive: Files On-Demand makes files cloud-only (reads time out) and its sync deleted freshly generated `recetas/` folders after `build-pages.js` rewrote the directory. `scripts/.cache/`, `.env.local` and `.mcp.json` are gitignored, so copy them by hand into a new clone.

## Commands

```bash
npm test                                          # all tests (node:test, serial)
node --test tests/match.test.js                   # one file
node --test --test-name-pattern="catálogo" "tests/*.test.js"  # by test name
npm run smoke [url]                               # live checks, default https://fridgeshot.app
npm run catalog                                   # rebuild data/recipes.json + recetas/ pages (see Recipe catalog)
npm run pages                                     # only regenerate recetas/ + sitemap.xml from data/recipes.json
node e2e/run.js                                   # real-Chromium E2E (needs: npm i --no-save playwright && npx playwright install chromium)
```

No build step and no linter: HTML/JS files are served as-is. `tests/guardrails.test.js` parses every inline `<script>` in `app.html` to catch syntax errors. Node ≥20.19 (required by `@sentry/node` v11).

## Deploy

```bash
npm run deploy    # tests → push master+main → waits for prod to serve the commit → smoke test
```

`scripts/deploy.js` pushes with explicit refspecs (`master:master master:main`), so it doesn't depend on local git config. If the smoke test fails after deploy, it prints rollback steps (Vercel → Deployments → Instant Rollback). A `pre-push` hook (`.githooks/`, enabled with `git config core.hooksPath .githooks`; run that on any fresh clone) runs `npm test` before every push.

Do NOT run `git push origin master` — Vercel's Production Branch is `main`, not `master`, and the Vercel REST API does not expose a way to change it. The local git config also has a dual refspec configured:

```
[remote "origin"]
  push = refs/heads/master:refs/heads/master
  push = refs/heads/master:refs/heads/main
```

So `git push origin` (with no args) pushes `master` up as **both** `master` (preview) and `main` (production) in one shot. If you push with an explicit ref (`git push origin master`), only master goes up and production won't update.

To test API functions locally, install the Vercel CLI (`npm i -g vercel`) and run `vercel dev` — it reads `.env.local` for secrets.

## Recipe catalog

```bash
npm run catalog            # rebuilds data/recipes.json (cache in scripts/.cache/, only new lookups hit the network) + pages
node scripts/build-catalog.js --refresh   # re-downloads everything from Wikimedia/Openverse (slow; backs off on 429)
```

`scripts/build-catalog.js` downloads every recipe page of Spanish Wikibooks "Artes culinarias" (template `{{Artes culinarias/Datos de receta}}`), parses ingredients/steps/time/servings, normalizes ingredient names (`SYNONYMS`, plurals, longest known prefix), groups them (`GROUPS`), classifies each recipe into `meals` (desayuno/comida/cena — `classify()`; drops sauces, doughs, desserts, drinks) and finds a photo on Wikimedia Commons (own image → es.wikipedia pageimage → strict Commons search whose filename must start with the dish name; `BAD_IMAGES` blocklist). **Original recipes** live in `scripts/originals/*.json` (written for FridgeShot, own text; `{name, meals, time, servings, difficulty 1-3, ingredients, lines, steps}`); the builder merges them with `origin: 'fridgeshot'`, `source: 'fridgeshot'`, and shows "Receta original de FridgeShot" instead of the Wikilibros credit. Photos without a Commons match are searched in **Openverse** (Flickr only, licenses by/by-sa/cc0/pdm, same strict title rule) → `image.via: 'Flickr'`, hosted on `live.staticflickr.com`. Lookups are cached per key (`cachedLookup`), so adding recipes only queries the new ones. Output: `data/recipes.json` (committed, served and cached by the SW). When a recipe is misclassified or has a wrong photo, fix the rules/blocklist in the builder and rebuild — never hand-edit the JSON. Hand-reviewed removals go in `DROP_TITLES`, nicer names for numbered Wikilibros titles in `DISPLAY_NAME` (id unchanged). Ingredient lines are read from the `{{ing}}` tags **plus** a scan of the line text (accent- and plural-tolerant, `SCAN_FIX` neutralises phrases like "aceite de maíz", "huevo de gallina", "(puede sustituirse por pollo)"). The catalog also ships `aliases` (synonym → canonical, e.g. mozzarella → queso) that the app's search uses.

**Licensing:** recipes are CC BY-SA 4.0 (Wikilibros) and photos carry their own Commons author/license. Every recipe detail and every share must show the attribution (source link + photo author/license) — guardrail test. Don't scrape commercial recipe sites (copyright); TheMealDB needs a paid key for production; Spoonacular/Edamam terms forbid caching; RecipeNLG is non-commercial.

**Public recipe pages (SEO):** `scripts/build-pages.js` turns the catalog into static HTML committed to the repo: `recetas/<id>/` (schema.org `Recipe` JSON-LD, attribution, similar recipes, CTA → `/app?receta=<id>`), `recetas/con/<ingredient>/` (ingredients with ≥3 recipes), `recetas/{desayuno,comida,cena}/`, `recetas/index.html`, themed collections (`COLLECTIONS` in `build-pages.js`, hand-picked recipe ids grouped by section, e.g. `recetas/sobras-de-navidad/`; the build fails if an id disappears), rule-based themes (`THEMES`: `recetas/recetas-rapidas/`, `vegetarianas/`, `recetas-baratas/`… — a `test(recipe)` filter each, published only with ≥8 recipes; the guardrail fails if a theme drops below that, so fix its rule), two-ingredient combos `recetas/con/<a>-y-<b>/` and meal+ingredient pages `recetas/<meal>/con-<ingredient>/` (both ≥6 recipes, condiments excluded via `SUPPORT`), shared `recetas/estilo.css`, and `sitemap.xml`. No JS, no functions. Always regenerate after changing the catalog (`npm run catalog` does both) — a guardrail fails if pages and catalog drift, or if the landing links to a missing `/recetas/` page. The app's share uses the public page URL (`recipePageUrl()`), and `/app?receta=<id>` opens that recipe directly (`openRecipeById()`).

`assets/match.js` (UMD: `window.FridgeMatch` in the browser, `require()` in tests) is the single matching implementation: filter by meal, drop recipes with 0 matches or more than `MAX_MISSING` (4) missing, sort by fewest missing → most matched → has photo. `BASICS` (sal, agua, aceite, pimienta, azúcar, vinagre, harina) never count as missing. Tested in `tests/match.test.js`.

## Tests, CI and monitoring

- `npm test` — `node:test`, no extra deps (`tests/`): endpoints, rate limit/env helpers, `tests/match.test.js` (matching against the real catalog) and `tests/guardrails.test.js`, which enforces the architecture rules below (withSentry everywhere, `rateLimit(req, res, …)` signature, no AI endpoints/OpenAI anywhere, valid catalog with attribution, `recetas/` pages in sync with the catalog, ≤12 functions for Vercel Hobby, CSP origins incl. Wikimedia, non-async `onAuthStateChange`, self-hosted Supabase SDK, app only calls client-error/stripe, SW STATIC files exist + `/data` network-first). When you add a rule to this file, add a guardrail test for it.
- `npm run smoke [url]` — cheap checks against a live deploy : pages load, `/data/recipes.json` serves ≥300 recipes, every endpoint returns 400 on invalid input (a 5xx/503 means broken infra), `/api/health` ok.
- `.github/workflows/ci.yml` — tests on every push/PR (the `e2e/run.js` job — Playwright, real Chromium against a local static server, external requests blocked, fails on any JS error — is written in `docs/ci-e2e-job.yml` but not yet in ci.yml: the stored GitHub token lacks the `workflow` scope, so any push touching `.github/workflows/` is rejected); smoke test after each Vercel production deploy (`deployment_status`) and daily.
- `GET /api/health` (also served at `/api/keepalive` via rewrite) — checks env vars, Supabase and Upstash; 200/503. It's the daily Vercel cron (keeps free-tier Supabase/Upstash alive) and the URL for the external uptime monitor.
- Browser errors (`window.onerror` + `unhandledrejection`) are sent to Sentry through `POST /api/client-error`, tagged `source:frontend`.

`test/` (singular) holds old sample fridge images from the AI era; unused.

## Architecture

```
index.html          Landing page (SEO, waitlist) — no pricing/Pro shown
app.html            Main app (~4600 lines, single file, vanilla JS)
404.html, privacidad.html, terminos.html   Static pages (/privacidad, /terminos via rewrites)
manifest.json, sw.js                       PWA manifest + service worker
assets/             Served in production (icons, logo, og-image, supabase.min.js, match.js)
data/recipes.json   Recipe catalog (generated by scripts/build-catalog.js, served + SW-cached)
recetas/            Generated public recipe pages (scripts/build-pages.js) — don't edit by hand
e2e/                Playwright E2E (CI only, not deployed)
api/
  _auth.js          isProUser(req)
  _env.js           trims env vars on load (a pasted trailing \n broke Upstash once) + list of required vars
  _ratelimit.js     rateLimit() — Upstash Redis sliding window; Redis down/slow >2s or unset on Vercel → per-instance in-memory limit + one Sentry event
  _sentry.js        withSentry(handler) — wraps all endpoints; flushes captured events before the response ends (serverless freezes after responding)
  health.js         GET  /api/health — service/env checks; daily cron + uptime monitor target
  client-error.js   POST /api/client-error — browser JS errors → Sentry (20/h per IP)
  waitlist.js       POST /api/waitlist — email capture to Supabase
  stripe/           checkout, webhook, status, portal (dormant, see below)
scripts/            deploy.js, smoke.js, build-catalog.js, build-pages.js, originals/
docs/               SERVICIOS.md (what each external service is + cost), guion-video-ads.md
marketing/          Non-deployed marketing material (see Marketing)
```

`vercel.json` sets `maxDuration` 15s for the Stripe webhook; the rest use the default.

**App flow (`app.html`):** setup/home (`renderHome()`: greeting, search-style button `#setupNextBtn` → ingredients, segmented meal control preselected by hour, "Tu nevera" card → straight to results when the fridge has items, horizontal ideas carousel — recipes you can make now, else a daily-stable shuffle of photo recipes — seasonal row for `/recetas/sobras-de-navidad/` from Dec 1 to Jan 7). A bottom **tab bar** (`#tabbar`: Inicio, Nevera, Mi semana, Guardadas, with badges) shows on the top-level screens `TAB_SCREENS` (setup, saved, week) via `updateTabbar()` in `showScreen()`; icons are inline SVG line icons, not emojis → ingredients picker (collapsible groups from `CATALOG.vocabulary`, search, "Mi nevera" persisted in `localStorage.fridgeshot_fridge` + `user_preferences.pantry_items`) → results (`generateRecipes()` — historical name, it only queries the catalog; pages of 20) → detail (missing ingredients highlighted, servings scaler, step mode, shopping list, share, credits). `toAppRecipe()` maps catalog entries to the legacy recipe shape the saved/shopping/share code expects; `enrichFromCatalog()` adds photo/source to recipes saved in the AI era. **Mi semana** (`screen-week`): recipes assigned to weekdays in `localStorage.fridgeshot_week` (+ `fridgeshot_week_at`, last edit time), synced to `user_preferences.week_menu` when signed in (newest `at` wins; catalog recipes stored by id only; sync silently disables itself if migration `20261214000000_week_menu.sql` isn't applied). Combined shopping list of what's missing vs "Mi nevera", with quantities summed by `FridgeMatch.sumQuantities()`. Recipes without a photo show a colour cover (`recipe.art = {e: emoji, c: colour}`, computed in `build-catalog.js` from the main ingredient; `recipeArtHtml()`), also used as the `onerror` fallback of broken photos.

## Key patterns

**Every endpoint is wrapped in `withSentry()`** from `_sentry.js`. Don't add new endpoints without it. `withSentry` only catches *uncaught* exceptions — if a handler catches an error itself (e.g. Stripe/Supabase errors that return a 4xx/5xx to the client), also call `captureError(err, {context})` from `_sentry.js` so it reaches Sentry.

**Pro gate:** `_auth.js` `isProUser()` returns `true` for everyone and no endpoint calls it anymore (its only caller, `/api/analyze`, was removed with the AI). Do not add Pro gates without reverting this first.

**Stripe / Pro (€3.99/mo) is dormant, not removed** — endpoints, env vars and the `user_subscriptions` table stay because it will be reactivated. The landing shows no pricing, so nothing user-facing (copy, marketing) may promise paid features until then.

**Rate limits (per IP; no-op locally without `UPSTASH_REDIS_REST_URL`, in-memory fallback on Vercel):**
- `/api/waitlist` — 5 per hour
- `/api/client-error` — 20 per hour

**Stripe webhook** (`api/stripe/webhook.js`) requires raw body — Vercel's body parser is disabled via `module.exports.config = { api: { bodyParser: false } }`. Do not change this.

**CDN cache on HTML:** `vercel.json` pins `/`, `*.html`, `/manifest.json` to `s-maxage=60`, `/app` to `s-maxage=0` (no CDN cache — stale edge responses caused the app to serve outdated JS), and `sw.js` to `s-maxage=0`. Do not raise `/app` above 0.

**`.vercelignore` keeps internal files off the public site.** With no framework, Vercel serves every file in the repo, so `CLAUDE.md`, `docs/`, `marketing/`, `tests/`, `scripts/`, `e2e/`, etc. were publicly readable until it was added. Any new internal folder or file at the root must be added there (guardrail test enforces the current list).

**Content-Security-Policy** is set in `vercel.json` for all routes. Any new external origin (script CDN, analytics, ad pixel like TikTok/Meta, image host, API) must be added (recipe photos need `upload.wikimedia.org`, `thumb.wikimedia.org` and `live.staticflickr.com` in `img-src`) to the matching CSP directive or the browser silently blocks it.

**Service worker** (`sw.js`, cache `fridgeshot-v16`): `/api/*` is network-only (returns a 503 JSON offline error), navigations and `/data/*` (the catalog) are network-first with a cached copy for offline, static files cache-first. Bump `CACHE` whenever a file in its `STATIC` list changes. The SW only handles same-origin requests — never route Supabase/Google/PostHog through it.

**Supabase auth callback must stay synchronous:** never make the `onAuthStateChange` callback `async` or `await` Supabase calls inside it — supabase-js runs it under its auth lock and any awaited `_supabase.from()`/`getSession()` deadlocks (login hangs, sync never ends). Defer work with `setTimeout(..., 0)` (see `onUserAvailable`). Auth uses `flowType: 'implicit'` on purpose (PKCE breaks when the OAuth return lands in a different browser context, e.g. iOS PWA → Safari). Google blocks OAuth inside in-app browsers (TikTok/Instagram) — `isInAppBrowser()` shows a hint instead.

**Supabase SDK is self-hosted** at `/assets/supabase.min.js` (loaded via `<script src="/assets/supabase.min.js">`). Do NOT switch back to the jsDelivr CDN — it gets blocked by corporate/strict network firewalls, causing `window.supabase` to be undefined and silently breaking all auth. To upgrade the SDK version, download the new UMD bundle from jsDelivr and replace the file.

**`window.onerror` diagnostic banner** is active in `app.html` — any uncaught JS error shows a red banner at the top of the screen. Keep it; it has caught real production issues.

## Frontend

`app.html` stacks several `:root` blocks in one `<style>`: the original light-green block (top of the style tag), the "FRIDGESHOT 2.0 — REDESIGN VISUAL" warm block, and the **"DARK PREMIUM THEME"** block (search for that comment) that wins the cascade. When adjusting colors, edit the Dark Premium block — the earlier ones are dead but still there because thousands of lines of CSS in between hardcode individual overrides that would break if the tokens vanished.

The landing (`index.html`) uses the same palette (`#00C896` / `#F97316` / `#0F1117` / `#1A1D27` / `#F0F2F5` / `#8B949E`) as loose vars declared inline in its `<style>`.

## Marketing (marketing/)

All marketing material lives in `marketing/` (`tiktok/`, `reddit/`, excluded from deploy via `.vercelignore`), never in `/assets/` — that folder is deployed to production. `marketing/reddit/posts.md` has draft posts per community.

`marketing/tiktok/` is for short TikTok reels (in progress). Script: `docs/guion-video-ads.md` (hook = "no sé qué cocinar", close with "gratis, sin tarjeta"). Planned flow: AI hook clips generated manually in Kling 3.0 (free tier, no API — generate at klingai.com, save to `marketing/tiktok/assets/raw/`) + real app screen recordings + TTS narration (ElevenLabs) + captions, assembled with Remotion into 9:16 MP4.

## PWA icons

Icons live in `/assets/` and are versioned in the URL (`icon-180-v2.png`, `icon-192-v2.png`, `icon-512-v2.png`) because iOS caches `apple-touch-icon` by URL and ignores manifest refreshes. Any icon redesign requires bumping the suffix everywhere — otherwise iPhones that have already visited the site keep serving the old icon indefinitely.

To regenerate the PNGs from `assets/logo.svg`, install `sharp` temporarily (`npm install --no-save sharp`) and run a one-shot Node script that calls `sharp(svg, { density: 400 }).resize(size, size).png().toFile(...)` for each size. After generating, delete the temp `node_modules/sharp` / `@img` folders — sharp is not a runtime dep. Bump `CACHE` version in `sw.js` in the same commit.

## Analytics (PostHog)

PostHog only loads in `app.html`; the landing forwards its query string (UTM params from Reddit/ads links) to every `/app` link so attribution survives the click (guardrail test). Events tracked in `app.html` (via `capture(...)`): `app_opened`, `recipes_generated` (meal, ingredients_selected, results, ready_count), `recipe_detail_opened`, `recipe_page_opened` (arrived via `/app?receta=`), `home_idea_opened` (tap on a home carousel card), `week_recipe_added`, `week_shopping_list_opened`, `recipe_saved`, `recipe_unsaved`, `recipe_shared`, `user_signed_in`, `pro_modal_opened`, `checkout_started`. The AI-era events (`photo_analyzed`, `analyze_started`, `chat_opened`, …) no longer fire. Anonymous users are tracked by device ID; on Google sign-in, PostHog identifies the user so all past events attach to the account.

## Supabase tables

| Table | Purpose |
|---|---|
| `user_subscriptions` | Stripe subscription status per user (`active`, `trialing`, `cancelled`) |
| `saved_recipes` | Recipes favourited by users |
| `user_preferences` | `pantry_items` = the user's "Mi nevera" selection; `week_menu` = Mi semana (jsonb `{at, items}`); other columns (time, servings, diet, `kitchen_tools`, `appliance`) are AI-era legacy, written with neutral values |
| `waitlist` | Email capture (upsert by email, rate-limited 5/h) |

Schema changes live in `supabase/migrations/` (the Supabase MCP is read-only, so apply them from the Supabase dashboard SQL editor).

## Environment variables

All must be set in Vercel dashboard (Settings → Environment Variables):

```
SUPABASE_URL
SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY
UPSTASH_REDIS_REST_URL
UPSTASH_REDIS_REST_TOKEN
STRIPE_SECRET_KEY
STRIPE_WEBHOOK_SECRET
STRIPE_PRICE_ID         # price ID of the Pro €3.99 subscription
SENTRY_DSN
```

## External services

| Service | What it does | Dashboard |
|---|---|---|
| Vercel | Hosting + serverless | vercel.com → fridgeshot |
| Supabase | Auth (Google OAuth) + DB | supabase.com → amniuriaesnvgagfjhre |
| Stripe | Pro subscriptions (€3.99/mo, dormant) | dashboard.stripe.com |
| Upstash Redis | Rate limiting (waitlist, client-error) | upstash.com |
| Wikilibros / Wikimedia Commons | Recipe texts (CC BY-SA) + photos, downloaded at build time; photos hotlinked from upload/thumb.wikimedia.org | es.wikibooks.org |
| Openverse / Flickr | Extra CC photos found at build time (api.openverse.org, anonymous: 1000 req/day), hotlinked from live.staticflickr.com | openverse.org |
| PostHog | Analytics (EU host) | posthog.com (project key: phc_yoR4Z9wD2moKZKKvdYsan9dmuyut74crAVxyeAidonKF) |
| Sentry | Error tracking (active) | sentry.io |

## MCP servers (.mcp.json)

`.mcp.json` (gitignored — contains tokens, never commit it) configures: Supabase (read-only), GitHub, **Stripe with a live key and all tools**, Vercel, Sentry. Never run Stripe write operations (refunds, prices, customers, subscriptions) without explicit user confirmation.
