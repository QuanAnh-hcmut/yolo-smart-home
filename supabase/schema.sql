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
  ('lights', 'Đèn chính', '4 bóng đèn · 68%', 'bulb', 'bg-amber-100 text-amber-700', true, true, 68, null, null, 'Living room'),
  ('climate', 'Điều hòa', '22° · Sưởi ấm', 'thermometer', 'bg-rose-100 text-rose-600', true, true, null, 22, 'heat', 'Living room'),
  ('purifier', 'Máy lọc không khí', 'Chất lượng không khí · Tốt', 'air', 'bg-sky-100 text-sky-700', false, false, null, null, 'auto', 'Bedroom'),
  ('light-kitchen', 'Đèn bếp', '2 bóng đèn · 80%', 'bulb', 'bg-amber-100 text-amber-700', false, true, 80, null, null, 'Kitchen'),
  ('light-bedroom', 'Đèn phòng ngủ', '2 bóng đèn · 40%', 'bulb', 'bg-amber-100 text-amber-700', false, true, 40, null, null, 'Bedroom'),
  ('door', 'Cửa trước', 'Đã khóa · 2 phút trước', 'lock', 'bg-emerald-100 text-emerald-700', true, true, null, null, null, 'Living room')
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
update public.devices
set name = case when name in ('Main lights', 'LED Strip (V10/V11)', 'Đèn chính') then 'Dải đèn LED (V10/V11)' else name end,
    detail = case when detail = '4 bulbs · 68%' then '4 bóng đèn · 68%' else detail end,
    mqtt_topic_pub = 'V10,V11', room = 'Living room'
where id = 'lights';
update public.devices
set name = case when name in ('Air purifier', 'Fan (V12)') then 'Quạt (V12)' else name end,
    detail = case when detail = 'Air quality · Good' then 'Chất lượng không khí · Tốt' else detail end,
    icon = 'air', mqtt_topic_pub = 'V12', mode = 'auto', room = 'Living room'
where id = 'purifier';
update public.devices
set name = case when name in ('Front door', 'Front door (V14)') then 'Cửa trước (V14)' else name end,
    detail = case when detail = 'Locked · 2 min ago' then 'Đã khóa · 2 phút trước' else detail end,
    mqtt_topic_pub = 'V14'
where id = 'door';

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
create policy "members read" on public.members for select to authenticated
  using (
    public.is_admin()
    or lower(username) = lower((select p.username from public.profiles p where p.id = auth.uid()))
  );
create policy "devices update" on public.devices for update to authenticated
  using (
    public.is_admin()
    or exists (
      select 1
      from public.members m
      join public.profiles p on lower(p.username) = lower(m.username)
      where p.id = auth.uid() and public.devices.id = any(m.access)
    )
  )
  with check (
    public.is_admin()
    or exists (
      select 1
      from public.members m
      join public.profiles p on lower(p.username) = lower(m.username)
      where p.id = auth.uid() and public.devices.id = any(m.access)
    )
  );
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
  ('s1', 'lights', 'Đèn chính', 'off', '23:00', array['Mon','Tue','Wed','Thu','Fri','Sat','Sun'], true),
  ('s2', 'climate', 'Điều hòa', 'on', '06:30', array['Mon','Tue','Wed','Thu','Fri'], true)
on conflict (id) do nothing;

insert into public.scenes (id, name, description, icon, color, active) values
  ('easy-morning', 'Buổi sáng nhẹ nhàng', 'Đèn · Điều hòa · Rèm cửa', 'sun', 'bg-amber-500', false),
  ('movie-night', 'Xem phim', 'Giảm độ sáng · Bật máy lọc không khí', 'moon', 'bg-violet-600', false),
  ('sleep-mode', 'Chế độ ngủ', 'Tắt thiết bị · Điều hòa 20°C', 'spark', 'bg-indigo-600', false),
  ('away-mode', 'Rời khỏi nhà', 'Tắt thiết bị · Khóa cửa', 'shield', 'bg-slate-700', false)
on conflict (id) do nothing;

insert into public.automation_rules (id, condition, action, enabled) values
  ('r1', 'Nhiệt độ > 28°C', 'Bật điều hòa (chế độ làm mát)', true),
  ('r2', 'Ánh sáng < 50 lux', 'Bật đèn chính ở mức 60%', true),
  ('r3', 'Phát hiện chuyển động sau 22:00', 'Gửi cảnh báo + khóa cửa trước', false)
on conflict (id) do nothing;

insert into public.members (id, name, username, access) values
  ('m1', 'Mai Nguyen', 'mai', array['lights','climate']),
  ('m2', 'Minh Tran', 'minh', array['lights'])
on conflict (id) do nothing;

insert into public.alerts (id, level, title, detail, time, read) values
  ('a1', 'warning', 'Phát hiện chuyển động', 'Cảm biến hồng ngoại tại lối vào', '09:05', false),
  ('a2', 'critical', 'Máy lọc không khí ngoại tuyến', 'Mất kết nối từ 08:30', '08:30', false)
on conflict (id) do nothing;

##################################################################################################

##################################################################################################
-- Notifications for Yolo Home. Run once in Supabase Dashboard -> SQL Editor (safe to run again).
-- Run AFTER schema.sql (needs profiles, members, scenes and is_admin()).
--
--   * A new member registers  -> they appear in Settings (table `members`) and every admin gets a notification.
--   * An admin changes a member's device access (members.access) -> that member gets a notification.
--   * "Deleting" a notification in the app only sets dismissed_at; the row stays in the database.

-- 1. Notifications table
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('member_joined', 'access_changed')),
  message text not null,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  dismissed_at timestamptz
);
create index if not exists notifications_recipient_idx
  on public.notifications (recipient_id, created_at desc);

alter table public.notifications enable row level security;
drop policy if exists "notifications read own" on public.notifications;
create policy "notifications read own" on public.notifications for select to authenticated
  using (recipient_id = auth.uid());
drop policy if exists "notifications update own" on public.notifications;
create policy "notifications update own" on public.notifications for update to authenticated
  using (recipient_id = auth.uid()) with check (recipient_id = auth.uid());

-- The app may only change read_at / dismissed_at. Rows are created by the triggers below, never by the app.
revoke insert, update, delete on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;
grant update (read_at, dismissed_at) on public.notifications to authenticated;

-- 2. A new member registers -> add them to `members` (so the admin can grant devices) and notify every admin
create or replace function public.notify_admins_member_joined()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role = 'member' then
    insert into public.members (id, name, username, access)
    values (new.id::text, new.name, new.username, '{}')
    on conflict (username) do nothing;

    insert into public.notifications (recipient_id, kind, message, data)
    select p.id, 'member_joined',
      'Thành viên mới ' || new.name || ' đã được thêm vào Yolo Home. Xem và cấp quyền truy cập thiết bị.',
      jsonb_build_object('member_id', new.id, 'username', new.username)
    from public.profiles p
    where p.role = 'admin' and p.id <> new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists on_profile_created_notify on public.profiles;
create trigger on_profile_created_notify
  after insert on public.profiles
  for each row execute function public.notify_admins_member_joined();

-- Members who registered before this script ran: make sure they are listed in Settings
insert into public.members (id, name, username, access)
select p.id::text, p.name, p.username, '{}' from public.profiles p where p.role = 'member'
on conflict (username) do nothing;

-- 3. An admin changes a member's device access -> notify that member (matched by username).
--    Several quick changes within 10 minutes update one notification instead of stacking up.
create or replace function public.notify_member_access_changed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid;
begin
  select id into uid from public.profiles where username = new.username;
  if uid is null or uid = auth.uid() then return null; end if;

  update public.notifications
     set created_at = now(), read_at = null
   where recipient_id = uid
     and kind = 'access_changed'
     and dismissed_at is null
     and created_at > now() - interval '10 minutes';

  if not found then
    insert into public.notifications (recipient_id, kind, message)
    values (uid, 'access_changed', 'Quản trị viên đã thay đổi quyền truy cập thiết bị của bạn.');
  end if;
  return null;
end;
$$;

drop trigger if exists on_member_access_changed on public.members;
create trigger on_member_access_changed
  after update of access on public.members
  for each row
  when (old.access is distinct from new.access)
  execute function public.notify_member_access_changed();

-- If you ran an earlier draft of this file (it used a separate device_access table), remove its trigger.
do $$ begin
  if to_regclass('public.device_access') is not null then
    drop trigger if exists on_device_access_changed on public.device_access;
  end if;
end $$;

-- 4. Realtime
do $$ begin
  alter publication supabase_realtime add table public.notifications;
exception when duplicate_object then null; end $$;

-- 5. Contrast fix: white icon on amber-500 is only 2.2:1, amber-700 is 5.0:1
update public.scenes set color = 'bg-amber-700' where id = 'easy-morning' and color = 'bg-amber-500';