import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { completeBooking } from '@/lib/bookings/transitions'

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

    const result = await completeBooking(supabase, user.id, id)
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('[booking complete]', err)
    return NextResponse.json({ error: 'Erro interno' }, { status: 500 })
  }
}
