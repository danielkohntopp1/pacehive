import { randomUUID } from 'node:crypto'
import { Resend } from 'resend'
import { createAdminClient } from '@/lib/supabase/server'

const FROM = process.env.RESEND_FROM_EMAIL || 'noreply@pacehive.com'
const MAX_ATTEMPTS = 3

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// O SDK do Resend NÃO lança exceção quando o envio é recusado: devolve
// { error }. Todo e-mail deve sair por aqui para a falha ser repetida e, se
// persistir, registrada em email_failures (visível em /admin/emails).
// Nunca lança; devolve se o e-mail foi aceito.
export async function sendEmail(msg: { to: string | null | undefined; subject: string; html: string }): Promise<boolean> {
  let lastError = 'destinatário sem e-mail'

  if (msg.to) {
    const idempotencyKey = randomUUID() // evita duplicar quando a 1ª tentativa chegou, mas a resposta não
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      let retryable = true
      try {
        const resend = new Resend(process.env.RESEND_API_KEY ?? 'placeholder')
        const { error } = await resend.emails.send(
          { from: FROM, to: msg.to, subject: msg.subject, html: msg.html },
          { idempotencyKey },
        )
        if (!error) return true
        lastError = `${error.name}: ${error.message}`
        const status = error.statusCode
        retryable = status == null || status >= 500 || error.name === 'rate_limit_exceeded'
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e)
      }
      if (!retryable || attempt === MAX_ATTEMPTS) break
      await new Promise((r) => setTimeout(r, attempt * 1000))
    }
  }

  console.error(`[email] falha ao enviar "${msg.subject}": ${lastError}`)
  try {
    const admin = await createAdminClient()
    const { error } = await admin
      .from('email_failures')
      .insert({ recipient: msg.to ?? null, subject: msg.subject, error: lastError.slice(0, 1000) })
    if (error) console.error('[email] não foi possível registrar a falha:', error.message)
  } catch (e) {
    console.error('[email] não foi possível registrar a falha:', e)
  }
  return false
}
