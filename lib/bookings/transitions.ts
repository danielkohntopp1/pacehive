import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/server'
import {
  sendBookingAcceptedToRunner,
  sendBookingAcceptedToGuide,
  sendBookingRefusedToRunner,
  sendBookingCancelledToGuide,
  sendBookingCancelledToRunner,
  sendReviewRequestToBoth,
} from '@/lib/resend/emails'
import {
  notifyBookingAccepted,
  notifyBookingRefused,
  notifyBookingCancelled,
  notifyBookingCompleted,
} from '@/lib/supabase/notifications'
import type { Booking, Profile } from '@/types'

// Mudanças de status de um pedido. A troca de status roda com o cliente do
// usuário (RLS + trigger validate_booking garantem quem pode fazer o quê);
// e-mails e notificações usam a service role, porque precisam do e-mail da
// outra parte, que não é legível pelo usuário.

export type TransitionResult =
  | { ok: true; booking: Booking }
  | { ok: false; status: 400 | 403 | 404; error: string }

async function loadParties(booking: Booking) {
  const admin = await createAdminClient()
  const [runnerRes, guideRes] = await Promise.all([
    booking.runner_id
      ? admin.from('profiles').select('*').eq('id', booking.runner_id).maybeSingle()
      : Promise.resolve({ data: null }),
    booking.guide_id
      ? admin.from('profiles').select('*, guides(instagram_url)').eq('id', booking.guide_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ])
  const runner = runnerRes.data as Profile | null
  const guideRow = guideRes.data as (Profile & { guides?: { instagram_url?: string | null } | null }) | null
  const guide = guideRow
    ? ({ ...guideRow, instagram_url: guideRow.guides?.instagram_url ?? undefined } as Profile & { instagram_url?: string })
    : null
  return { runner, guide }
}

async function sideEffects(label: string, fn: () => Promise<unknown>) {
  try {
    await fn()
  } catch (e) {
    console.error(`[booking ${label}] e-mail/notificação falhou:`, e)
  }
}

async function updateStatus(
  supabase: SupabaseClient,
  id: string,
  from: Booking['status'][],
  to: Booking['status'],
  only?: { guideId?: string; participantId?: string },
) {
  let query = supabase
    .from('bookings')
    .update({ status: to, updated_at: new Date().toISOString() })
    .eq('id', id)
    .in('status', from)
  if (only?.guideId) query = query.eq('guide_id', only.guideId)
  if (only?.participantId) query = query.or(`runner_id.eq.${only.participantId},guide_id.eq.${only.participantId}`)
  const { data } = await query.select().maybeSingle()
  return { booking: data as Booking | null }
}

export async function acceptBooking(supabase: SupabaseClient, userId: string, id: string): Promise<TransitionResult> {
  const { booking } = await updateStatus(supabase, id, ['pending'], 'accepted', { guideId: userId })
  if (!booking) return { ok: false, status: 404, error: 'Pedido não encontrado ou já respondido' }

  await sideEffects('accept', async () => {
    const { runner, guide } = await loadParties(booking)
    if (!runner || !guide) return
    await Promise.all([
      sendBookingAcceptedToRunner(booking, runner, guide),
      sendBookingAcceptedToGuide(booking, runner, guide),
      notifyBookingAccepted(booking.id, runner.id, guide.name, booking.run_date),
    ])
  })
  return { ok: true, booking }
}

export async function refuseBooking(supabase: SupabaseClient, userId: string, id: string): Promise<TransitionResult> {
  const { booking } = await updateStatus(supabase, id, ['pending'], 'refused', { guideId: userId })
  if (!booking) return { ok: false, status: 404, error: 'Pedido não encontrado ou já respondido' }

  await sideEffects('refuse', async () => {
    const { runner, guide } = await loadParties(booking)
    if (!runner || !guide) return
    await Promise.all([
      sendBookingRefusedToRunner(booking, runner, guide),
      notifyBookingRefused(booking.id, runner.id, guide.name, booking.run_date),
    ])
  })
  return { ok: true, booking }
}

export async function completeBooking(supabase: SupabaseClient, userId: string, id: string): Promise<TransitionResult> {
  const { booking } = await updateStatus(supabase, id, ['accepted'], 'completed', { participantId: userId })
  if (!booking) return { ok: false, status: 404, error: 'Pedido não encontrado' }

  await sideEffects('complete', async () => {
    const { runner, guide } = await loadParties(booking)
    if (!runner || !guide) return
    await Promise.all([
      sendReviewRequestToBoth(booking, runner, guide),
      notifyBookingCompleted(booking.id, runner.id, guide.id, runner.name, guide.name),
    ])
  })
  return { ok: true, booking }
}

export async function cancelBooking(supabase: SupabaseClient, userId: string, id: string): Promise<TransitionResult> {
  const { data: current } = await supabase.from('bookings').select('*').eq('id', id).maybeSingle()
  if (!current) return { ok: false, status: 404, error: 'Pedido não encontrado' }

  const isRunner = current.runner_id === userId
  const isGuide = current.guide_id === userId
  if (!isRunner && !isGuide) return { ok: false, status: 403, error: 'Sem permissão' }

  // Corredor cancela pendente ou aceito; guia só cancela aceito (pendente ele recusa)
  const allowed: Booking['status'][] = isRunner ? ['pending', 'accepted'] : ['accepted']
  if (!allowed.includes(current.status)) {
    return { ok: false, status: 400, error: 'Não é possível cancelar neste estado' }
  }

  const { booking } = await updateStatus(supabase, id, allowed, 'cancelled')
  if (!booking) return { ok: false, status: 400, error: 'Não é possível cancelar neste estado' }

  await sideEffects('cancel', async () => {
    const { runner, guide } = await loadParties(booking)
    if (!runner || !guide) return
    if (isRunner) {
      await Promise.all([
        sendBookingCancelledToGuide(booking, runner, guide),
        notifyBookingCancelled(booking.id, guide.id, runner.name, booking.run_date),
      ])
    } else {
      await Promise.all([
        sendBookingCancelledToRunner(booking, runner, guide),
        notifyBookingCancelled(booking.id, runner.id, guide.name, booking.run_date),
      ])
    }
  })
  return { ok: true, booking }
}
