import { createClient } from "@supabase/supabase-js";
import { projectId, publicAnonKey } from "../../utils/supabase/info";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || `https://${projectId}.supabase.co`;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || publicAnonKey;

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

// Supabase requires an email and a 6+ character password; the app uses usernames and 4-digit PINs.
export const usernameToEmail = (username: string) => `${username.trim().toLowerCase()}@smarthome.app`;
export const pinToPassword = (password: string) => `${password}#sh`;

export type Profile = { username: string; name: string; role: "admin" | "member" };

export async function signIn(username: string, password: string): Promise<string | null> {
  const { error } = await supabase.auth.signInWithPassword({
    email: usernameToEmail(username),
    password: pinToPassword(password),
  });
  return error ? "Tên đăng nhập hoặc mật khẩu không chính xác." : null;
}

export async function signUp(name: string, username: string, password: string): Promise<string | null> {
  const { data, error } = await supabase.auth.signUp({
    email: usernameToEmail(username),
    password: pinToPassword(password),
    options: { data: { name, username: username.trim().toLowerCase() } },
  });
  if (error) return error.message;
  if (!data.session) return "Supabase đang bật xác nhận email. Hãy tắt tùy chọn này tại Authentication → Providers → Email.";
  return null;
}

export async function fetchProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase.from("profiles").select("username, name, role").eq("id", userId).maybeSingle();
  if (error || !data) return null;
  return data as Profile;
}

export type DeviceRow = {
  id: string; name: string; detail: string; icon: string; color: string;
  active: boolean; online: boolean; brightness: number | null; temperature: number | null;
  mode: string | null; room: string; type: string | null;
  sensor_temperature: number | null; light_level: number | null; serial: string | null;
};

export type LogRow = { id: string; created_at: string; device: string; action: string; user_name: string };

const orUndef = <T,>(v: T | null) => (v === null ? undefined : v);

export function rowToDevice(r: DeviceRow) {
  return {
    id: r.id, name: r.name, detail: r.detail, icon: r.icon, color: r.color,
    active: r.active, online: r.online, room: r.room,
    brightness: orUndef(r.brightness), temperature: orUndef(r.temperature), mode: orUndef(r.mode),
    type: orUndef(r.type), sensorTemperature: orUndef(r.sensor_temperature),
    lightLevel: orUndef(r.light_level), serial: orUndef(r.serial),
  };
}

const COLUMN_BY_FIELD: Record<string, string> = {
  sensorTemperature: "sensor_temperature",
  lightLevel: "light_level",
};

export function deviceToRow(d: Record<string, unknown>) {
  const row: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d)) {
    if (v === undefined) continue;
    row[COLUMN_BY_FIELD[k] ?? k] = v;
  }
  return row;
}

export function formatLogTime(iso: string) {
  const d = new Date(iso);
  const hm = d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", hour12: false });
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return hm;
  const yesterday = new Date(today.getTime() - 86400000);
  if (d.toDateString() === yesterday.toDateString()) return `Hôm qua ${hm}`;
  return `${d.toLocaleDateString("vi-VN")} ${hm}`;
}

const LEGACY_LOG_ACTIONS: Record<string, string> = {
  "Turned on": "Đã bật",
  "Turned off": "Đã tắt",
  "Turned on (schedule)": "Đã bật (theo lịch)",
  "Turned off (schedule)": "Đã tắt (theo lịch)",
  Locked: "Đã khóa",
  "Unlocked (biometric)": "Đã mở khóa (sinh trắc học)",
  "Motion detected (simulated)": "Phát hiện chuyển động (mô phỏng)",
  "Device added": "Đã thêm thiết bị",
  "Device removed": "Đã xóa thiết bị",
};

const LEGACY_LOG_DEVICES: Record<string, string> = {
  "Main lights": "Đèn chính",
  Climate: "Điều hòa",
  "Front door": "Cửa trước",
  "Kitchen light": "Đèn bếp",
  "Bedroom light": "Đèn phòng ngủ",
  Automation: "Tự động hóa",
  Sensor: "Cảm biến",
};

function localizeLogAction(action: string) {
  if (LEGACY_LOG_ACTIONS[action]) return LEGACY_LOG_ACTIONS[action];
  const setTemperature = action.match(/^Set to (\d+)°C · (.+)$/);
  if (setTemperature) {
    const mode: Record<string, string> = { heat: "Sưởi ấm", Heating: "Sưởi ấm", cool: "Làm mát", Cooling: "Làm mát", fan: "Quạt", auto: "Tự động" };
    return `Đặt ${setTemperature[1]}°C · ${mode[setTemperature[2]] ?? setTemperature[2]}`;
  }
  const brightness = action.match(/^Brightness → (.+)$/);
  if (brightness) return `Độ sáng → ${brightness[1]}`;
  const fan = action.match(/^Fan (OFF|\d+%) \| (MQTT .+)$/);
  if (fan) return `Quạt ${fan[1] === "OFF" ? "TẮT" : fan[1]} | ${fan[2]}`;
  const led = action.match(/^LED color → (.+)$/);
  if (led) return `Màu đèn LED → ${led[1]}`;
  const reading = action.match(/^Reading: (.+)$/);
  if (reading) return `Số đo: ${reading[1]}`;
  return action;
}

export const rowToLog = (r: LogRow) => ({
  id: r.id,
  time: formatLogTime(r.created_at),
  device: LEGACY_LOG_DEVICES[r.device] ?? r.device,
  action: localizeLogAction(r.action),
  user: LEGACY_LOG_DEVICES[r.user_name] ?? r.user_name,
});

// ─── Notifications ────────────────────────────────────────────────────────────

export type NotificationKind = "member_joined" | "access_changed";

export type NotificationRow = {
  id: string; recipient_id: string; kind: NotificationKind; message: string;
  created_at: string; read_at: string | null; dismissed_at: string | null;
};

export type AppNotification = { id: string; kind: NotificationKind; message: string; createdAt: string; read: boolean };

export const rowToNotification = (r: NotificationRow): AppNotification => ({
  id: r.id, kind: r.kind, message: r.message, createdAt: r.created_at, read: r.read_at !== null,
});

export type MemberProfileRow = { id: string; username: string; name: string };
export type DeviceAccessRow = { user_id: string; device_id: string };