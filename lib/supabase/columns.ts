// Colunas de `profiles` que anon/authenticated podem ler. email, phone e
// is_banned ficam fechados no banco (migration protect_profiles_pii) e só saem
// pela service role, pela RPC get_my_profile (o próprio usuário) ou pela RPC
// get_booking_contacts (partes de um pedido aceito/concluído).
// Nunca usar select('*') ou profiles(*) com o cliente do usuário.
export const PUBLIC_PROFILE_COLUMNS =
  'id, name, avatar_url, role, language, ui_locale, strava_stats, created_at, updated_at'
