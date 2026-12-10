import { createAdminClient } from '@/lib/supabase/server'
import { resolveEmailFailure } from '../actions'

interface Failure {
  id: string
  recipient: string | null
  subject: string | null
  error: string
  created_at: string
}

export default async function AdminEmailsPage() {
  const supabase = await createAdminClient()
  const { data, error } = await supabase
    .from('email_failures')
    .select('*')
    .is('resolved_at', null)
    .order('created_at', { ascending: false })
    .limit(200)
  const list = (data ?? []) as Failure[]

  return (
    <div className="max-w-4xl">
      <div className="mb-6">
        <h1 className="text-2xl font-extrabold text-[#1A1A1A]">E-mails com falha</h1>
        <p className="text-[#6B6B6B] text-sm mt-1">Envios que o Resend não aceitou.</p>
      </div>

      {error && <p className="text-sm text-red-600 mb-4">Erro ao carregar: {error.message}</p>}

      <div className="space-y-3">
        {list.map((f) => (
          <div key={f.id} className="bg-white rounded-2xl border border-[#E5E5E5] p-5 flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="font-bold text-[#1A1A1A]">{f.subject}</p>
              <p className="text-sm text-[#6B6B6B] mt-0.5 break-words">
                {f.recipient ?? 'sem destinatário'} · {new Date(f.created_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}
              </p>
              <p className="text-sm text-red-600 mt-2 break-words">{f.error}</p>
            </div>
            <form action={resolveEmailFailure}>
              <input type="hidden" name="id" value={f.id} />
              <button type="submit" className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#F9F5EE] text-[#1A1A1A] hover:bg-[#FEF3DC] transition-colors whitespace-nowrap">
                Arquivar
              </button>
            </form>
          </div>
        ))}
        {!error && list.length === 0 && (
          <p className="bg-white rounded-2xl border border-[#E5E5E5] px-5 py-12 text-center text-sm text-[#6B6B6B]">Nenhuma falha registrada.</p>
        )}
      </div>
    </div>
  )
}
