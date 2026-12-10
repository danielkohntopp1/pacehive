import { createAdminClient } from '@/lib/supabase/server'
import { addDays, nowTime, todayISO } from '@/lib/dates'
import {
  sendBookingExpiredToRunner,
  sendCompletionReminder,
  sendReminderToGuide,
  sendRunReminder,
} from '@/lib/resend/emails'
import type { Booking, Profile } from '@/types'

// Rotina diária. Cada passo primeiro "reserva" o pedido com um update
// condicional (só um processo consegue) e depois envia: rodar duas vezes no
// mesmo dia não duplica mensagens.

const HOUR = 3600_000
const BATCH = 50
// Folga de 1h: a Vercel não garante o minuto exato da execução.
const REMIND_AFTER = 23 * HOUR
const EXPIRE_AFTER_REMINDER = 47 * HOUR
// Pedidos mais antigos que isso são encerrados em silêncio.
const MAX_AGE_DAYS = 14

type Admin = Awaited<ReturnType<typeof createAdminClient>>
type QueryResult = PromiseLike<{ data: unknown; error: { message: string } | null }>

async function loadParties(admin: Admin, b: Booking) {
  const { data, error } = await admin.from('profiles').select('*').in('id', [b.runner_id, b.guide_id].filter(Boolean))
  if (error) throw new Error(error.message)
  const people = (data ?? []) as Profile[]
  return {
    runner: people.find((p) => p.id === b.runner_id) ?? null,
    guide: people.find((p) => p.id === b.guide_id) ?? null,
  }
}

async function notify(admin: Admin, b: Booking, userId: string, otherName: string, type: string, title: string) {
  const { error } = await admin.from('notifications').insert({
    user_id: userId,
    type,
    title,
    body: otherName,
    data: { name: otherName, date: b.run_date },
    booking_id: b.id,
  })
  if (error) throw new Error(`notificação: ${error.message}`)
}

export async function runDailyJobs(now: Date = new Date()) {
  const admin = await createAdminClient()
  const today = todayISO(now)
  const tomorrow = addDays(today, 1)
  const oldest = addDays(today, -MAX_AGE_DAYS)
  const stamp = now.toISOString()
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString()
  const result = { expired: 0, pendingReminders: 0, runReminders: 0, completionReminders: 0, errors: [] as string[] }

  async function step(
    counter: 'expired' | 'pendingReminders' | 'runReminders' | 'completionReminders',
    candidates: QueryResult,
    claim: (b: Booking) => QueryResult,
    act: (b: Booking, runner: Profile, guide: Profile) => Promise<unknown>,
  ) {
    const { data, error } = await candidates
    if (error) {
      result.errors.push(`${counter}: ${error.message}`)
      return
    }
    for (const b of (data ?? []) as Booking[]) {
      try {
        const claimed = await claim(b)
        if (claimed.error) throw new Error(claimed.error.message)
        if (!claimed.data) continue // mudou de status ou já foi processado
        result[counter]++
        const { runner, guide } = await loadParties(admin, b)
        if (runner && guide) await act(b, runner, guide)
      } catch (e) {
        result.errors.push(`${counter} ${b.id}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
  }

  const bookings = () => admin.from('bookings')

  // 1. Pedido pendente: data passou, ou 48h depois do lembrete → cancela
  await step(
    'expired',
    bookings().select('*').eq('status', 'pending')
      .or(`run_date.lt.${today},pending_reminded_at.lte.${ago(EXPIRE_AFTER_REMINDER)}`)
      .order('created_at').limit(BATCH),
    (b) => bookings().update({ status: 'cancelled', updated_at: stamp })
      .eq('id', b.id).eq('status', 'pending').select('id').maybeSingle(),
    async (b, runner, guide) => {
      if (b.run_date < oldest) return
      await sendBookingExpiredToRunner(b, runner, guide)
      await notify(admin, b, runner.id, guide.name, 'booking_expired', 'Pedido expirado')
      await notify(admin, b, guide.id, runner.name, 'booking_expired', 'Pedido expirado')
    },
  )

  // 2. Pedido pendente há 24h (ou com corrida até amanhã) → lembra o guia
  await step(
    'pendingReminders',
    bookings().select('*').eq('status', 'pending').is('pending_reminded_at', null)
      .gte('run_date', today)
      .or(`created_at.lte.${ago(REMIND_AFTER)},run_date.lte.${tomorrow}`)
      .order('created_at').limit(BATCH),
    (b) => bookings().update({ pending_reminded_at: stamp, reminder_sent: true })
      .eq('id', b.id).eq('status', 'pending').is('pending_reminded_at', null).select('id').maybeSingle(),
    async (b, runner, guide) => {
      await sendReminderToGuide(b, runner, guide)
      await notify(admin, b, guide.id, runner.name, 'booking_reminder', 'Pedido aguardando sua resposta')
    },
  )

  // 3. Corrida confirmada para amanhã (ou ainda hoje) → lembra os dois
  await step(
    'runReminders',
    bookings().select('*').eq('status', 'accepted').is('run_reminded_at', null)
      .or(`run_date.eq.${tomorrow},and(run_date.eq.${today},run_time.gt.${nowTime(now)})`)
      .order('run_date').limit(BATCH),
    (b) => bookings().update({ run_reminded_at: stamp })
      .eq('id', b.id).eq('status', 'accepted').is('run_reminded_at', null).select('id').maybeSingle(),
    async (b, runner, guide) => {
      await sendRunReminder(b, runner, guide, 'runner')
      await sendRunReminder(b, guide, runner, 'guide')
      await notify(admin, b, runner.id, guide.name, 'run_reminder', 'Sua corrida está chegando')
      await notify(admin, b, guide.id, runner.name, 'run_reminder', 'Sua corrida está chegando')
    },
  )

  // 4. Corrida confirmada cuja data passou → pede para concluir ou cancelar
  await step(
    'completionReminders',
    bookings().select('*').eq('status', 'accepted').is('completion_reminded_at', null)
      .lt('run_date', today).gte('run_date', oldest)
      .order('run_date').limit(BATCH),
    (b) => bookings().update({ completion_reminded_at: stamp })
      .eq('id', b.id).eq('status', 'accepted').is('completion_reminded_at', null).select('id').maybeSingle(),
    async (b, runner, guide) => {
      await sendCompletionReminder(b, runner, guide, 'runner')
      await sendCompletionReminder(b, guide, runner, 'guide')
      await notify(admin, b, runner.id, guide.name, 'completion_reminder', 'Sua corrida aconteceu?')
      await notify(admin, b, guide.id, runner.name, 'completion_reminder', 'Sua corrida aconteceu?')
    },
  )

  return result
}
