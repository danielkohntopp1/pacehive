import { NextResponse } from 'next/server'
import { createAdminClient, createClient } from '@/lib/supabase/server'
import { sendWelcomeToGuide } from '@/lib/resend/emails'
import type { Profile } from '@/types'

// Só o e-mail de boas-vindas ao guia passa por aqui (os e-mails de pedido são
// enviados pelas rotas /api/bookings/*). Antes esta rota aceitava qualquer
// profile_id/booking_id e permitia disparar e-mails para terceiros.
const WELCOME_WINDOW_MS = 30 * 60 * 1000

export async function POST(req: Request) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

    const { type } = await req.json()
    if (type !== 'welcome') return NextResponse.json({ error: 'Tipo de email inválido' }, { status: 400 })

    const admin = await createAdminClient()
    const [{ data: guide }, { data: profile }] = await Promise.all([
      admin.from('guides').select('created_at').eq('id', user.id).maybeSingle(),
      admin.from('profiles').select('*').eq('id', user.id).maybeSingle(),
    ])
    if (!guide || !profile) return NextResponse.json({ error: 'Perfil de guia não encontrado' }, { status: 404 })

    // só logo após o cadastro, para não virar canal de spam
    if (Date.now() - new Date(guide.created_at).getTime() > WELCOME_WINDOW_MS) {
      return NextResponse.json({ success: true, skipped: true })
    }

    await sendWelcomeToGuide(profile as Profile)
    return NextResponse.json({ success: true })
  } catch (err) {
    console.error(err)
    return NextResponse.json({ error: 'Erro interno' }, { status: 500 })
  }
}
