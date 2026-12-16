-- "Mi semana": menú semanal del usuario, para verlo en todos sus dispositivos.
-- Formato: { "at": <ms de la última edición>, "items": [{ "d": 0-6, "id": "<id del catálogo>" } | { "d": 0-6, "r": {receta} }] }
-- Las recetas del catálogo se guardan solo por id; las antiguas (sin id) como copia completa.
alter table public.user_preferences
  add column if not exists week_menu jsonb not null default '{}'::jsonb;
