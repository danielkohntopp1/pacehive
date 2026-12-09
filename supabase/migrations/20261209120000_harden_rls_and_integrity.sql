-- ============================================================================
-- Endurecimento de segurança e integridade (2026-12-09) — PARTE A (aditiva)
-- Compatível com o código antigo: pode ser aplicada antes do deploy.
--
-- * profiles: usuário não altera is_banned/email nem promove o próprio role
-- * guides: rating_avg / rating_count / total_runs só mudam pelo banco
-- * bookings: transições de status validadas; sem pedido para si mesmo;
--   só guias ativos recebem pedidos; demais colunas imutáveis pelo usuário
-- * reviews: só quem participou de uma corrida concluída avalia a outra parte
-- * nota média e total_runs calculados por trigger
-- * usuários banidos não criam pedidos, mensagens, avaliações nem grupos
-- * RPCs get_my_profile e get_booking_contacts (usadas quando email/phone
--   forem fechados na parte B)
-- ============================================================================

-- Quem está chamando é "privilegiado" (service role, SQL editor, ou uma
-- função interna nossa que ligou a flag pacehive.internal)?
create or replace function public.is_privileged()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(auth.role(), 'service_role') not in ('anon', 'authenticated')
      or coalesce(current_setting('pacehive.internal', true), '') = '1'
$$;

create or replace function public.is_banned_user(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select p.is_banned from public.profiles p where p.id = uid), false)
$$;

-- ── profiles ────────────────────────────────────────────────────────────────
create or replace function public.protect_profile_columns()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.is_privileged() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.is_banned := false;
    new.email := coalesce((select u.email from auth.users u where u.id = new.id), new.email);
    if new.role is null or new.role not in ('runner', 'both') then
      new.role := 'runner';
    end if;
  else
    new.id := old.id;
    new.is_banned := old.is_banned;
    new.email := old.email;
    -- único upgrade permitido ao próprio usuário: virar guia (runner/guide -> both)
    if new.role is distinct from old.role
       and not (old.role in ('runner', 'guide') and new.role = 'both') then
      new.role := old.role;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists protect_profile_columns on public.profiles;
create trigger protect_profile_columns
  before insert or update on public.profiles
  for each row execute function public.protect_profile_columns();

-- ── guides ──────────────────────────────────────────────────────────────────
create or replace function public.protect_guide_stats()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if public.is_privileged() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.rating_avg := 0;
    new.rating_count := 0;
    new.total_runs := 0;
  else
    new.id := old.id;
    new.rating_avg := old.rating_avg;
    new.rating_count := old.rating_count;
    new.total_runs := old.total_runs;
  end if;
  return new;
end;
$$;

drop trigger if exists protect_guide_stats on public.guides;
create trigger protect_guide_stats
  before insert or update on public.guides
  for each row execute function public.protect_guide_stats();

-- ── bookings ────────────────────────────────────────────────────────────────
create or replace function public.validate_booking()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  new_status text;
  new_updated timestamptz;
  is_runner boolean;
  is_guide boolean;
begin
  if public.is_privileged() then
    return new;
  end if;

  if public.is_banned_user(uid) then
    raise exception 'account_banned' using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    if new.guide_id is null or new.guide_id = new.runner_id then
      raise exception 'cannot_book_self' using errcode = '23514';
    end if;
    if not exists (select 1 from public.guides g where g.id = new.guide_id and g.is_active) then
      raise exception 'guide_unavailable' using errcode = '23514';
    end if;
    new.status := 'pending';
    new.reminder_sent := false;
    return new;
  end if;

  -- UPDATE: só status/updated_at podem mudar
  new_status := new.status;
  new_updated := new.updated_at;
  new := old;
  new.status := new_status;
  new.updated_at := coalesce(new_updated, now());

  if new_status is distinct from old.status then
    is_runner := old.runner_id = uid;
    is_guide := old.guide_id = uid;
    if not (
         (old.status = 'pending'  and new_status in ('accepted', 'refused') and is_guide)
      or (old.status = 'pending'  and new_status = 'cancelled' and is_runner)
      or (old.status = 'accepted' and new_status in ('cancelled', 'completed') and (is_runner or is_guide))
    ) then
      raise exception 'invalid_status_transition' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists validate_booking on public.bookings;
create trigger validate_booking
  before insert or update on public.bookings
  for each row execute function public.validate_booking();

-- total_runs do guia = corridas concluídas
create or replace function public.count_completed_run()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'completed' and old.status is distinct from 'completed' and new.guide_id is not null then
    perform set_config('pacehive.internal', '1', true);
    update public.guides set total_runs = total_runs + 1 where id = new.guide_id;
    perform set_config('pacehive.internal', '', true);
  end if;
  return null;
end;
$$;

drop trigger if exists count_completed_run on public.bookings;
create trigger count_completed_run
  after update on public.bookings
  for each row execute function public.count_completed_run();

-- ── reviews ─────────────────────────────────────────────────────────────────
drop policy if exists "Usuário cria review" on public.reviews;
drop policy if exists reviews_insert on public.reviews;
create policy reviews_insert on public.reviews
  for insert to authenticated
  with check (
    (select auth.uid()) = reviewer_id
    and not public.is_banned_user((select auth.uid()))
    and exists (
      select 1 from public.bookings b
      where b.id = booking_id
        and b.status = 'completed'
        and (
             (b.runner_id = (select auth.uid()) and b.guide_id = reviewed_id)
          or (b.guide_id = (select auth.uid()) and b.runner_id = reviewed_id)
        )
    )
  );

-- Nota do guia = média das avaliações recebidas COMO GUIA (feitas pelo
-- corredor do pedido). Avaliações que o guia recebe como corredor não contam.
create or replace function public.refresh_guide_rating(gid uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if gid is null then return; end if;
  perform set_config('pacehive.internal', '1', true);
  update public.guides g
     set rating_avg = coalesce(s.avg, 0),
         rating_count = coalesce(s.cnt, 0)
    from (
      select round(avg(r.rating)::numeric, 2) as avg, count(*)::int as cnt
        from public.reviews r
        join public.bookings b on b.id = r.booking_id
       where r.reviewed_id = gid and b.guide_id = gid and r.reviewer_id = b.runner_id
    ) s
   where g.id = gid;
  perform set_config('pacehive.internal', '', true);
end;
$$;

create or replace function public.on_review_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op in ('INSERT', 'UPDATE') then
    perform public.refresh_guide_rating(new.reviewed_id);
  end if;
  if tg_op in ('DELETE', 'UPDATE') then
    perform public.refresh_guide_rating(old.reviewed_id);
  end if;
  return null;
end;
$$;

drop trigger if exists on_review_change on public.reviews;
create trigger on_review_change
  after insert or update or delete on public.reviews
  for each row execute function public.on_review_change();

revoke execute on function public.refresh_guide_rating(uuid) from public, anon, authenticated;

-- ── banidos não escrevem mensagens nem grupos ───────────────────────────────
create or replace function public.block_banned_writes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_privileged() and public.is_banned_user(auth.uid()) then
    raise exception 'account_banned' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists block_banned_writes on public.messages;
create trigger block_banned_writes
  before insert on public.messages
  for each row execute function public.block_banned_writes();

drop trigger if exists block_banned_writes on public.groups;
create trigger block_banned_writes
  before insert or update on public.groups
  for each row execute function public.block_banned_writes();

-- ── RPCs para dados privados ────────────────────────────────────────────────
create or replace function public.get_my_profile()
returns setof public.profiles
language sql
stable
security definer
set search_path = ''
as $$
  select * from public.profiles where id = auth.uid()
$$;

create or replace function public.get_booking_contacts(p_booking_id uuid)
returns table (runner_email text, runner_phone text, guide_email text, guide_phone text)
language sql
stable
security definer
set search_path = ''
as $$
  select r.email, r.phone, g.email, g.phone
    from public.bookings b
    left join public.profiles r on r.id = b.runner_id
    left join public.profiles g on g.id = b.guide_id
   where b.id = p_booking_id
     and b.status in ('accepted', 'completed')
     and auth.uid() in (b.runner_id, b.guide_id)
$$;

revoke execute on function public.get_my_profile() from public, anon;
revoke execute on function public.get_booking_contacts(uuid) from public, anon;
grant execute on function public.get_my_profile() to authenticated;
grant execute on function public.get_booking_contacts(uuid) to authenticated;

-- ── backfill ────────────────────────────────────────────────────────────────
select set_config('pacehive.internal', '1', true);
update public.guides g
   set total_runs = (select count(*) from public.bookings b where b.guide_id = g.id and b.status = 'completed');
select public.refresh_guide_rating(id) from public.guides;
