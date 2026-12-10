-- Run once in Supabase SQL Editor. Admins control whether door unlocks require biometric verification.
create table if not exists public.door_security_settings (
  id text primary key check (id = 'main'),
  biometric_required boolean not null default true
);

insert into public.door_security_settings (id, biometric_required)
values ('main', true)
on conflict (id) do nothing;

alter table public.door_security_settings enable row level security;

drop policy if exists "door settings read" on public.door_security_settings;
create policy "door settings read" on public.door_security_settings
  for select to authenticated using (true);

drop policy if exists "door settings update admin" on public.door_security_settings;
create policy "door settings update admin" on public.door_security_settings
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

grant select, update on public.door_security_settings to authenticated;
