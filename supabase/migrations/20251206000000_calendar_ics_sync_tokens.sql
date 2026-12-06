-- Jetons secrets pour abonnement calendrier ICS (poll périodique Google/Apple)
create table if not exists public.calendar_sync_tokens (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,
  label text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  revoked_at timestamptz
);

create index if not exists idx_calendar_sync_tokens_token
  on public.calendar_sync_tokens (token)
  where revoked_at is null;

alter table public.calendar_sync_tokens enable row level security;

drop policy if exists "Allow authenticated select calendar_sync_tokens" on public.calendar_sync_tokens;
create policy "Allow authenticated select calendar_sync_tokens"
  on public.calendar_sync_tokens
  for select to authenticated
  using (true);

drop policy if exists "Allow authenticated update calendar_sync_tokens" on public.calendar_sync_tokens;
create policy "Allow authenticated update calendar_sync_tokens"
  on public.calendar_sync_tokens
  for update to authenticated
  using (true)
  with check (true);

-- Génère un token aléatoire de 48 caractères hex (24 octets)
create or replace function public.create_calendar_token(p_label text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token text;
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentification requise';
  end if;

  v_token := encode(gen_random_bytes(24), 'hex');

  insert into public.calendar_sync_tokens (token, label, created_by)
  values (v_token, nullif(trim(p_label), ''), auth.uid())
  returning id into v_id;

  return jsonb_build_object(
    'id', v_id,
    'token', v_token,
    'path', '/functions/v1/calendar-ics?token=' || v_token
  );
end;
$$;

revoke all on function public.create_calendar_token(text) from public;
grant execute on function public.create_calendar_token(text) to authenticated;

create or replace function public.revoke_calendar_token(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentification requise';
  end if;

  update public.calendar_sync_tokens
  set revoked_at = now()
  where id = p_id and revoked_at is null;

  return found;
end;
$$;

revoke all on function public.revoke_calendar_token(uuid) from public;
grant execute on function public.revoke_calendar_token(uuid) to authenticated;
