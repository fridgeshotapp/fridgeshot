# Servicios y herramientas de FridgeShot

Documento de referencia: qué es cada servicio, para qué lo usamos, dónde se gestiona y cuánto cuesta.

---

## 1. Vercel
**Qué es:** La plataforma donde vive la app. Es como el "servidor" que hace que fridgeshot.app funcione.

**Para qué lo usamos:**
- Publicar la app en internet (deploy)
- Ejecutar las pocas funciones de backend que quedan (lista de espera, errores del navegador, health check, Stripe dormido)
- Gestionar las variables de entorno (claves privadas)

**Dónde se gestiona:** https://vercel.com → proyecto `fridgeshot`

**Coste:** Gratis (plan Hobby). Límites: 100GB de ancho de banda/mes, funciones serverless incluidas.

**Cuándo necesitarías pagar:** Si la app tiene mucho tráfico (~miles de usuarios activos). Plan Pro: 20$/mes.

---

## 2. Wikilibros + Wikimedia Commons (recetas y fotos)
**Qué es:** Wikilibros (es.wikibooks.org) tiene un recetario libre, "Artes culinarias", con ~1.000 recetas en español. Wikimedia Commons es el banco de fotos libres de Wikipedia.

**Para qué lo usamos:**
- `scripts/build-catalog.js` (`npm run catalog`) descarga las recetas, las limpia, las clasifica en desayuno / comida / cena y busca una foto en Commons. El resultado es `data/recipes.json` (unas 750 recetas), que se sirve como un archivo estático más
- La app busca las recetas en el propio móvil del usuario (`assets/match.js`): no hay servidor ni IA de por medio, así que no cuesta nada por uso
- Las fotos se cargan directamente desde `upload.wikimedia.org` / `thumb.wikimedia.org`
- Si un plato no tiene foto en Commons, se busca en **Openverse** (buscador de fotos libres, sobre todo de Flickr) al generar el catálogo; esas fotos se cargan desde `live.staticflickr.com`. Gratis, sin clave (límite 1.000 búsquedas/día)
- Además hay ~170 **recetas originales de FridgeShot** (`scripts/originals/`), con texto propio
- `scripts/build-pages.js` crea una página pública por receta e ingrediente en `/recetas/` para que Google las encuentre

**Licencia:** las recetas son CC BY-SA 4.0 y cada foto tiene su autor y licencia. Por eso cada receta muestra "Receta de Wikilibros · Foto: autor, licencia". Es obligatorio, no se puede quitar.

**Coste:** Gratis. No hace falta clave ni cuenta.

> Hasta diciembre de 2026 la app usaba OpenAI (GPT-4o) para analizar fotos y generar recetas, y Spoonacular para Airfryer/Thermomix. Ambos se han quitado: ya no se necesitan las variables `OPENAI_API_KEY` ni `SPOONACULAR_API_KEY` y se pueden borrar de Vercel.

---

## 4. Upstash Redis
**Qué es:** Una base de datos en memoria (muy rápida) que usamos como "portero" de la app.

**Para qué lo usamos:**
- **Rate limiting** anti-abuso:
  - Lista de espera: máx. 5/hora por IP
  - Errores del navegador enviados a Sentry: máx. 20/hora por IP
- Buscar recetas no tiene límite: va todo en el móvil del usuario

**Dónde se gestiona:** https://upstash.com → base de datos `fridgeshot-ratelimit`

**Coste:** Gratis hasta 10.000 peticiones/día. Más que suficiente para empezar.

**Variables de entorno:**
- `UPSTASH_REDIS_REST_URL`
- `UPSTASH_REDIS_REST_TOKEN`

---

## 5. Supabase
**Qué es:** Una base de datos PostgreSQL en la nube + sistema de autenticación. Es el "cerebro de datos" de FridgeShot.

**Para qué lo usamos:**
- **Autenticación**: login con Google (gestiona toda la seguridad del login)
- **Base de datos**: guarda las recetas favoritas y preferencias de cada usuario en la nube, para que estén disponibles en cualquier dispositivo

**Tablas creadas:**
- `saved_recipes`: recetas guardadas por cada usuario (nombre, pasos, ingredientes, etc.)
- `user_preferences`: "Mi nevera" de cada usuario (columna `pantry_items`); el resto de columnas son de la época con IA
- `user_subscriptions`: estado de la suscripción Pro por usuario (`active`, `trialing`, `cancelled`)
- `waitlist`: emails capturados en la landing (con anti-abuso 5/h por IP)

**Dónde se gestiona:** https://supabase.com → proyecto `amniuriaesnvgagfjhre`

**Coste:** Gratis hasta 500MB de base de datos y 50.000 usuarios activos/mes. Más que suficiente para empezar. Plan Pro: 25$/mes si creces mucho.

**Variables de entorno:**
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY` (clave pública, va en el frontend)
- `SUPABASE_SERVICE_ROLE_KEY` (clave privada, solo en el servidor)

---

## 6. Google Cloud Console
**Qué es:** La plataforma de Google para desarrolladores. Solo la usamos para una cosa concreta.

**Para qué lo usamos:**
- Crear las credenciales OAuth que permiten el botón "Continuar con Google" en la app
- Cuando un usuario hace clic en ese botón, Google verifica su identidad y se la comunica a Supabase

**Dónde se gestiona:** https://console.cloud.google.com → proyecto `FridgeShot`

**Coste:** Gratis. Google OAuth no tiene coste.

**Credenciales creadas:**
- Client ID: `511262334606-s3ir5buq4b4t7mto3robu2ppevodpn3s.apps.googleusercontent.com`
- Client Secret: guardado en Supabase (Authentication → Providers → Google)

---

## 7. PostHog
**Qué es:** Una herramienta de analytics — te dice exactamente cómo usan los usuarios tu app: cuántos entran, qué hacen, dónde abandonan.

**Para qué lo usamos:**
- Ver cuántos usuarios tiene la app cada día/semana/mes
- Saber qué porcentaje de usuarios que marcan ingredientes llegan a abrir una receta (funnel de conversión)
- Ver qué features se usan más (desayuno/comida/cena, guardado, compartir...)
- Identificar dónde abandona la gente para mejorar esos pasos

**Eventos que registramos:**

| Evento | Cuándo se dispara | Datos que guarda |
|--------|-------------------|-----------------|
| `recipes_generated` | Al buscar recetas | Comida elegida, nº de ingredientes, resultados, cuántas se pueden hacer sin comprar nada |
| `recipe_detail_opened` | Al abrir una receta | Nombre de la receta |
| `recipe_saved` | Al guardar una receta con ❤️ | Nombre, dificultad, tiempo |
| `recipe_unsaved` | Al quitar un guardado | Nombre de la receta |
| `recipe_shared` | Al compartir una receta | Nombre de la receta |
| `user_signed_in` | Al hacer login con Google | Proveedor de login |

**Identificación de usuarios:** Cuando alguien hace login con Google, PostHog asocia todos sus eventos a su cuenta — así puedes ver el historial completo de un usuario concreto.

**Dónde se gestiona:** https://posthog.com → organización `FridgeShot`

**Coste:** Gratis hasta 1.000.000 de eventos al mes. Más que suficiente para empezar.

**Project API Key:** `phc_yoR4Z9wD2moKZKKvdYsan9dmuyut74crAVxyeAidonKF`

---

## Resumen de costes actuales

| Servicio | Coste ahora | Cuándo pagarías |
|----------|-------------|-----------------|
| Vercel | 0€ | Con mucho tráfico |
| Wikilibros / Commons / Openverse | 0€ | Nunca |
| Upstash | 0€ | Nunca en el corto plazo |
| Supabase | 0€ | Con más de 50.000 usuarios |
| Google OAuth | 0€ | Nunca |
| PostHog | 0€ | Con más de 1M eventos/mes |
| Sentry | 0€ | Con más de 5.000 errores/mes |
| Stripe | 1,4% + 0,25€ por cobro | Sólo cuando alguien paga Pro |

**Total hasta tener usuarios reales: 0€**
Ya no hay ningún servicio que cobre por uso. Solo Stripe cobraría una comisión si se reactiva Pro y alguien paga.

---

## 8. Sentry
**Qué es:** Herramienta de tracking de errores. Cuando algo falla en producción, Sentry lo captura y te avisa.

**Para qué lo usamos:**
- Envolvemos TODOS los endpoints (`health`, `client-error`, `waitlist`, `stripe/*`) con `withSentry()` — cualquier excepción no controlada se reporta automáticamente
- También capturamos manualmente errores en catches de Stripe checkout/webhook para verlos aunque devolvamos respuesta al cliente

**Dónde se gestiona:** https://sentry.io

**Coste:** Gratis hasta 5.000 errores/mes.

**Variable de entorno:** `SENTRY_DSN`

---

## 9. Stripe
**Qué es:** Pasarela de pagos. Cobra las suscripciones Pro.

**Para qué lo usamos:**
- **Pro €3,99/mes** con 7 días de prueba gratis
- Checkout hospedado por Stripe (`/api/stripe/checkout`)
- Webhook que actualiza `user_subscriptions` en Supabase cuando cambia el estado (`/api/stripe/webhook`)
- Customer Portal para que el usuario gestione o cancele su suscripción (`/api/stripe/portal`)

**Dónde se gestiona:** https://dashboard.stripe.com

**Coste:** 1,4% + 0,25€ por transacción europea. Sobre 3,99€ ≈ 0,31€ por cobro.

**Variables de entorno:**
- `STRIPE_SECRET_KEY`
- `STRIPE_WEBHOOK_SECRET`
- `STRIPE_PRICE_ID` (id del precio de la suscripción Pro)
