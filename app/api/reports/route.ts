import { NextResponse } from 'next/server'
import { createAdminClient, createClient } from '@/lib/supabase/server'
import { sendReportToAdmins } from '@/lib/resend/emails'
import { REPORT_REASONS } from '@/lib/reports'

export async function POST(req: Request) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

    const { booking_id, reported_id, reason, description } = await req.json()
    if (!booking_id || !reported_id || !(Object.keys(REPORT_REASONS).includes(reason))) {
      return NextResponse.json({ error: 'Dados inválidos' }, { status: 400 })
    }
    const text = typeof description === 'string' ? description.trim().slice(0, 2000) || null : null

    const admin = await createAdminClient()

    // Só dá para denunciar a outra parte de um pedido do qual se participa
    const { data: booking } = await admin.from('bookings').select('runner_id, guide_id').eq('id', booking_id).maybeSingle()
    const otherParty =
      booking?.runner_id === user.id ? booking?.guide_id : booking?.guide_id === user.id ? booking?.runner_id : null
    if (!otherParty || otherParty !== reported_id) {
      return NextResponse.json({ error: 'Sem permissão' }, { status: 403 })
    }

    const { error } = await admin.from('reports').insert({
      reporter_id: user.id,
      reported_id,
      booking_id,
      reason,
      description: text,
    })
    if (error) {
      console.error('Report insert failed:', error)
      return NextResponse.json({ error: 'Erro ao salvar denúncia' }, { status: 500 })
    }

    // O aviso por e-mail não pode fazer a denúncia falhar
    try {
      const { data: people } = await admin.from('profiles').select('id, name').in('id', [user.id, reported_id])
      const nameOf = (id: string) => people?.find((p) => p.id === id)?.name ?? 'Usuário'
      await sendReportToAdmins({
        reporter: nameOf(user.id),
        reported: nameOf(reported_id),
        reason: REPORT_REASONS[reason],
        description: text,
      })
    } catch (e) {
      console.error('Report email failed:', e)
    }

    return NextResponse.json({ success: true })
  } catch {
    return NextResponse.json({ error: 'Erro interno' }, { status: 500 })
  }
}
