-- ============================================================================
-- Operação diária (2026-12-10): lembretes, expiração de pedidos, denúncias,
-- registro de falhas de e-mail e bloqueio de pedido com data passada.
-- Aditiva e idempotente: pode ser rodada mais de uma vez.
-- ============================================================================
begin;

-- Controle do que a rotina diária (/api/cron/daily) já enviou
alter table public.bookings
  add column if not exists pending_reminded_at    timestamptz,
  add column if not exists run_reminded_at        timestamptz,
  add column if not exists completion_reminded_at timestamptz;

-- Novos tipos de notificação e status de denúncia (remove CHECKs antigos, se houver)
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.reports drop constraint if exists reports_status_check;

-- E-mails que o Resend não aceitou. Só a service role lê e escreve.
create table if not exists public.email_failures (
  id          uuid primary key default gen_random_uuid(),
  recipient   text,
  subject     text,
  error       text not null,
  resolved_at timestamptz,
  created_at  timestamptz not null default now()
);
alter table public.email_failures enable row level security;
revoke all on public.email_failures from public, anon, authenticated;
grant select, insert, update, delete on public.email_failures to service_role;

-- Pedido não pode ser criado para uma data que já passou (horário de Brasília)
create or replace function public.reject_past_booking()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if public.is_privileged() then
    return new;
  end if;
  if new.run_date < (now() at time zone 'America/Sao_Paulo')::date then
    raise exception 'past_date' using errcode = '23514';
  end if;
  new.pending_reminded_at := null;
  new.run_reminded_at := null;
  new.completion_reminded_at := null;
  return new;
end;
$$;

drop trigger if exists reject_past_booking on public.bookings;
create trigger reject_past_booking
  before insert on public.bookings
  for each row execute function public.reject_past_booking();

commit;
notify pgrst, 'reload schema';
