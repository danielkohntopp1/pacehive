import { PUBLIC_PROFILE_COLUMNS } from '@/lib/supabase/columns'
import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import GuiaBookingContent from '@/components/bookings/GuiaBookingContent'
import { acceptBooking, refuseBooking } from '@/lib/bookings/transitions'
import type { Booking } from '@/types'

interface Props { params: Promise<{ id: string }>; searchParams: Promise<{ action?: string }> }

export default async function GuiaBookingPage({ params, searchParams }: Props) {
  const { id } = await params
  const { action } = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  const { data: booking } = await supabase
    .from('bookings')
    .select(`*, runner:profiles!runner_id(${PUBLIC_PROFILE_COLUMNS}), guide:guides(*, profile:profiles(${PUBLIC_PROFILE_COLUMNS}))`)
    .eq('id', id)
    .eq('guide_id', user!.id)
    .single()

  if (!booking) notFound()

  const b = booking as Booking

  // Links "aceitar"/"recusar" do e-mail do guia. Usa a mesma lógica da API
  // (antes chamava a API por fetch sem cookies → 401, e o corredor nunca era
  // avisado).
  if (action === 'accept' && b.status === 'pending') {
    await acceptBooking(supabase, user!.id, id)
    redirect(`/guia/pedidos/${id}`)
  }
  if (action === 'refuse' && b.status === 'pending') {
    await refuseBooking(supabase, user!.id, id)
    redirect(`/guia/pedidos/${id}`)
  }

  // email/telefone do corredor só pela RPC (pedido aceito/concluído)
  if (b.runner && (b.status === 'accepted' || b.status === 'completed')) {
    const { data: contacts } = await supabase
      .rpc('get_booking_contacts', { p_booking_id: id })
      .maybeSingle<{ runner_email: string | null; runner_phone: string | null }>()
    b.runner.email = contacts?.runner_email ?? ''
    b.runner.phone = contacts?.runner_phone ?? ''
  }

  const { data: existingReview } = await supabase
    .from('reviews')
    .select('id')
    .eq('booking_id', id)
    .eq('reviewer_id', user!.id)
    .single()

  return (
    <GuiaBookingContent
      booking={b}
      userId={user!.id}
      hasReview={!!existingReview}
    />
  )
}
