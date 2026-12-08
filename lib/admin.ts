// Lista única de administradores. Usada no proxy, no layout do admin,
// nas server actions do admin e no link da sidebar (client) — por isso
// este arquivo não pode importar nada server-only.
export const ADMIN_EMAILS = ['danielkohntopp@gmail.com']

export function isAdminEmail(email: string | null | undefined): boolean {
  return !!email && ADMIN_EMAILS.includes(email.toLowerCase())
}
