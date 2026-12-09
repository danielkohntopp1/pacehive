-- ============================================================================
-- PARTE B (2026-12-09): fecha email, phone e is_banned de profiles para
-- anon/authenticated. Aplicar SÓ depois do deploy do código que não usa mais
-- select('*') / profiles(*) com o cliente do usuário.
--
-- A policy de linha "Profiles públicos visíveis" (using true) continua: nomes
-- e fotos de guias/corredores são públicos; os dados de contato não.
-- Dados privados saem pela service role ou pelas RPCs get_my_profile /
-- get_booking_contacts (parte A).
-- ============================================================================

revoke select on public.profiles from anon, authenticated;

grant select (id, name, avatar_url, role, language, ui_locale, strava_stats, created_at, updated_at)
  on public.profiles to anon, authenticated;
