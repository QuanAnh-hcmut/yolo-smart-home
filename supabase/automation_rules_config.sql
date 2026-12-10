-- Run once in Supabase SQL Editor (safe to run again).
-- Gives each automation rule a machine-readable `config`, so the app can evaluate rules against live MQTT readings.
-- Without this the app falls back to built-in defaults for r1 and r2 (same values as below).

alter table public.automation_rules add column if not exists config jsonb;

-- r1: temperature above 28°C -> fan at 50% (V12); back to off at 27°C or lower
update public.automation_rules set
  condition = 'Nhiệt độ > 28°C',
  action    = 'Bật quạt 50% (tắt khi ≤ 27°C)',
  config    = '{"field":"temperature","op":">","threshold":28,"clearThreshold":27,"action":{"kind":"fan","deviceId":"purifier","speed":50},"revert":true,"cooldownS":60}'::jsonb
where id = 'r1';

-- r2: light below 50% -> LED on (V10). Left on until a person turns it off (the LED lights its own sensor).
update public.automation_rules set
  condition = 'Ánh sáng < 50%',
  action    = 'Bật đèn chính',
  config    = '{"field":"lightLevel","op":"<","threshold":50,"clearThreshold":60,"action":{"kind":"light","deviceId":"lights","on":true},"revert":false,"cooldownS":60}'::jsonb
where id = 'r2';

-- Optional: remove the sample alerts that were seeded before alerts came from real readings
-- delete from public.alerts where title in ('Motion detected', 'Air purifier offline', 'Phát hiện chuyển động', 'Quạt mất kết nối');
