import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { getTranslations } from 'next-intl/server'
import { createAdminClient, createClient } from '@/lib/supabase/server'
import { sendNewBookingToGuide } from '@/lib/resend/emails'
import { notifyNewBooking } from '@/lib/supabase/notifications'
import { localeCookieName, defaultLocale, type Locale } from '@/i18n/config'
import { isValidISODate, todayISO } from '@/lib/dates'
import type { Profile } from '@/types'

export async function POST(req: Request) {
  const cookieStore = await cookies()
  const locale = (cookieStore.get(localeCookieName)?.value as Locale) || defaultLocale
  const t = await getTranslations({ locale, namespace: 'bookingsApi' })

  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: t('notAuthenticated') }, { status: 401 })

    const body = await req.json()
    const { guide_id, city, run_date, run_time, modality, distance_km, pace, language, notes } = body

    if (!guide_id || !city || !run_date || !run_time || !modality) {
      return NextResponse.json({ error: t('missingRequiredFields') }, { status: 400 })
    }
    if (!isValidISODate(run_date)) {
      return NextResponse.json({ error: t('invalidDate') }, { status: 400 })
    }
    if (run_date < todayISO()) {
      return NextResponse.json({ error: t('pastDate') }, { status: 400 })
    }
    if (guide_id === user.id) {
      return NextResponse.json({ error: t('cannotBookSelf') }, { status: 400 })
    }

    const { data: booking, error } = await supabase
      .from('bookings')
      .insert({
        runner_id: user.id,
        guide_id,
        city,
        run_date,
        run_time,
        modality,
        distance_km: distance_km ?? null,
        pace: pace ?? null,
        language: language ?? 'pt',
        notes: notes ?? null,
        status: 'pending',
      })
      .select()
      .single()

    if (error) {
      // erros levantados pelo trigger validate_booking
      if (error.message.includes('cannot_book_self')) return NextResponse.json({ error: t('cannotBookSelf') }, { status: 400 })
      if (error.message.includes('guide_unavailable')) return NextResponse.json({ error: t('guideUnavailable') }, { status: 400 })
      if (error.message.includes('past_date')) return NextResponse.json({ error: t('pastDate') }, { status: 400 })
      if (error.message.includes('account_banned')) return NextResponse.json({ error: t('accountBanned') }, { status: 403 })
      console.error('Booking insert failed:', error)
      return NextResponse.json({ error: t('internalError') }, { status: 500 })
    }

    // E-mail e notificação para o guia (falha não impede o pedido)
    try {
      const admin = await createAdminClient()
      const [runnerRes, guideRes] = await Promise.all([
        admin.from('profiles').select('*').eq('id', user.id).single(),
        admin.from('profiles').select('*').eq('id', guide_id).single(),
      ])
      if (runnerRes.data && guideRes.data) {
        await Promise.all([
          sendNewBookingToGuide(booking, runnerRes.data as Profile, guideRes.data as Profile),
          notifyNewBooking(booking.id, guide_id, runnerRes.data.name, booking.run_date),
        ])
      }
    } catch (emailError) {
      console.error('Email send failed:', emailError)
    }

    return NextResponse.json(booking, { status: 201 })
  } catch (err) {
    console.error('Booking creation failed:', err)
    return NextResponse.json({ error: t('internalError') }, { status: 500 })
  }
}
