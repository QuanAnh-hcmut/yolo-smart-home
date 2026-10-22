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

alter publication supabase_realtime add table public.devices;
alter publication supabase_realtime add table public.activity_log;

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
