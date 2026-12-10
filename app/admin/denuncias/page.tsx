import { createAdminClient } from '@/lib/supabase/server'
import { REPORT_REASONS } from '@/lib/reports'
import { setReportStatus } from '../actions'

interface ReportRow {
  id: string
  reporter_id: string | null
  reported_id: string | null
  booking_id: string | null
  reason: string
  description: string | null
  status: string
  created_at: string
}

const statusLabels: Record<string, { label: string; cls: string }> = {
  pending: { label: 'Aguardando análise', cls: 'bg-amber-100 text-amber-700' },
  resolved: { label: 'Resolvida', cls: 'bg-green-100 text-green-700' },
  dismissed: { label: 'Descartada', cls: 'bg-[#F9F5EE] text-[#6B6B6B]' },
}

export default async function AdminDenunciasPage() {
  const supabase = await createAdminClient()
  const { data, error } = await supabase.from('reports').select('*').order('created_at', { ascending: false }).limit(200)
  const reports = (data ?? []) as ReportRow[]
  const pending = reports.filter((r) => r.status === 'pending')
  const list = [...pending, ...reports.filter((r) => r.status !== 'pending')]

  const ids = [...new Set(reports.flatMap((r) => [r.reporter_id, r.reported_id]).filter((id): id is string => !!id))]
  const { data: people } = ids.length
    ? await supabase.from('profiles').select('id, name, email, is_banned').in('id', ids)
    : { data: [] }
  const person = (id: string | null) => (people ?? []).find((p) => p.id === id)

  return (
    <div className="max-w-4xl">
      <div className="mb-6">
        <h1 className="text-2xl font-extrabold text-[#1A1A1A]">Denúncias</h1>
        <p className="text-[#6B6B6B] text-sm mt-1">{pending.length} aguardando análise. Para banir alguém, use a tela Corredores.</p>
      </div>

      {error && <p className="text-sm text-red-600 mb-4">Erro ao carregar denúncias: {error.message}</p>}

      <div className="space-y-4">
        {list.map((r) => {
          const status = statusLabels[r.status] ?? { label: r.status, cls: 'bg-[#F9F5EE] text-[#6B6B6B]' }
          const reporter = person(r.reporter_id)
          const reported = person(r.reported_id)
          const actions = r.status === 'pending'
            ? [{ status: 'resolved', label: 'Marcar como resolvida' }, { status: 'dismissed', label: 'Descartar' }]
            : [{ status: 'pending', label: 'Reabrir' }]
          return (
            <div key={r.id} className="bg-white rounded-2xl border border-[#E5E5E5] p-5">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <p className="font-bold text-[#1A1A1A]">{REPORT_REASONS[r.reason] ?? r.reason}</p>
                <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${status.cls}`}>{status.label}</span>
              </div>
              <p className="text-sm text-[#6B6B6B] mt-2">
                <strong className="text-[#1A1A1A]">{reporter?.name ?? 'Conta excluída'}</strong>
                {reporter && ` (${reporter.email})`} denunciou{' '}
                <strong className="text-[#1A1A1A]">{reported?.name ?? 'Conta excluída'}</strong>
                {reported && ` (${reported.email})`}
                {reported?.is_banned && ' · banido'}
              </p>
              {r.description && <p className="text-sm text-[#1A1A1A] mt-3 whitespace-pre-wrap break-words">{r.description}</p>}
              <p className="text-xs text-[#6B6B6B] mt-3">
                {new Date(r.created_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}
                {r.booking_id && ` · pedido ${r.booking_id.slice(0, 8)}`}
              </p>
              <div className="flex gap-2 mt-4">
                {actions.map((a) => (
                  <form key={a.status} action={setReportStatus}>
                    <input type="hidden" name="id" value={r.id} />
                    <input type="hidden" name="status" value={a.status} />
                    <button type="submit" className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#F9F5EE] text-[#1A1A1A] hover:bg-[#FEF3DC] transition-colors">
                      {a.label}
                    </button>
                  </form>
                ))}
              </div>
            </div>
          )
        })}
        {!error && list.length === 0 && (
          <p className="bg-white rounded-2xl border border-[#E5E5E5] px-5 py-12 text-center text-sm text-[#6B6B6B]">Nenhuma denúncia.</p>
        )}
      </div>
    </div>
  )
}
