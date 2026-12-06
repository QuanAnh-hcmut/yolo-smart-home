-- Run this once in Supabase Dashboard -> SQL Editor.

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique,
  name text not null,
  role text not null default 'member' check (role in ('admin', 'member')),
  created_at timestamptz not null default now()
);

create table if not exists public.devices (
  id text primary key,
  name text not null,
  detail text not null default '',
  icon text not null,
  color text not null,
  active boolean not null default false,
  online boolean not null default true,
  brightness int,
  temperature int,
  mode text,
  room text not null,
  type text,
  sensor_temperature numeric,
  light_level numeric,
  serial text unique,
  created_at timestamptz not null default now()
);

create table if not exists public.activity_log (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  device text not null,
  action text not null,
  user_name text not null
);

create or replace function public.is_admin()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

-- The first account to register becomes admin, everyone after is a member.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, username, name, role)
  values (
    new.id,
    new.raw_user_meta_data->>'username',
    coalesce(new.raw_user_meta_data->>'name', new.raw_user_meta_data->>'username'),
    case when exists (select 1 from public.profiles) then 'member' else 'admin' end
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

alter table public.profiles enable row level security;
alter table public.devices enable row level security;
alter table public.activity_log enable row level security;

drop policy if exists "profiles read" on public.profiles;
create policy "profiles read" on public.profiles for select to authenticated using (true);

drop policy if exists "devices read" on public.devices;
create policy "devices read" on public.devices for select to authenticated using (true);
drop policy if exists "devices update" on public.devices;
create policy "devices update" on public.devices for update to authenticated using (true) with check (true);
drop policy if exists "devices insert admin" on public.devices;
create policy "devices insert admin" on public.devices for insert to authenticated with check (public.is_admin());
drop policy if exists "devices delete admin" on public.devices;
create policy "devices delete admin" on public.devices for delete to authenticated using (public.is_admin());

drop policy if exists "log read" on public.activity_log;
create policy "log read" on public.activity_log for select to authenticated using (true);
drop policy if exists "log insert" on public.activity_log;
create policy "log insert" on public.activity_log for insert to authenticated with check (true);

do $$ begin
  alter publication supabase_realtime add table public.devices;
exception when duplicate_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.activity_log;
exception when duplicate_object then null;
end $$;

insert into public.devices (id, name, detail, icon, color, active, online, brightness, temperature, mode, room) values
  ('lights', 'Main lights', '4 bulbs · 68%', 'bulb', 'bg-amber-100 text-amber-700', true, true, 68, null, null, 'Living room'),
  ('climate', 'Climate', '22° · Heating', 'thermometer', 'bg-rose-100 text-rose-600', true, true, null, 22, 'heat', 'Living room'),
  ('purifier', 'Air purifier', 'Air quality · Good', 'air', 'bg-sky-100 text-sky-700', false, false, null, null, 'auto', 'Bedroom'),
  ('light-kitchen', 'Kitchen light', '2 bulbs · 80%', 'bulb', 'bg-amber-100 text-amber-700', false, true, 80, null, null, 'Kitchen'),
  ('light-bedroom', 'Bedroom light', '2 bulbs · 40%', 'bulb', 'bg-amber-100 text-amber-700', false, true, 40, null, null, 'Bedroom'),
  ('door', 'Front door', 'Locked · 2 min ago', 'lock', 'bg-emerald-100 text-emerald-700', true, true, null, null, null, 'Living room')
on conflict (id) do nothing;


-- ════════════════════════════════════════════════════════════════════════════
-- YoloHome2 MQTT integration (safe to run again)
-- ════════════════════════════════════════════════════════════════════════════

-- 1. MQTT topics per device.
--    mqtt_topic_pub = topic the app PUBLISHES control commands to (V10/V12/V14...)
--    mqtt_topic_sub = topic(s) the app SUBSCRIBES to for state/sensor data (V1,V2,V3)
alter table public.devices add column if not exists mqtt_topic_pub text;
alter table public.devices add column if not exists mqtt_topic_sub text;

-- 2. Broker config (single row). No password here: every signed-in user can read this table.
create table if not exists public.mqtt_config (
  id int primary key default 1 check (id = 1),
  broker_url text not null default 'wss://mqtt.ohstem.vn:8084/mqtt',
  username text not null default 'YOLO_HOME_2',
  topic_prefix text not null default 'YOLO_HOME_2/feeds/',
  updated_at timestamptz not null default now()
);
insert into public.mqtt_config (id) values (1) on conflict (id) do nothing;

alter table public.mqtt_config enable row level security;
drop policy if exists "mqtt_config read" on public.mqtt_config;
create policy "mqtt_config read" on public.mqtt_config for select to authenticated using (true);
drop policy if exists "mqtt_config update admin" on public.mqtt_config;
create policy "mqtt_config update admin" on public.mqtt_config for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- 3. Sensor history (written by the app about once a minute)
create table if not exists public.sensor_readings (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  temperature numeric,
  humidity numeric,
  light_level numeric
);
create index if not exists sensor_readings_created_at_idx on public.sensor_readings (created_at desc);

alter table public.sensor_readings enable row level security;
drop policy if exists "sensor_readings read" on public.sensor_readings;
create policy "sensor_readings read" on public.sensor_readings for select to authenticated using (true);
drop policy if exists "sensor_readings insert" on public.sensor_readings;
create policy "sensor_readings insert" on public.sensor_readings for insert to authenticated with check (true);

-- 4. Align the seeded devices with App.tsx and add the sensor device.
--    (App.tsx loads devices from this table, so names/rows here are what the UI shows.)
update public.devices set name = 'LED Strip (V10/V11)', mqtt_topic_pub = 'V10,V11', room = 'Living room' where id = 'lights';
update public.devices set name = 'Fan (V12)', icon = 'air', mqtt_topic_pub = 'V12', mode = 'auto', room = 'Living room' where id = 'purifier';
update public.devices set name = 'Front door (V14)', mqtt_topic_pub = 'V14' where id = 'door';

insert into public.devices (id, name, detail, icon, color, active, online, type, room, mqtt_topic_sub) values
  ('yolo-sensor', 'YoloHome Sensor', 'Chờ kết nối MQTT…', 'wifi', 'bg-violet-100 text-violet-700', false, false, 'Sensor', 'Living room', 'V1,V2,V3')
on conflict (id) do update set mqtt_topic_sub = excluded.mqtt_topic_sub;


-- ════════════════════════════════════════════════════════════════════════════
-- Persistent app data (safe to run again)
-- ════════════════════════════════════════════════════════════════════════════

create table if not exists public.schedules (
  id text primary key,
  device_id text not null,
  device_name text not null,
  action text not null check (action in ('on', 'off')),
  time text not null,
  days text[] not null default '{}',
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.scenes (
  id text primary key,
  name text not null,
  description text not null,
  icon text not null,
  color text not null,
  active boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.automation_rules (
  id text primary key,
  condition text not null,
  action text not null,
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.members (
  id text primary key,
  name text not null,
  username text not null unique,
  access text[] not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists public.alerts (
  id text primary key,
  level text not null check (level in ('warning', 'critical')),
  title text not null,
  detail text not null,
  time text not null,
  read boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.schedules enable row level security;
alter table public.scenes enable row level security;
alter table public.automation_rules enable row level security;
alter table public.members enable row level security;
alter table public.alerts enable row level security;

drop policy if exists "schedules read" on public.schedules;
create policy "schedules read" on public.schedules for select to authenticated using (true);
drop policy if exists "schedules write" on public.schedules;
create policy "schedules write" on public.schedules for all to authenticated
  using (true) with check (true);

drop policy if exists "scenes read" on public.scenes;
create policy "scenes read" on public.scenes for select to authenticated using (true);
drop policy if exists "scenes write" on public.scenes;
create policy "scenes write" on public.scenes for all to authenticated
  using (true) with check (true);

drop policy if exists "rules read" on public.automation_rules;
create policy "rules read" on public.automation_rules for select to authenticated using (true);
drop policy if exists "rules write" on public.automation_rules;
create policy "rules write" on public.automation_rules for all to authenticated
  using (true) with check (true);

drop policy if exists "members read" on public.members;
create policy "members read" on public.members for select to authenticated using (public.is_admin());
drop policy if exists "members write" on public.members;
create policy "members write" on public.members for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "alerts read" on public.alerts;
create policy "alerts read" on public.alerts for select to authenticated using (true);
drop policy if exists "alerts write" on public.alerts;
create policy "alerts write" on public.alerts for all to authenticated
  using (true) with check (true);

do $$ begin
  alter publication supabase_realtime add table public.schedules;
exception when duplicate_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.scenes;
exception when duplicate_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.automation_rules;
exception when duplicate_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.members;
exception when duplicate_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.alerts;
exception when duplicate_object then null;
end $$;

insert into public.schedules (id, device_id, device_name, action, time, days, enabled) values
  ('s1', 'lights', 'Main lights', 'off', '23:00', array['Mon','Tue','Wed','Thu','Fri','Sat','Sun'], true),
  ('s2', 'climate', 'Climate', 'on', '06:30', array['Mon','Tue','Wed','Thu','Fri'], true)
on conflict (id) do nothing;

insert into public.scenes (id, name, description, icon, color, active) values
  ('easy-morning', 'Easy morning', 'Lights · Climate · Blinds', 'sun', 'bg-amber-500', false),
  ('movie-night', 'Movie night', 'Dim lights · Purifier on', 'moon', 'bg-violet-600', false),
  ('sleep-mode', 'Sleep mode', 'All off · Climate 20°C', 'spark', 'bg-indigo-600', false),
  ('away-mode', 'Away mode', 'All off · Lock door', 'shield', 'bg-slate-700', false)
on conflict (id) do nothing;

insert into public.automation_rules (id, condition, action, enabled) values
  ('r1', 'Temperature > 28°C', 'Turn on Climate (cool mode)', true),
  ('r2', 'Light level < 50 lux', 'Turn on Main lights at 60%', true),
  ('r3', 'Motion detected after 22:00', 'Alert + Lock front door', false)
on conflict (id) do nothing;

insert into public.members (id, name, username, access) values
  ('m1', 'Mai Nguyen', 'mai', array['lights','climate']),
  ('m2', 'Minh Tran', 'minh', array['lights'])
on conflict (id) do nothing;

insert into public.alerts (id, level, title, detail, time, read) values
  ('a1', 'warning', 'Motion detected', 'PIR sensor at front entrance', '09:05', false),
  ('a2', 'critical', 'Air purifier offline', 'Lost connection since 08:30', '08:30', false)
on conflict (id) do nothing;
