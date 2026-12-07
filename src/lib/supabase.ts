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
  return error ? "Incorrect username or password." : null;
}

export async function signUp(name: string, username: string, password: string): Promise<string | null> {
  const { data, error } = await supabase.auth.signUp({
    email: usernameToEmail(username),
    password: pinToPassword(password),
    options: { data: { name, username: username.trim().toLowerCase() } },
  });
  if (error) return error.message;
  if (!data.session) return "Email confirmation is enabled in Supabase. Turn it off in Authentication → Providers → Email.";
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
  const hm = d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return hm;
  const yesterday = new Date(today.getTime() - 86400000);
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday ${hm}`;
  return `${d.getDate()}/${d.getMonth() + 1} ${hm}`;
}

export const rowToLog = (r: LogRow) => ({
  id: r.id, time: formatLogTime(r.created_at), device: r.device, action: r.action, user: r.user_name,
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