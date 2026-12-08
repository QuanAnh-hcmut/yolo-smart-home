import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { User } from "@supabase/supabase-js";
import {
  supabase, signIn, signUp, fetchProfile, rowToDevice, deviceToRow, rowToLog,
  type DeviceRow, type LogRow,
} from "./lib/supabase";
import { useMqtt, type SensorData, type MqttStatus } from "./hooks/useMqtt";
import { useSensorData } from "./hooks/useSensorData";

// ─── Types ────────────────────────────────────────────────────────────────────

type NotificationRow = {
  id: string; recipient_id: string; kind: "member_joined" | "access_changed"; message: string;
  created_at: string; read_at: string | null; dismissed_at: string | null;
};
type AppNotification = { id: string; kind: NotificationRow["kind"]; message: string; createdAt: string; read: boolean };
const rowToNotification = (r: NotificationRow): AppNotification => ({
  id: r.id, kind: r.kind, message: r.message, createdAt: r.created_at, read: r.read_at !== null,
});

type IconName =
  | "air" | "arrow" | "bell" | "bulb" | "calendar" | "camera" | "check" | "chevron"
  | "clock" | "close" | "eye" | "eyeOff" | "fingerprint" | "home" | "leaf"
  | "lock" | "minus" | "qr" | "moon" | "plus" | "profile" | "settings" | "shield"
  | "sliders" | "spark" | "sun" | "thermometer" | "trash" | "userPlus"
  | "users" | "warning" | "wifi";

type AppView = "login" | "register" | "main";

type Account = { username: string; name: string; role: "admin" | "member" };

type Device = {
  id: string; name: string; detail: string; icon: IconName; color: string;
  active: boolean; online: boolean; brightness?: number; temperature?: number;
  mode?: string; room: string; type?: string; sensorTemperature?: number;
  lightLevel?: number; serial?: string;
};

type Schedule = {
  id: string; deviceId: string; deviceName: string; action: "on" | "off";
  time: string; days: string[]; enabled: boolean;
};

type LogEntry = { id: string; time: string; device: string; action: string; user: string };

type Alert = { id: string; level: "warning" | "critical"; title: string; detail: string; time: string; read: boolean };

type AutoRule = { id: string; condition: string; action: string; enabled: boolean };

type Member = { id: string; name: string; username: string; access: string[] };

type Scene = { id: string; name: string; desc: string; icon: IconName; color: string; active: boolean };

// ─── Initial data ─────────────────────────────────────────────────────────────

const INIT_DEVICES: Device[] = [
  { id: "lights", name: "LED Strip (V10/V11)", detail: "YoloHome · Offline", icon: "bulb", color: "bg-amber-100 text-amber-700", active: false, online: false, brightness: 68, room: "Living room" },
  { id: "climate", name: "Climate", detail: "22° · Heating", icon: "thermometer", color: "bg-rose-100 text-rose-600", active: true, online: true, temperature: 22, mode: "heat", room: "Living room" },
  { id: "purifier", name: "Fan (V12)", detail: "YoloHome · Offline", icon: "air", color: "bg-sky-100 text-sky-700", active: false, online: false, mode: "auto", room: "Living room" },
  { id: "light-kitchen", name: "Kitchen light", detail: "2 bulbs · 80%", icon: "bulb", color: "bg-amber-100 text-amber-700", active: false, online: true, brightness: 80, room: "Kitchen" },
  { id: "light-bedroom", name: "Bedroom light", detail: "2 bulbs · 40%", icon: "bulb", color: "bg-amber-100 text-amber-700", active: false, online: true, brightness: 40, room: "Bedroom" },
  { id: "door", name: "Front door (V14)", detail: "Locked · Servo", icon: "lock", color: "bg-emerald-100 text-emerald-700", active: true, online: false, room: "Living room" },
  { id: "yolo-sensor", name: "YoloHome Sensor", detail: "Chờ kết nối MQTT…", icon: "wifi", color: "bg-violet-100 text-violet-700", active: false, online: false, type: "Sensor", sensorTemperature: undefined, lightLevel: undefined, room: "Living room" },
];


const INIT_SCHEDULES: Schedule[] = [
  { id: "s1", deviceId: "lights", deviceName: "Main lights", action: "off", time: "23:00", days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], enabled: true },
  { id: "s2", deviceId: "climate", deviceName: "Climate", action: "on", time: "06:30", days: ["Mon", "Tue", "Wed", "Thu", "Fri"], enabled: true },
];

const INIT_LOG: LogEntry[] = [
  { id: "l1", time: "09:12", device: "Main lights", action: "Turned on", user: "Alex" },
  { id: "l2", time: "09:10", device: "Climate", action: "Set to 22°C · Heating", user: "Alex" },
  { id: "l3", time: "08:55", device: "Front door", action: "Unlocked (biometric)", user: "Alex" },
  { id: "l4", time: "08:45", device: "Front door", action: "Locked", user: "System" },
  { id: "l5", time: "07:30", device: "Main lights", action: "Brightness → 68%", user: "Alex" },
  { id: "l6", time: "07:00", device: "Climate", action: "Turned on", user: "System" },
  { id: "l7", time: "06:30", device: "Kitchen light", action: "Turned off", user: "Mai Nguyen" },
  { id: "l8", time: "Yesterday 23:00", device: "Main lights", action: "Turned off (schedule)", user: "System" },
  { id: "l9", time: "Yesterday 22:40", device: "Front door", action: "Locked", user: "Alex" },
];

const INIT_ALERTS: Alert[] = [
  { id: "a1", level: "warning", title: "Motion detected", detail: "PIR sensor at front entrance", time: "09:05", read: false },
  { id: "a2", level: "critical", title: "Air purifier offline", detail: "Lost connection since 08:30", time: "08:30", read: false },
];

const INIT_RULES: AutoRule[] = [
  { id: "r1", condition: "Temperature > 28°C", action: "Turn on Climate (cool mode)", enabled: true },
  { id: "r2", condition: "Light level < 50 lux", action: "Turn on Main lights at 60%", enabled: true },
  { id: "r3", condition: "Motion detected after 22:00", action: "Alert + Lock front door", enabled: false },
];

const INIT_MEMBERS: Member[] = [
  { id: "m1", name: "Mai Nguyen", username: "mai", access: ["lights", "climate"] },
  { id: "m2", name: "Minh Tran", username: "minh", access: ["lights"] },
];

type FingerprintTestSample = { id: string; label: string; account: Account | null };

const DEMO_FINGERPRINTS: FingerprintTestSample[] = [
  { id: "mock-fp-alex", label: "Alex · Admin", account: { username: "alex", name: "Alex", role: "admin" } },
  { id: "mock-fp-minh", label: "Minh · Member", account: { username: "minh", name: "Minh Tran", role: "member" } },
  { id: "mock-fp-mai", label: "Mai · Member", account: { username: "mai", name: "Mai Nguyen", role: "member" } },
  { id: "mock-fp-unknown-1", label: "Unknown fingerprint 1", account: null },
  { id: "mock-fp-unknown-2", label: "Unknown fingerprint 2", account: null },
];

const INIT_SCENES: Scene[] = [
  { id: "easy-morning", name: "Easy morning", desc: "Lights · Climate · Blinds", icon: "sun", color: "bg-amber-700", active: false },
  { id: "movie-night", name: "Movie night", desc: "Dim lights · Purifier on", icon: "moon", color: "bg-violet-600", active: false },
  { id: "sleep-mode", name: "Sleep mode", desc: "All off · Climate 20°C", icon: "spark", color: "bg-indigo-600", active: false },
  { id: "away-mode", name: "Away mode", desc: "All off · Lock door", icon: "shield", color: "bg-slate-700", active: false },
];

const ROOMS = ["Living room", "Kitchen", "Bedroom"];
const DAYS_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DEVICE_TYPES = ["Light", "Climate", "Air purifier", "Lock", "Sensor"];
const CLIMATE_MODES = ["heat", "cool", "fan", "auto"];
const PURIFIER_MODES = ["auto", "low", "medium", "high"];
// Fan mode → V12 speed (0-100)
const FAN_SPEED_BY_MODE: Record<string, number> = { auto: 50, low: 25, medium: 60, high: 100 };
// Devices driven by the YoloHome2 board over MQTT
const MQTT_DEVICE_IDS = ["lights", "purifier", "door", "yolo-sensor"];

// ─── Icon ─────────────────────────────────────────────────────────────────────

function Icon({ name, className = "size-5" }: { name: IconName; className?: string }) {
  const paths: Record<IconName, ReactNode> = {
    air: (<><path d="M4 9h9.5a2.5 2.5 0 1 0-2.35-3.35" /><path d="M4 14h13.5a2.5 2.5 0 1 1-2.35 3.35" /></>),
    arrow: <path d="m8 5 7 7-7 7" />,
    bell: (<><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></>),
    bulb: (<><path d="M9 18h6" /><path d="M10 22h4" /><path d="M8.2 14.4A6 6 0 1 1 15.8 14.4C14.7 15.2 14 16 14 18h-4c0-2-.7-2.8-1.8-3.6Z" /></>),
    calendar: (<><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></>),
    camera: (<><path d="M3 8a2 2 0 0 1 2-2h2l1.5-2h7L17 6h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" /><circle cx="12" cy="13" r="3.5" /></>),
    check: <path d="M20 6 9 17l-5-5" />,
    chevron: <path d="m8 10 4 4 4-4" />,
    clock: (<><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></>),
    close: <path d="M18 6 6 18M6 6l12 12" />,
    eye: (<><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" /><circle cx="12" cy="12" r="3" /></>),
    eyeOff: (<><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" /><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" /><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" /><path d="M2 2l20 20" /></>),
    fingerprint: (<><path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4" /><path d="M14 13.12c0 2.38 0 6.38-1 8.88" /><path d="M17.29 21.02c.12-.6.43-2.3.5-3.02" /><path d="M2 12a10 10 0 0 1 18-6" /><path d="M2 17.5c0 0 .66 2.5 2.5 2.5" /><path d="M5 19.5C5.19 20.1 6 22 8 22" /><path d="M22 12c0 .34-.01 1.47-.15 2.5" /><path d="M5 14.5C5 15 5 16 4 17" /><path d="M20.44 9.43a7.93 7.93 0 0 1 .56 3.07" /><path d="M8 12.5c0 2.5 0 5-.5 7.5" /></>),
    home: (<><path d="m3 11 9-7 9 7" /><path d="M5 10v10h14V10M9 20v-6h6v6" /></>),
    leaf: (<><path d="M4 20c6-1 11-6 15-15" /><path d="M5 16C2 9 7 4 20 4c0 11-6 16-15 12Z" /></>),
    lock: (<><rect x="5" y="10" width="14" height="11" rx="3" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></>),
    minus: <path d="M5 12h14" />,
    moon: <path d="M20 15.5A8.5 8.5 0 0 1 8.5 4 8.5 8.5 0 1 0 20 15.5Z" />,
    plus: (<><path d="M12 5v14" /><path d="M5 12h14" /></>),
    profile: (<><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>),
    settings: (<><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.8 1.8 0 0 0 .36 2l.06.06-2.12 2.12-.06-.06a1.8 1.8 0 0 0-2-.36 1.8 1.8 0 0 0-1.08 1.65V20.5h-3v-.09a1.8 1.8 0 0 0-1.08-1.65 1.8 1.8 0 0 0-2 .36l-.06.06-2.12-2.12.06-.06a1.8 1.8 0 0 0 .36-2 1.8 1.8 0 0 0-1.65-1.08H5v-3h.09a1.8 1.8 0 0 0 1.65-1.08 1.8 1.8 0 0 0-.36-2l-.06-.06 2.12-2.12.06.06a1.8 1.8 0 0 0 2 .36 1.8 1.8 0 0 0 1.08-1.65V4.5h3v.09a1.8 1.8 0 0 0 1.08 1.65 1.8 1.8 0 0 0 2-.36l.06-.06 2.12 2.12-.06.06a1.8 1.8 0 0 0-.36 2 1.8 1.8 0 0 0 1.65 1.08H21v3h-.09A1.8 1.8 0 0 0 19.4 15Z" /></>),
    qr: (<><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><path d="M14 14h3v3M21 14v.01M14 21h3M21 17v4" /></>),
    shield: <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />,
    sliders: (<><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3" /><path d="M1 14h6M9 8h6M17 16h6" /></>),
    spark: (<><path d="m12 3 1.4 4.6L18 9l-4.6 1.4L12 15l-1.4-4.6L6 9l4.6-1.4L12 3Z" /><path d="m18.5 15 .7 2.3 2.3.7-2.3.7-.7 2.3-.7-2.3-2.3-.7 2.3-.7.7-2.3Z" /></>),
    sun: (<><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" /></>),
    thermometer: (<><path d="M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0Z" /><path d="M12 9v8" /></>),
    trash: <path d="M3 6h18M19 6l-1 14H6L5 6M10 11v6M14 11v6M9 6V4h6v2" />,
    userPlus: (<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M19 8v6M22 11h-6" /></>),
    users: (<><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></>),
    warning: (<><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><path d="M12 9v4M12 17h.01" /></>),
    wifi: (<><path d="M5 12.5a10 10 0 0 1 14 0" /><path d="M8.5 16a5 5 0 0 1 7 0" /><path d="M12 20h.01" /></>),
  };
  return (
    <svg aria-hidden="true" className={className} fill="none" viewBox="0 0 24 24"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}

// ─── Switch ───────────────────────────────────────────────────────────────────

function Switch({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  // 51 x 32 pt visual track inside a 44 pt tall hit region; state shown by knob position, not color alone.
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label}
      onClick={(e) => { e.stopPropagation(); onChange(); }}
      className={`relative hit-44 h-8 w-[3.2rem] shrink-0 rounded-full transition-colors ${checked ? "bg-indigo-600" : "bg-track"}`}>
      <span aria-hidden="true"
        className={`absolute top-0.5 size-7 rounded-full bg-[#ffffff] shadow transition-all ${checked ? "left-[calc(100%-1.875rem)]" : "left-0.5"}`} />
    </button>
  );
}

// ─── Biometric modal ──────────────────────────────────────────────────────────

function BiometricModal({ label, onSuccess, onClose }: { label: string; onSuccess: () => void; onClose: () => void }) {
  const [phase, setPhase] = useState<"idle" | "scanning" | "done">("idle");

  const startScan = () => {
    setPhase("scanning");
    setTimeout(() => {
      setPhase("done");
      setTimeout(onSuccess, 700);
    }, 1800);
  };

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 px-6">
      <div className="w-full max-w-xs rounded-3xl bg-card p-7 text-center">
        <div className={`mx-auto mb-5 grid size-20 place-items-center rounded-full transition-colors
          ${phase === "done" ? "bg-emerald-100" : phase === "scanning" ? "bg-indigo-100 animate-pulse" : "bg-fill"}`}>
          <Icon name={phase === "done" ? "check" : "fingerprint"}
            className={`size-10 ${phase === "done" ? "text-emerald-600" : phase === "scanning" ? "text-accent" : "text-label-2"}`} />
        </div>
        <p className="text-lg font-bold">
          {phase === "done" ? "Verified!" : "Biometric auth"}
        </p>
        <p className="mt-1 text-sm text-label-2">{label}</p>
        {phase === "idle" && (
          <>
            <button onClick={startScan}
              className="mt-5 w-full rounded-2xl bg-indigo-600 py-3 text-sm font-semibold text-white transition active:scale-95">
              Scan fingerprint
            </button>
            <button onClick={onClose} className="mt-3 w-full rounded-2xl py-2 text-sm font-semibold text-label-2">
              Cancel
            </button>
          </>
        )}
        {phase === "scanning" && (
          <p className="mt-5 text-sm font-medium text-accent animate-pulse">Scanning...</p>
        )}
      </div>
    </div>
  );
}

function FingerprintLoginModal({
  onMatch, onClose,
}: {
  onMatch: (account: Account) => void;
  onClose: () => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [phase, setPhase] = useState<"idle" | "scanning" | "matched" | "rejected">("idle");
  const timerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);

  const scan = () => {
    if (!selectedId || phase === "scanning") return;
    setPhase("scanning");
    timerRef.current = window.setTimeout(() => {
      const sample = DEMO_FINGERPRINTS.find((item) => item.id === selectedId);
      const account = sample?.account;
      if (!account) {
        setPhase("rejected");
        return;
      }
      setPhase("matched");
      timerRef.current = window.setTimeout(() => onMatch(account), 500);
    }, 900);
  };

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 px-5">
      <div role="dialog" aria-modal="true" aria-labelledby="fingerprint-login-title"
        className="max-h-[90%] w-full max-w-sm overflow-y-auto rounded-3xl bg-card p-6 shadow-2xl">
        <div className="mb-4 text-center">
          <div className="mx-auto mb-3 grid size-14 place-items-center rounded-2xl bg-indigo-50 text-accent">
            <Icon name="fingerprint" className="size-8" />
          </div>
          <h2 id="fingerprint-login-title" className="text-lg font-bold">Fingerprint demo</h2>
          <p className="mt-1 text-xs leading-relaxed text-label-2">
            Chọn một mẫu để mô phỏng. Dữ liệu này không phải vân tay thật và không đăng nhập Supabase.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {DEMO_FINGERPRINTS.map((sample) => (
            <button key={sample.id} type="button" aria-pressed={selectedId === sample.id}
              onClick={() => { setSelectedId(sample.id); setPhase("idle"); }}
              className={`min-h-16 rounded-2xl p-3 text-left ring-1 transition ${
                selectedId === sample.id ? "bg-indigo-50 text-accent ring-indigo-300" : "bg-card text-label ring-line"
              }`}>
              <span className="block text-xs font-bold">{sample.label}</span>
              <span className="mt-1 block text-[11px] text-label-2">
                {sample.account ? "Đã đăng ký" : "Không được phép"}
              </span>
            </button>
          ))}
        </div>

        <p aria-live="polite" className={`mt-4 min-h-5 text-center text-sm font-semibold ${
          phase === "rejected" ? "text-red-600" : phase === "matched" ? "text-emerald-600" : "text-label-2"
        }`}>
          {phase === "scanning" ? "Đang mô phỏng nhận diện…" :
            phase === "matched" ? "Nhận diện thành công" :
              phase === "rejected" ? "Vân tay không hợp lệ. Đã từ chối đăng nhập." : " "}
        </p>

        <button type="button" onClick={scan} disabled={!selectedId || phase === "scanning"}
          className="mt-3 w-full rounded-2xl bg-indigo-600 py-3 text-sm font-semibold text-white disabled:opacity-50">
          {phase === "scanning" ? "Đang quét…" : "Mô phỏng quét vân tay"}
        </button>
        <button type="button" onClick={onClose}
          className="mt-2 w-full rounded-2xl py-3 text-sm font-semibold text-label-2">
          Hủy
        </button>
      </div>
    </div>
  );
}

// ─── Device detail modal ──────────────────────────────────────────────────────

function DeviceDetailModal({
  device, onClose, onUpdate, onBiometric, onSensorMotion, onSensorReadings,
  addLog, userName,
  onMqttLed, onMqttLedColor, onMqttFanSpeed, onMqttDoorOpen, mqttConnected,
}: {
  device: Device;
  onClose: () => void;
  onUpdate: (id: string, patch: Partial<Device>) => void;
  onBiometric: (label: string, cb: () => void) => void;
  onSensorMotion: (device: Device) => void;
  onSensorReadings: (device: Device, temperature: number, lightLevel: number) => void;
  addLog: (device: string, action: string, user: string) => void;
  userName: string;
  onMqttLed: (on: boolean) => void;
  onMqttLedColor: (hex: string) => void;
  onMqttFanSpeed: (pct: number) => void;
  onMqttDoorOpen: () => void;
  mqttConnected: boolean;
}) {
  const [local, setLocal] = useState(device);
  const [motionSimulated, setMotionSimulated] = useState(false);
  const isSensor = device.type === "Sensor";

  const [ledColor, setLedColor] = useState("#ff6600");

  const save = () => {
    onUpdate(device.id, local);
    // ── MQTT control commands ──────────────────────────────────────────
    if (device.id === "lights") {
      // V10: LED on/off based on brightness slider
      onMqttLed(local.active);
      if (local.brightness !== undefined) {
        addLog(device.name, `Brightness → ${local.brightness}% | MQTT V10`, userName);
      }
    }
    if (device.id === "purifier") {
      // V12: Fan speed (0-100)
      const speed = FAN_SPEED_BY_MODE[local.mode ?? "auto"] ?? 50;
      onMqttFanSpeed(local.active ? speed : 0);
      addLog(device.name, `Fan ${local.active ? speed + "%" : "OFF"} | MQTT V12`, userName);
    }
    if (device.id === "climate" && local.temperature !== undefined) {
      addLog(device.name, `Set to ${local.temperature}°C · ${local.mode}`, userName);
    }
    if (isSensor) {
      const temperature = local.sensorTemperature ?? 24;
      const lightLevel = local.lightLevel ?? 300;
      onUpdate(device.id, {
        ...local,
        active: true,
        online: true,
        detail: `${temperature}°C · ${lightLevel} lux`,
      });
      onSensorReadings(device, temperature, lightLevel);
    }
    onClose();
  };

  const handleLedColorApply = () => {
    // V11: Send hex color to YoloHome LED
    onMqttLedColor(ledColor);
    onUpdate(device.id, { active: true });
    addLog(device.name, `LED color → ${ledColor} | MQTT V11`, userName);
  };

  const unlockDoor = () => {
    onBiometric("Mở cửa bằng vân tay", () => {
      // V14: Send "A" to open servo door
      onMqttDoorOpen();
      onUpdate("door", { active: false, detail: "Đang mở… (servo)", online: true });
      addLog("Cửa trước", "Mở cửa (sinh trắc học + MQTT V14)", userName);
      onClose();
    });
  };

  const lockDoor = () => {
    onUpdate("door", { active: true, detail: "Đã khóa" });
    addLog("Cửa trước", "Đã khóa", userName);
    onClose();
  };

  return (
    <div className="absolute inset-x-0 bottom-0 z-40 rounded-t-3xl bg-card pb-8 shadow-2xl"
      style={{ maxHeight: "80%" }}>
      <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-line-subtle">
        <div className="flex items-center gap-3">
          <span className={`grid size-10 place-items-center rounded-2xl ${device.color}`}>
            <Icon name={device.icon} />
          </span>
          <div>
            <p className="font-bold">{device.name}</p>
            <p className="text-xs text-label-2">{local.online ? "Online" : "Offline"}</p>
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="relative hit-44 grid size-8 place-items-center rounded-full bg-fill text-label-2">
          <Icon name="close" className="size-4" />
        </button>
      </div>

      <div className="overflow-y-auto px-6 pt-5" style={{ maxHeight: "calc(80vh - 80px)" }}>
        {MQTT_DEVICE_IDS.includes(device.id) && !mqttConnected && (
          <p className="mb-4 rounded-2xl bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-700 ring-1 ring-amber-200">
            MQTT chưa kết nối, lệnh điều khiển sẽ không được gửi tới YoloHome.
          </p>
        )}
        {device.id === "lights" && (
          <div className="space-y-5">
            <div>
              <div className="flex justify-between mb-2">
                <p className="text-sm font-semibold text-label">Brightness</p>
                <p className="text-sm font-bold text-accent">{local.brightness}%</p>
              </div>
              <input type="range" min={0} max={100} value={local.brightness ?? 50}
                onChange={(e) => setLocal({ ...local, brightness: +e.target.value })}
                aria-label="Brightness"
                className="w-full accent-indigo-600" />
              <div className="flex justify-between mt-1 text-xs text-label-3">
                <span>0%</span><span>100%</span>
              </div>
            </div>
            <div>
              <p className="mb-2 text-sm font-semibold text-label">LED color (V11)</p>
              <div className="flex items-center gap-3">
                <input type="color" value={ledColor} onChange={(e) => setLedColor(e.target.value)}
                  aria-label="LED color"
                  className="size-11 cursor-pointer rounded-xl border border-line bg-card p-1" />
                <span className="text-sm font-mono text-label-2">{ledColor}</span>
                <button type="button" onClick={handleLedColorApply} disabled={!mqttConnected}
                  className="ml-auto rounded-full bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition active:scale-95 disabled:opacity-40">
                  Apply color
                </button>
              </div>
            </div>
          </div>
        )}

        {device.id === "climate" && (
          <div className="space-y-5">
            <div>
              <p className="mb-3 text-sm font-semibold text-label">Target temperature</p>
              <div className="flex items-center gap-4">
                <button onClick={() => setLocal({ ...local, temperature: Math.max(16, (local.temperature ?? 22) - 1) })}
                  aria-label="Decrease temperature"
                  className="grid size-10 place-items-center rounded-full bg-fill text-label">
                  <Icon name="minus" className="size-4" />
                </button>
                <span className="text-3xl font-bold tabular-nums">{local.temperature}°C</span>
                <button onClick={() => setLocal({ ...local, temperature: Math.min(30, (local.temperature ?? 22) + 1) })}
                  aria-label="Increase temperature"
                  className="grid size-10 place-items-center rounded-full bg-fill text-label">
                  <Icon name="plus" className="size-4" />
                </button>
              </div>
            </div>
            <div>
              <p className="mb-3 text-sm font-semibold text-label">Mode</p>
              <div className="flex flex-wrap gap-2">
                {CLIMATE_MODES.map((m) => (
                  <button key={m} onClick={() => setLocal({ ...local, mode: m })}
                    className={`rounded-full px-4 py-1.5 text-sm font-semibold capitalize transition
                      ${local.mode === m ? "bg-indigo-600 text-white" : "bg-fill text-label-2"}`}>
                    {m}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {device.id === "purifier" && (
          <div>
            <p className="mb-3 text-sm font-semibold text-label">Fan mode</p>
            <div className="grid grid-cols-2 gap-2">
              {PURIFIER_MODES.map((m) => (
                <button key={m} onClick={() => setLocal({ ...local, mode: m })}
                  className={`rounded-2xl py-3 text-sm font-semibold capitalize transition
                    ${local.mode === m ? "bg-sky-100 text-sky-700 ring-2 ring-sky-300" : "bg-fill text-label-2"}`}>
                  {m}
                </button>
              ))}
            </div>
          </div>
        )}

        {device.id === "door" && (
          <div className="space-y-3">
            <div className={`rounded-2xl p-4 text-center ${local.active ? "bg-emerald-50" : "bg-amber-50"}`}>
              <Icon name="lock" className={`mx-auto mb-2 size-8 ${local.active ? "text-emerald-600" : "text-amber-600"}`} />
              <p className="font-bold">{local.active ? "Door is locked" : "Door is unlocked"}</p>
              <p className="mt-1 text-xs text-label-2">{local.detail}</p>
            </div>
            {local.active ? (
              <button onClick={unlockDoor}
                className="w-full rounded-2xl bg-amber-700 py-3 text-sm font-semibold text-white transition active:scale-95">
                Unlock (requires biometric)
              </button>
            ) : (
              <button onClick={lockDoor}
                className="w-full rounded-2xl bg-emerald-600 py-3 text-sm font-semibold text-white transition active:scale-95">
                Lock door
              </button>
            )}
          </div>
        )}

        {isSensor && (
          <div className="space-y-5">
            <div className={`rounded-2xl p-4 ring-1 transition ${
              motionSimulated ? "bg-amber-50 ring-amber-200" : "bg-violet-50 ring-violet-100"
            }`}>
              <div className="flex items-center gap-3">
                <span className={`grid size-10 place-items-center rounded-2xl ${
                  motionSimulated ? "bg-amber-100 text-amber-700" : "bg-violet-100 text-violet-700"
                }`}>
                  <Icon name={motionSimulated ? "warning" : "wifi"} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold">
                    {motionSimulated ? "Motion event sent" : "Motion detector"}
                  </p>
                  <p className="text-xs text-label-2">
                    {motionSimulated ? "A new security alert was created." : "Generate a test event for UC-10."}
                  </p>
                </div>
              </div>
              <button type="button" onClick={() => {
                onSensorMotion(device);
                setMotionSimulated(true);
              }}
                className="mt-4 w-full rounded-2xl bg-violet-600 py-3 text-sm font-semibold text-white transition active:scale-95">
                Simulate Motion
              </button>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-sm font-semibold text-label">Temperature</p>
                <p className="text-sm font-bold text-rose-600">{local.sensorTemperature ?? 24}°C</p>
              </div>
              <input type="range" min={10} max={40} value={local.sensorTemperature ?? 24}
                onChange={(e) => setLocal({ ...local, sensorTemperature: +e.target.value })}
                aria-label="Simulated sensor temperature"
                className="w-full accent-rose-500" />
              <div className="mt-1 flex justify-between text-xs text-label-3">
                <span>10°C</span><span>40°C</span>
              </div>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-sm font-semibold text-label">Light level</p>
                <p className="text-sm font-bold text-amber-600">{local.lightLevel ?? 300} lux</p>
              </div>
              <input type="range" min={0} max={1000} step={10} value={local.lightLevel ?? 300}
                onChange={(e) => setLocal({ ...local, lightLevel: +e.target.value })}
                aria-label="Simulated sensor light level"
                className="w-full accent-amber-500" />
              <div className="mt-1 flex justify-between text-xs text-label-3">
                <span>0 lux</span><span>1,000 lux</span>
              </div>
            </div>

            <div className="rounded-2xl bg-card-muted p-3 text-xs leading-relaxed text-label-2">
              Enabled automation rules run when sensor data is applied.
              Try above 28°C or below 50 lux.
            </div>
          </div>
        )}

        {device.id !== "door" && (
          <button onClick={save}
            className="mt-6 w-full rounded-2xl bg-ink py-3 text-sm font-semibold text-on-ink transition active:scale-95">
            {isSensor ? "Apply sensor data" : "Save changes"}
          </button>
        )}
      </div>
    </div>
  );
}

// ─── Schedule modal ───────────────────────────────────────────────────────────

function ScheduleModal({
  devices, onSave, onClose,
}: {
  devices: Device[];
  onSave: (s: Schedule) => void;
  onClose: () => void;
}) {
  const [deviceId, setDeviceId] = useState(devices[0]?.id ?? "");
  const [action, setAction] = useState<"on" | "off">("off");
  const [time, setTime] = useState("22:00");
  const [days, setDays] = useState<string[]>(["Mon", "Tue", "Wed", "Thu", "Fri"]);

  const toggleDay = (d: string) =>
    setDays((prev) => prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]);

  const submit = () => {
    const dev = devices.find((d) => d.id === deviceId);
    if (!dev) return;
    onSave({
      id: `s${Date.now()}`, deviceId, deviceName: dev.name,
      action, time, days, enabled: true,
    });
    onClose();
  };

  return (
    <div className="absolute inset-x-0 bottom-0 z-40 rounded-t-3xl bg-card pb-8 shadow-2xl">
      <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-line-subtle">
        <p className="font-bold">Add schedule</p>
        <button type="button" onClick={onClose} aria-label="Close" className="relative hit-44 grid size-8 place-items-center rounded-full bg-fill text-label-2">
          <Icon name="close" className="size-4" />
        </button>
      </div>
      <div className="space-y-4 px-6 pt-5">
        <div>
          <p className="mb-2 text-sm font-semibold text-label">Device</p>
          <select value={deviceId} onChange={(e) => setDeviceId(e.target.value)}
            className="w-full rounded-2xl border border-line bg-card px-4 py-2.5 text-base font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500">
            {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </div>
        <div>
          <p className="mb-2 text-sm font-semibold text-label">Time</p>
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)}
            className="w-full rounded-2xl border border-line px-4 py-2.5 text-base font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500" />
        </div>
        <div>
          <p className="mb-2 text-sm font-semibold text-label">Action</p>
          <div className="flex gap-2">
            {(["on", "off"] as const).map((a) => (
              <button key={a} onClick={() => setAction(a)}
                className={`flex-1 rounded-2xl py-2.5 text-sm font-semibold capitalize transition
                  ${action === a ? "bg-indigo-600 text-white" : "bg-fill text-label-2"}`}>
                Turn {a}
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-2 text-sm font-semibold text-label">Repeat</p>
          <div className="flex gap-1">
            {DAYS_SHORT.map((d) => (
              <button key={d} onClick={() => toggleDay(d)}
                className={`flex-1 rounded-xl py-1.5 text-xs font-semibold transition
                  ${days.includes(d) ? "bg-indigo-600 text-white" : "bg-fill text-label-2"}`}>
                {d[0]}
              </button>
            ))}
          </div>
        </div>
        <button onClick={submit}
          className="w-full rounded-2xl bg-ink py-3 text-sm font-semibold text-on-ink transition active:scale-95">
          Save schedule
        </button>
      </div>
    </div>
  );
}

// ─── Add device modal ─────────────────────────────────────────────────────────

const ALLOWED_PROTOCOLS = ["Zigbee", "Wi-Fi", "Matter"];
const ALLOWED_ENCRYPTION = ["AES-128", "AES-256", "TLS1.2", "TLS1.3"];
const SAMPLE_QR = [
  { label: "Smart bulb", code: "SH1;TYPE=Light;MODEL=LB-200;SN=LB200-48213;PROTO=Zigbee;ENC=AES-128" },
  { label: "Air purifier", code: "SH1;TYPE=Air purifier;MODEL=AP-90;SN=AP090-77120;PROTO=Wi-Fi;ENC=TLS1.3" },
  { label: "Unknown plug", code: "SH1;TYPE=Plug;MODEL=PG-10;SN=PG010-11902;PROTO=Zigbee;ENC=AES-128" },
  { label: "Insecure sensor", code: "SH1;TYPE=Sensor;MODEL=SN-5;SN=SN005-33410;PROTO=Bluetooth;ENC=none" },
];

type QrCheck = { label: string; ok: boolean };
type QrResult = { valid: boolean; checks: QrCheck[]; type?: string; model?: string; serial?: string; protocol?: string };

function validateQr(raw: string, existingSerials: string[]): QrResult {
  const parts = raw.trim().split(";");
  const f: Record<string, string> = {};
  parts.slice(1).forEach((kv) => {
    const i = kv.indexOf("=");
    if (i > 0) f[kv.slice(0, i).trim().toUpperCase()] = kv.slice(i + 1).trim();
  });
  const formatOk = parts[0] === "SH1" && !!f.TYPE && !!f.SN && !!f.PROTO && !!f.ENC;
  const checks: QrCheck[] = [
    { label: "Valid SmartHome code format", ok: formatOk },
    { label: "Supported device type", ok: DEVICE_TYPES.includes(f.TYPE) },
    { label: "Serial number format (XXXXX-00000)", ok: /^[A-Z0-9]{3,6}-\d{5}$/.test(f.SN ?? "") },
    { label: "Approved protocol (Zigbee, Wi-Fi, Matter)", ok: ALLOWED_PROTOCOLS.includes(f.PROTO) },
    { label: "Encrypted transport (AES / TLS)", ok: ALLOWED_ENCRYPTION.includes(f.ENC) },
    { label: "Not already registered", ok: formatOk && !existingSerials.includes(f.SN) },
  ];
  return { valid: checks.every((c) => c.ok), checks, type: f.TYPE, model: f.MODEL, serial: f.SN, protocol: f.PROTO };
}

function AddDeviceModal({ existingSerials, onSave, onClose }: { existingSerials: string[]; onSave: (d: Device) => void; onClose: () => void }) {
  const [qrOpen, setQrOpen] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [manualCode, setManualCode] = useState("");
  const [qr, setQr] = useState<QrResult | null>(null);
  const [name, setName] = useState("");
  const [type, setType] = useState(DEVICE_TYPES[0]);
  const [room, setRoom] = useState(ROOMS[0]);
  const [brightness, setBrightness] = useState(70);
  const [temperature, setTemperature] = useState(22);
  const [climateMode, setClimateMode] = useState("auto");
  const [purifierMode, setPurifierMode] = useState("auto");
  const [locked, setLocked] = useState(true);

  const iconForType: Record<string, IconName> = {
    Light: "bulb", Climate: "thermometer", "Air purifier": "air", Lock: "lock", Sensor: "wifi",
  };
  const colorForType: Record<string, string> = {
    Light: "bg-amber-100 text-amber-700", Climate: "bg-rose-100 text-rose-600",
    "Air purifier": "bg-sky-100 text-sky-700", Lock: "bg-emerald-100 text-emerald-700",
    Sensor: "bg-violet-100 text-violet-700",
  };

  const runScan = (code: string) => {
    setScanning(true);
    setQr(null);
    window.setTimeout(() => {
      const result = validateQr(code, existingSerials);
      setQr(result);
      setScanning(false);
      if (result.valid && result.type) {
        setType(result.type);
        setName((n) => n || `${result.type} ${result.model ?? ""}`.trim());
      }
    }, 1200);
  };

  const submit = () => {
    if (!name.trim() || !qr?.valid) return;
    const typeSettings: Record<string, Partial<Device>> = {
      Light: {
        brightness,
        detail: `1 bulb · ${brightness}%`,
      },
      Climate: {
        temperature,
        mode: climateMode,
        detail: `${temperature}° · ${climateMode[0].toUpperCase()}${climateMode.slice(1)}`,
      },
      "Air purifier": {
        mode: purifierMode,
        detail: `Fan · ${purifierMode[0].toUpperCase()}${purifierMode.slice(1)}`,
      },
      Lock: {
        active: locked,
        detail: `${locked ? "Locked" : "Unlocked"} · Just added`,
      },
      Sensor: {
        sensorTemperature: 24,
        lightLevel: 300,
        detail: "24°C · 300 lux",
      },
    };

    onSave({
      id: `dev-${Date.now()}`, name: name.trim(),
      detail: `${room} · Offline`, icon: iconForType[type] ?? "wifi",
      color: colorForType[type] ?? "bg-fill text-label",
      active: false, online: false, room, type, serial: qr?.serial,
      ...typeSettings[type],
    });
    onClose();
  };

  return (
    <div className="absolute inset-x-0 bottom-0 z-40 flex max-h-full flex-col rounded-t-3xl bg-card pb-8 shadow-2xl">
      <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-line-subtle">
        <p className="font-bold">Add device</p>
        <button type="button" onClick={onClose} aria-label="Close" className="relative hit-44 grid size-8 place-items-center rounded-full bg-fill text-label-2">
          <Icon name="close" className="size-4" />
        </button>
      </div>
      <div className="space-y-4 overflow-y-auto px-6 pt-5">
        <div className="rounded-2xl bg-card-muted p-4 ring-1 ring-line">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Icon name="qr" className="size-4 text-accent" />
              <p className="text-sm font-semibold text-label">Verify device by QR</p>
            </div>
            {qr?.valid ? (
              <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-700">Verified</span>
            ) : (
              <button type="button" onClick={() => setQrOpen((o) => !o)}
                className="rounded-full bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white">
                {qrOpen ? "Hide" : "Scan QR"}
              </button>
            )}
          </div>
          {!qr?.valid && !qrOpen && (
            <p className="mt-2 text-xs text-label-2">Scan the code on the device to check it meets system requirements before adding.</p>
          )}
          {qrOpen && (
            <div className="mt-3 space-y-3">
              <div className="relative mx-auto grid aspect-square w-40 place-items-center overflow-hidden rounded-2xl bg-slate-900">
                <div className="absolute inset-4 rounded-xl border-2 border-dashed border-card/40" />
                <Icon name="qr" className="size-12 text-white/30" />
                {scanning && <div className="qr-scan-line absolute inset-x-4 h-0.5 bg-indigo-400 shadow-[0_0_12px_2px_rgba(129,140,248,0.9)]" />}
              </div>
              <p className="text-center text-xs text-label-2">{scanning ? "Reading code…" : "Point at the device label, or pick a sample code"}</p>
              <div className="flex flex-wrap gap-2">
                {SAMPLE_QR.map((s) => (
                  <button key={s.label} type="button" disabled={scanning} onClick={() => { setManualCode(s.code); runScan(s.code); }}
                    className="rounded-full bg-card px-3 py-1.5 text-xs font-semibold text-label-2 ring-1 ring-line disabled:opacity-40">
                    {s.label}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <input value={manualCode} onChange={(e) => setManualCode(e.target.value)}
                  placeholder="Or paste device code"
                  aria-label="Device code"
                  className="min-w-0 flex-1 rounded-xl border border-line px-3 py-2 text-base focus:outline-none focus:ring-2 focus:ring-indigo-500" />
                <button type="button" disabled={scanning || !manualCode.trim()} onClick={() => runScan(manualCode)}
                  className="rounded-xl bg-ink px-3 text-xs font-semibold text-on-ink disabled:opacity-40">
                  Check
                </button>
              </div>
            </div>
          )}
          {qr && (
            <div className="mt-3 space-y-1.5" aria-live="polite">
              {qr.checks.map((c) => (
                <div key={c.label} className="flex items-center gap-2 text-xs">
                  <span className={`grid size-4 shrink-0 place-items-center rounded-full ${c.ok ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-600"}`}>
                    <Icon name={c.ok ? "check" : "close"} className="size-3" />
                  </span>
                  <span className={c.ok ? "text-label-2" : "font-semibold text-rose-600"}>{c.label}</span>
                </div>
              ))}
              {qr.valid ? (
                <p className="pt-1 text-xs text-label-2">{qr.type} · {qr.model} · {qr.serial} · {qr.protocol}</p>
              ) : (
                <p className="pt-1 text-xs font-semibold text-rose-600">Device is invalid and cannot be added.</p>
              )}
            </div>
          )}
        </div>
        <div>
          <p className="mb-2 text-sm font-semibold text-label">Device name</p>
          <input value={name} onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Bedroom lamp"
            className="w-full rounded-2xl border border-line px-4 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-indigo-500" />
        </div>
        <div>
          <p className="mb-2 text-sm font-semibold text-label">Type</p>
          <div className="flex flex-wrap gap-2">
            {DEVICE_TYPES.map((t) => (
              <button key={t} onClick={() => setType(t)}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition
                  ${type === t ? "bg-indigo-600 text-white" : "bg-fill text-label-2"}`}>
                {t}
              </button>
            ))}
          </div>
        </div>
        {type === "Light" && (
          <div className="rounded-2xl bg-amber-50 p-4 ring-1 ring-amber-100">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Icon name="bulb" className="size-4 text-amber-600" />
                <p className="text-sm font-semibold text-label">Initial brightness</p>
              </div>
              <p className="text-sm font-bold text-amber-700">{brightness}%</p>
            </div>
            <input type="range" min={0} max={100} value={brightness}
              onChange={(e) => setBrightness(+e.target.value)}
              aria-label="Initial light brightness"
              className="w-full accent-amber-500" />
            <div className="mt-1 flex justify-between text-xs text-label-3">
              <span>0%</span><span>100%</span>
            </div>
          </div>
        )}
        {type === "Climate" && (
          <div className="space-y-4 rounded-2xl bg-rose-50 p-4 ring-1 ring-rose-100">
            <div>
              <div className="mb-2 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Icon name="thermometer" className="size-4 text-rose-600" />
                  <p className="text-sm font-semibold text-label">Target temperature</p>
                </div>
                <p className="text-sm font-bold text-rose-600">{temperature}°C</p>
              </div>
              <input type="range" min={16} max={30} value={temperature}
                onChange={(e) => setTemperature(+e.target.value)}
                aria-label="Initial climate temperature"
                className="w-full accent-rose-500" />
              <div className="mt-1 flex justify-between text-xs text-label-3">
                <span>16°C</span><span>30°C</span>
              </div>
            </div>
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-label-2">Mode</p>
              <div className="flex flex-wrap gap-2">
                {CLIMATE_MODES.map((mode) => (
                  <button key={mode} type="button" onClick={() => setClimateMode(mode)}
                    className={`rounded-full px-3 py-1.5 text-xs font-semibold capitalize transition ${
                      climateMode === mode ? "bg-rose-600 text-white" : "bg-card text-label-2"
                    }`}>
                    {mode}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
        {type === "Air purifier" && (
          <div className="rounded-2xl bg-sky-50 p-4 ring-1 ring-sky-100">
            <div className="mb-3 flex items-center gap-2">
              <Icon name="air" className="size-4 text-sky-600" />
              <p className="text-sm font-semibold text-label">Initial fan mode</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {PURIFIER_MODES.map((mode) => (
                <button key={mode} type="button" onClick={() => setPurifierMode(mode)}
                  className={`rounded-xl py-2 text-xs font-semibold capitalize transition ${
                    purifierMode === mode ? "bg-sky-600 text-white" : "bg-card text-label-2"
                  }`}>
                  {mode}
                </button>
              ))}
            </div>
          </div>
        )}
        {type === "Lock" && (
          <div className="rounded-2xl bg-emerald-50 p-4 ring-1 ring-emerald-100">
            <div className="mb-3 flex items-center gap-2">
              <Icon name="lock" className="size-4 text-emerald-600" />
              <p className="text-sm font-semibold text-label">Initial lock state</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {[true, false].map((isLocked) => (
                <button key={String(isLocked)} type="button" onClick={() => setLocked(isLocked)}
                  className={`rounded-xl py-2.5 text-xs font-semibold transition ${
                    locked === isLocked ? "bg-emerald-600 text-white" : "bg-card text-label-2"
                  }`}>
                  {isLocked ? "Locked" : "Unlocked"}
                </button>
              ))}
            </div>
          </div>
        )}
        <div>
          <p className="mb-2 text-sm font-semibold text-label">Room</p>
          <div className="flex flex-wrap gap-2">
            {ROOMS.map((r) => (
              <button key={r} type="button" onClick={() => setRoom(r)}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition
                  ${room === r ? "bg-indigo-600 text-white" : "bg-fill text-label-2"}`}>
                {r}
              </button>
            ))}
          </div>
        </div>
        <button onClick={submit} disabled={!name.trim() || !qr?.valid}
          className="w-full rounded-2xl bg-ink py-3 text-sm font-semibold text-on-ink transition active:scale-95 disabled:opacity-40">
          {qr?.valid ? "Add device" : "Scan QR to enable"}
        </button>
      </div>
    </div>
  );
}

// ─── Auth screens ─────────────────────────────────────────────────────────────

function LoginScreen({
  onLogin, onRegister, onBiometric,
}: {
  onLogin: (username: string, password: string) => Promise<string | null>;
  onRegister: () => void;
  onBiometric: () => void;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const attempt = async (u: string, p: string) => {
    setBusy(true);
    setError("");
    const err = await onLogin(u, p);
    setBusy(false);
    if (err) setError(err);
  };

  const submit = () => attempt(username, password);
  const quickLogin = (u: string) => attempt(u, "1234");

  return (
    <div className="flex h-full flex-col justify-center px-7">
      <div className="mb-8">
        <div className="mb-4 grid size-14 place-items-center rounded-3xl bg-indigo-600 text-white shadow-lg shadow-indigo-200">
          <Icon name="home" className="size-7" />
        </div>
        <h1 className="text-2xl font-bold tracking-tight">Welcome back</h1>
        <p className="mt-1 text-sm text-label-2">Sign in to your smart home</p>
      </div>

      <div className="space-y-3">
        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-label-2">Username</label>
          <input value={username} onChange={(e) => setUsername(e.target.value)}
            placeholder="alex"
            className="w-full rounded-2xl border border-line bg-card px-4 py-3 text-base focus:outline-none focus:ring-2 focus:ring-indigo-500" />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-label-2">Password</label>
          <div className="relative">
            <input type={showPwd ? "text" : "password"} value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••"
              className="w-full rounded-2xl border border-line bg-card px-4 py-3 pr-11 text-base focus:outline-none focus:ring-2 focus:ring-indigo-500" />
            <button type="button" onClick={() => setShowPwd(!showPwd)}
              aria-label={showPwd ? "Hide password" : "Show password"}
              className="hit-44 absolute right-3 top-1/2 -translate-y-1/2 text-label-2">
              <Icon name={showPwd ? "eyeOff" : "eye"} className="size-5" />
            </button>
          </div>
        </div>
        {error && <p className="text-xs font-medium text-red-500">{error}</p>}
        <button onClick={submit} disabled={busy}
          className="w-full rounded-2xl bg-indigo-600 py-3 text-sm font-bold text-white shadow-lg shadow-indigo-200 transition active:scale-95 disabled:opacity-60">
          {busy ? "Signing in…" : "Sign in"}
        </button>
        <button onClick={onBiometric}
          className="flex w-full items-center justify-center gap-2 rounded-2xl border border-line py-3 text-sm font-semibold text-label transition active:scale-95">
          <Icon name="fingerprint" className="size-5 text-accent" />
          Sign in with biometric
        </button>
      </div>

      <div className="my-5 flex items-center gap-3">
        <span className="h-px flex-1 bg-line" />
        <span className="text-xs font-semibold uppercase tracking-wide text-label-3">Quick login</span>
        <span className="h-px flex-1 bg-line" />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <button type="button" onClick={() => quickLogin("alex")}
          className="rounded-2xl bg-indigo-50 p-3 text-left ring-1 ring-indigo-100 transition hover:bg-indigo-100 active:scale-95">
          <span className="mb-3 grid size-9 place-items-center rounded-xl bg-indigo-600 text-white">
            <Icon name="shield" className="size-4" />
          </span>
          <span className="block text-sm font-bold text-label">Alex</span>
          <span className="mt-0.5 block text-xs font-semibold text-accent">Administrator</span>
        </button>
        <button type="button" onClick={() => quickLogin("mai")}
          className="rounded-2xl bg-violet-50 p-3 text-left ring-1 ring-violet-100 transition hover:bg-violet-100 active:scale-95">
          <span className="mb-3 grid size-9 place-items-center rounded-xl bg-violet-600 text-white">
            <Icon name="profile" className="size-4" />
          </span>
          <span className="block text-sm font-bold text-label">Mai</span>
          <span className="mt-0.5 block text-xs font-semibold text-violet-600">Member</span>
        </button>
      </div>

      <p className="mt-6 text-center text-sm text-label-2">
        {"Don't have an account? "}
        <button onClick={onRegister} className="font-semibold text-accent">Register</button>
      </p>
      <p className="mt-4 text-center text-xs text-label-3">Demo password: 1234</p>
    </div>
  );
}

function RegisterScreen({
  onRegister, onBack,
}: {
  onRegister: (name: string, username: string, password: string) => Promise<string | null>;
  onBack: () => void;
}) {
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!name || !username || !password) { setError("All fields are required."); return; }
    if (password !== confirm) { setError("Passwords do not match."); return; }
    if (password.length < 4) { setError("Password must be at least 4 characters."); return; }
    setError("");
    setBusy(true);
    const err = await onRegister(name, username, password);
    setBusy(false);
    if (err) setError(err);
  };

  return (
    <div className="flex h-full flex-col justify-center px-7">
      <button onClick={onBack} className="mb-6 flex items-center gap-1 text-sm font-semibold text-label-2">
        <Icon name="arrow" className="size-4 rotate-180" />
        Back to login
      </button>
      <h1 className="text-2xl font-bold tracking-tight">Create account</h1>
      <p className="mt-1 mb-6 text-sm text-label-2">Join your smart home system</p>

      <div className="space-y-3">
        {[
          { label: "Full name", value: name, setter: setName, placeholder: "Alex Nguyen", type: "text" },
          { label: "Username", value: username, setter: setUsername, placeholder: "alex", type: "text" },
        ].map((field) => (
          <div key={field.label}>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-label-2">{field.label}</label>
            <input type={field.type} value={field.value} onChange={(e) => field.setter(e.target.value)}
              placeholder={field.placeholder}
              className="w-full rounded-2xl border border-line bg-card px-4 py-3 text-base focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          </div>
        ))}
        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-label-2">Password</label>
          <div className="relative">
            <input type={showPwd ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)}
              placeholder="Min. 4 characters"
              className="w-full rounded-2xl border border-line bg-card px-4 py-3 pr-11 text-base focus:outline-none focus:ring-2 focus:ring-indigo-500" />
            <button type="button" onClick={() => setShowPwd(!showPwd)}
              aria-label={showPwd ? "Hide password" : "Show password"}
              className="hit-44 absolute right-3 top-1/2 -translate-y-1/2 text-label-2">
              <Icon name={showPwd ? "eyeOff" : "eye"} className="size-5" />
            </button>
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-label-2">Confirm password</label>
          <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)}
            placeholder="••••••"
            className="w-full rounded-2xl border border-line bg-card px-4 py-3 text-base focus:outline-none focus:ring-2 focus:ring-indigo-500" />
        </div>
        {error && <p className="text-xs font-medium text-red-500">{error}</p>}
        <button onClick={submit} disabled={busy}
          className="w-full rounded-2xl bg-indigo-600 py-3 text-sm font-bold text-white shadow-lg shadow-indigo-200 transition active:scale-95 disabled:opacity-60">
          {busy ? "Creating…" : "Create account"}
        </button>
      </div>
    </div>
  );
}

// ─── Notifications ────────────────────────────────────────────────────────────

function timeAgoVi(iso: string): string {
  const minutes = Math.floor(Math.max(0, Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "Vừa xong";
  if (minutes < 60) return `${minutes} phút trước`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} giờ trước`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} ngày trước`;
  return new Date(iso).toLocaleDateString("vi-VN");
}

// Compact list under the bell. "x" hides a notification for this person; the row stays in the database.
function NotificationPanel({ notifications, onClose, onDismiss, onOpenItem }: {
  notifications: AppNotification[]; onClose: () => void;
  onDismiss: (id: string) => void; onOpenItem: (n: AppNotification) => void;
}) {
  return (
    <div className="absolute inset-0 z-30 bg-black/10" onClick={onClose}>
      <div role="dialog" aria-label="Thông báo" onClick={(e) => e.stopPropagation()}
        className="absolute right-3 top-[calc(env(safe-area-inset-top)+4.5rem)] flex max-h-[min(26rem,70%)] w-[min(21rem,calc(100%-1.5rem))] flex-col overflow-hidden rounded-2xl bg-card shadow-xl ring-1 ring-line">
        <p className="px-3.5 pb-1.5 pt-3 text-sm font-bold">Thông báo</p>
        {notifications.length === 0 ? (
          <p className="px-3.5 pb-5 pt-2 text-center text-sm text-label-3">Không có thông báo.</p>
        ) : (
          <ul className="overflow-y-auto pb-1">
            {notifications.map((n) => (
              <li key={n.id} className="flex items-start gap-1 border-t border-line-subtle py-2.5 pl-3.5 pr-1.5">
                <button type="button" onClick={() => onOpenItem(n)}
                  className="flex min-w-0 flex-1 items-start gap-2.5 rounded-lg text-left">
                  <span className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-full ${
                    n.kind === "member_joined" ? "bg-indigo-100 text-indigo-700" : "bg-amber-100 text-amber-700"}`}>
                    <Icon name={n.kind === "member_joined" ? "userPlus" : "shield"} className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] leading-snug text-label">{n.message}</span>
                    <span className="mt-0.5 flex items-center gap-1.5 text-xs text-label-3">
                      {!n.read && <span aria-hidden="true" className="size-1.5 rounded-full bg-indigo-600" />}
                      {!n.read && <span className="sr-only">Chưa đọc. </span>}
                      {timeAgoVi(n.createdAt)}
                    </span>
                  </span>
                </button>
                <button type="button" onClick={() => onDismiss(n.id)} aria-label="Xóa thông báo"
                  className="relative hit-44 grid size-7 shrink-0 place-items-center rounded-full text-label-3 transition hover:text-label">
                  <Icon name="close" className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// ─── Home tab ─────────────────────────────────────────────────────────────────

function HomeTab({
  currentUser, devices, activeRoom, setActiveRoom, sceneActive, setSceneActive,
  notificationCount, onOpenNotifications, onToggle, onOpenDetail, sensorData, mqttStatus,
}: {
  currentUser: Account; devices: Device[]; activeRoom: string;
  setActiveRoom: (r: string) => void; sceneActive: boolean;
  setSceneActive: (v: boolean) => void;
  notificationCount: number; onOpenNotifications: () => void;
  onToggle: (id: string) => void; onOpenDetail: (d: Device) => void;
  sensorData: SensorData; mqttStatus: MqttStatus;
}) {
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const roomDevices = devices.filter((d) => d.room === activeRoom);

  const tempVal = sensorData.temperature !== null ? `${sensorData.temperature}°C` : "—";
  const humVal  = sensorData.humidity    !== null ? `${sensorData.humidity}%`    : "—";
  const luxVal  = sensorData.lightLevel  !== null ? `${sensorData.lightLevel}%` : "—";
  const isLive  = mqttStatus === "connected";

  return (
    <>
      <header className="px-5 pt-7">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-medium text-label-2">{greeting}</p>
            <p className="mt-1 font-display text-2xl font-bold tracking-tight">Your home, {currentUser.name}</p>
          </div>
          <div className="flex items-center gap-2">
            {/* MQTT status badge */}
            <span className={`flex items-center gap-1 rounded-full px-2 py-1 text-xs font-semibold ${
              mqttStatus === "connected" ? "bg-emerald-100 text-emerald-700"
              : mqttStatus === "connecting" ? "bg-amber-100 text-amber-700 animate-pulse"
              : mqttStatus === "error" ? "bg-red-100 text-red-600"
              : "bg-fill text-label-2"
            }`}>
              <span className={`size-1.5 rounded-full ${
                mqttStatus === "connected" ? "bg-emerald-500"
                : mqttStatus === "connecting" ? "bg-amber-400"
                : "bg-slate-400"
              }`} />
              {mqttStatus === "connected" ? "YoloHome" : mqttStatus === "connecting" ? "Connecting…" : "Offline"}
            </span>
            <div className="relative">
              <button type="button" onClick={onOpenNotifications}
                aria-label={notificationCount > 0 ? `Thông báo, ${notificationCount} chưa đọc` : "Thông báo"}
                className="grid size-11 place-items-center rounded-full bg-card text-label shadow-sm ring-1 ring-line transition hover:bg-card-muted">
                <Icon name="bell" />
              </button>
              {notificationCount > 0 && (
                <span aria-hidden="true"
                  className="pointer-events-none absolute -right-1 -top-1 grid min-w-5 place-items-center rounded-full bg-red-500 px-1 text-xs font-bold leading-5 text-white">
                  {notificationCount > 9 ? "9+" : notificationCount}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Live environment readout: the home screen's signature, fed by the YoloHome2 sensors over MQTT */}
        <div className="mt-4 grid grid-cols-3 gap-2">
          {[
            { label: "Nhiệt độ", value: tempVal, icon: "thermometer" as IconName, bg: "bg-rose-50 text-rose-600", live: isLive && sensorData.temperature !== null },
            { label: "Độ ẩm", value: humVal, icon: "air" as IconName, bg: "bg-sky-50 text-sky-600", live: isLive && sensorData.humidity !== null },
            { label: "Ánh sáng", value: luxVal, icon: "sun" as IconName, bg: "bg-amber-50 text-amber-600", live: isLive && sensorData.lightLevel !== null },
          ].map((s) => (
            <div key={s.label} className="rounded-2xl bg-card p-3 shadow-sm ring-1 ring-line-subtle">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className={`inline-grid size-7 place-items-center rounded-xl ${s.bg}`}>
                  <Icon name={s.icon} className="size-4" />
                </span>
                {s.live && (
                  <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                    <span aria-hidden="true" className="size-1.5 rounded-full bg-emerald-500" />
                    Live
                  </span>
                )}
              </div>
              <p className="mt-2 font-display text-xl font-extrabold leading-none tracking-tight tabular-nums">{s.value}</p>
              <p className="mt-1 text-xs text-label-2">{s.label}</p>
            </div>
          ))}
        </div>

        <button type="button" onClick={() => setSceneActive(!sceneActive)} aria-pressed={sceneActive}
          className="relative mt-4 w-full overflow-hidden rounded-3xl bg-indigo-600 p-5 text-left text-white shadow-lg shadow-indigo-600/20 transition motion-safe:active:scale-[0.98]">
          <span className="relative flex items-start justify-between">
            <span>
              <span className="flex items-center gap-2 text-sm font-semibold text-indigo-100">
                <Icon name="spark" className="size-4" />
                {sceneActive ? "Scene running" : "Suggested scene"}
              </span>
              <span className="mt-5 block font-display text-2xl font-bold">Easy morning</span>
              <span className="mt-1 block text-sm text-indigo-100">Lights, climate and blinds</span>
            </span>
            <span className={`grid size-12 place-items-center rounded-full transition
              ${sceneActive ? "bg-[#ffffff] text-[#4f46e5]" : "bg-white/15 text-white"}`}>
              <Icon name={sceneActive ? "spark" : "arrow"} />
            </span>
          </span>
        </button>
      </header>

      <section className="mt-7">
        <div className="flex items-end justify-between px-5">
          <div>
            <p className="font-display text-xl font-bold tracking-tight">My spaces</p>
            <p className="mt-1 text-sm text-label-2">{devices.length} devices connected</p>
          </div>
        </div>
        <div className="mt-4 flex gap-2 overflow-x-auto px-5 pb-1" style={{ scrollbarWidth: "none" }}>
          {ROOMS.map((room) => (
            <button key={room} type="button" onClick={() => setActiveRoom(room)} aria-pressed={activeRoom === room}
              className={`min-h-11 shrink-0 rounded-full px-4 py-2 text-sm font-semibold transition
                ${activeRoom === room ? "bg-ink text-on-ink" : "bg-card text-label-2 ring-1 ring-line hover:text-label"}`}>
              {room}
            </button>
          ))}
        </div>
      </section>

      <section className="mt-5 grid grid-cols-2 gap-3 px-5">
        {roomDevices.length === 0 && (
          <p className="col-span-2 py-8 text-center text-sm text-label-3">No devices in this room</p>
        )}
        {roomDevices.map((device) => (
          <article key={device.id}
            className={`relative rounded-3xl border p-4 transition
              ${device.active ? "border-card bg-card shadow-sm" : "border-line bg-card-muted"}`}>
            <button type="button" onClick={() => onOpenDetail(device)} aria-label={`${device.name}, details`}
              className="absolute inset-0 rounded-3xl" />
            <div className="pointer-events-none relative flex items-start justify-between">
              <div className="relative">
                <button type="button" onClick={() => onToggle(device.id)} aria-pressed={device.active}
                  aria-label={device.name}
                  className={`pointer-events-auto grid size-11 place-items-center rounded-2xl transition
                    ${device.active ? device.color : "bg-fill text-label-2"}`}>
                  <Icon name={device.icon} />
                </button>
                <span aria-hidden="true" className={`absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-card
                  ${device.online ? "bg-emerald-500" : "bg-track"}`} />
              </div>
              <span className="text-xs font-semibold text-label-2">
                {device.id === "door" ? (device.active ? "Locked" : "Unlocked") : device.active ? "On" : "Off"}
              </span>
            </div>
            <p className="pointer-events-none relative mt-4 font-bold">{device.name}</p>
            <p className="pointer-events-none relative mt-1 truncate text-xs font-medium text-label-2">
              {device.online ? device.detail : "Offline"}
            </p>
          </article>
        ))}
      </section>

      <section className="mx-5 mt-5 rounded-3xl bg-emerald-950 p-5 text-white">
        <div className="flex items-start justify-between gap-5">
          <div className="flex gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-emerald-400 text-emerald-950">
              <Icon name="leaf" />
            </span>
            <div>
              <p className="font-bold">Energy insight</p>
              <p className="mt-1 text-sm leading-5 text-emerald-100">You used 12% less energy this week.</p>
            </div>
          </div>
          <Icon name="arrow" className="mt-2 size-4 shrink-0 text-emerald-300" />
        </div>
      </section>
    </>
  );
}

// ─── Scenes tab ───────────────────────────────────────────────────────────────

function ScenesTab({
  scenes, setScenes, schedules, setSchedules, rules, setRules, devices, addLog, userName, demoMode,
}: {
  scenes: Scene[]; setScenes: (s: Scene[]) => void;
  schedules: Schedule[]; setSchedules: (s: Schedule[]) => void;
  rules: AutoRule[]; setRules: (r: AutoRule[]) => void;
  devices: Device[]; addLog: (d: string, a: string, u: string) => void; userName: string;
  demoMode: boolean;
}) {
  const [showScheduleModal, setShowScheduleModal] = useState(false);

  const toggleScene = (id: string) => {
    const updated = scenes.map((s) => s.id === id ? { ...s, active: !s.active } : s);
    setScenes(updated);
    const scene = scenes.find((s) => s.id === id);
    if (scene) {
      const nextActive = !scene.active;
      if (!demoMode) {
        supabase.from("scenes").update({ active: nextActive }).eq("id", id).then(({ error }) => {
          if (error) console.warn("scene update failed", error.message);
        });
      }
      addLog("Scene", `${scene.active ? "Deactivated" : "Activated"}: ${scene.name}`, userName);
    }
  };

  const toggleSchedule = (id: string) => {
    const schedule = schedules.find((s) => s.id === id);
    if (!schedule) return;
    const enabled = !schedule.enabled;
    setSchedules(schedules.map((s) => s.id === id ? { ...s, enabled } : s));
    if (!demoMode) {
      supabase.from("schedules").update({ enabled }).eq("id", id).then(({ error }) => {
        if (error) console.warn("schedule update failed", error.message);
      });
    }
  };

  const deleteSchedule = (id: string) => {
    setSchedules(schedules.filter((s) => s.id !== id));
    if (!demoMode) {
      supabase.from("schedules").delete().eq("id", id).then(({ error }) => {
        if (error) console.warn("schedule delete failed", error.message);
      });
    }
  };

  const toggleRule = (id: string) => {
    const rule = rules.find((r) => r.id === id);
    if (!rule) return;
    const enabled = !rule.enabled;
    setRules(rules.map((r) => r.id === id ? { ...r, enabled } : r));
    if (!demoMode) {
      supabase.from("automation_rules").update({ enabled }).eq("id", id).then(({ error }) => {
        if (error) console.warn("automation rule update failed", error.message);
      });
    }
  };

  return (
    <>
      {showScheduleModal && (
        <div className="absolute inset-0 z-40 bg-black/20" onClick={() => setShowScheduleModal(false)}>
          <div onClick={(e) => e.stopPropagation()}>
            <ScheduleModal devices={devices}
              onSave={(s) => {
                setSchedules([...schedules, s]);
                if (!demoMode) {
                  supabase.from("schedules").insert({
                    id: s.id,
                    device_id: s.deviceId,
                    device_name: s.deviceName,
                    action: s.action,
                    time: s.time,
                    days: s.days,
                    enabled: s.enabled,
                  }).then(({ error }) => {
                    if (error) console.warn("schedule insert failed", error.message);
                  });
                }
                addLog(s.deviceName, `Schedule added: ${s.time} · ${s.action}`, userName);
              }}
              onClose={() => setShowScheduleModal(false)} />
          </div>
        </div>
      )}

      <div className="px-5 pt-7">
        <p className="font-display text-xl font-bold tracking-tight">Scenes</p>
        <p className="mt-1 text-sm text-label-2">Activate a scene to control multiple devices</p>
      </div>

      <section className="mt-5 grid grid-cols-2 gap-3 px-5">
        {scenes.map((scene) => (
          <button key={scene.id} onClick={() => toggleScene(scene.id)}
            className={`rounded-3xl p-4 text-left transition active:scale-95
              ${scene.active ? `${scene.color} text-white shadow-lg` : "bg-card text-label shadow-sm ring-1 ring-line-subtle"}`}>
            <span className={`inline-grid size-10 place-items-center rounded-2xl mb-3
              ${scene.active ? "bg-white/20" : "bg-fill"}`}>
              <Icon name={scene.icon} className={`size-5 ${scene.active ? "text-white" : "text-label"}`} />
            </span>
            <p className="font-bold text-sm">{scene.name}</p>
            <p className={`mt-0.5 text-xs ${scene.active ? "text-white/80" : "text-label-2"}`}>{scene.desc}</p>
            {scene.active && (
              <span className="mt-2 inline-block rounded-full bg-white/20 px-2 py-0.5 text-xs font-semibold">Active</span>
            )}
          </button>
        ))}
      </section>

      <section className="mt-7 px-5">
        <div className="flex items-center justify-between mb-4">
          <p className="font-bold">Schedules</p>
          <button onClick={() => setShowScheduleModal(true)}
            className="flex items-center gap-1 min-h-11 rounded-full bg-ink px-3 py-1.5 text-xs font-semibold text-on-ink">
            <Icon name="plus" className="size-3.5" />
            Add
          </button>
        </div>
        {schedules.length === 0 && (
          <p className="text-center py-6 text-sm text-label-3">No schedules yet</p>
        )}
        <div className="space-y-3">
          {schedules.map((s) => (
            <div key={s.id} className="flex items-center gap-3 rounded-2xl bg-card p-4 shadow-sm ring-1 ring-line-subtle">
              <span className="grid size-9 place-items-center rounded-xl bg-indigo-50 text-accent">
                <Icon name="clock" className="size-4" />
              </span>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-bold truncate">{s.deviceName}</p>
                <p className="text-xs text-label-2">
                  Turn {s.action} at {s.time} · {s.days.length === 7 ? "Every day" : s.days.join(", ")}
                </p>
              </div>
              <Switch checked={s.enabled} onChange={() => toggleSchedule(s.id)} label={`Schedule for ${s.deviceName}`} />
              <button onClick={() => deleteSchedule(s.id)} aria-label="Delete schedule"
                className="relative hit-44 grid size-7 place-items-center rounded-full text-label-2 hover:text-red-600">
                <Icon name="trash" className="size-4" />
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-7 px-5 pb-4">
        <p className="mb-4 font-bold">Automation rules</p>
        <div className="space-y-3">
          {rules.map((r) => (
            <div key={r.id} className={`rounded-2xl p-4 ring-1 transition
              ${r.enabled ? "bg-card ring-line-subtle shadow-sm" : "bg-card-muted ring-line"}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wide text-label-3">If</p>
                  <p className="text-sm font-bold">{r.condition}</p>
                  <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-label-3">Then</p>
                  <p className="text-sm text-label">{r.action}</p>
                </div>
                <Switch checked={r.enabled} onChange={() => toggleRule(r.id)} label={`Rule: ${r.condition}`} />
              </div>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

// ─── Camera viewer ────────────────────────────────────────────────────────────

const HEAT_SOURCES = [
  { x: 0.28, y: 0.62, a: 9, r: 0.012 },
  { x: 0.72, y: 0.4, a: 6, r: 0.02 },
  { x: 0.5, y: 0.2, a: 3, r: 0.03 },
];

function heatAt(x: number, y: number, base: number, noise: number) {
  const add = HEAT_SOURCES.reduce((sum, h) => sum + h.a * Math.exp(-((x - h.x) ** 2 + (y - h.y) ** 2) / h.r), 0);
  return base + add + noise;
}

function CameraViewer({ onClose }: { onClose: () => void }) {
  const [room, setRoom] = useState(ROOMS[0]);
  const [thermal, setThermal] = useState(true);
  const [point, setPoint] = useState({ x: 0.5, y: 0.5 });
  const [noise, setNoise] = useState(0);
  const [secs, setSecs] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNoise((Math.random() - 0.5) * 0.6);
      setSecs((n) => n + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const base = 22 + ROOMS.indexOf(room) * 1.2;
  const temp = heatAt(point.x, point.y, base, noise);
  const grid = Array.from({ length: 25 }, (_, i) => heatAt(((i % 5) + 0.5) / 5, (Math.floor(i / 5) + 0.5) / 5, base, 0));
  const min = Math.min(...grid), max = Math.max(...grid), avg = grid.reduce((a, b) => a + b, 0) / grid.length;
  const warn = temp >= 32;
  const clock = `${String(Math.floor(secs / 60)).padStart(2, "0")}:${String(secs % 60).padStart(2, "0")}`;

  const pick = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setPoint({ x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) });
  };

  const blobs = HEAT_SOURCES.map((h, i) => (
    <div key={i} className="absolute rounded-full blur-2xl"
      style={{
        left: `${h.x * 100}%`, top: `${h.y * 100}%`, width: `${30 + h.a * 4}%`, aspectRatio: "1",
        transform: "translate(-50%,-50%)",
        background: thermal ? "radial-gradient(circle, #fde047 0%, #f97316 45%, transparent 70%)" : "radial-gradient(circle, rgba(255,240,200,.5), transparent 70%)",
      }} />
  ));

  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-slate-950 text-white">
      <div className="flex items-center justify-between px-5 pt-6 pb-3">
        <div className="flex items-center gap-2">
          <span className="size-2 animate-pulse rounded-full bg-red-500" />
          <p className="font-bold">Live camera</p>
          <span className="text-xs text-slate-400">{clock}</span>
        </div>
        <button onClick={onClose} aria-label="Close camera" className="relative hit-44 grid size-8 place-items-center rounded-full bg-white/10">
          <Icon name="close" className="size-4" />
        </button>
      </div>

      <div className="px-5">
        <div onClick={pick} role="img" aria-label="Camera feed. Tap to measure temperature at a point."
          className={`relative aspect-[4/3] w-full cursor-crosshair overflow-hidden rounded-2xl ring-1 ring-white/10 ${thermal ? "bg-gradient-to-br from-indigo-950 via-purple-900 to-indigo-900" : "bg-gradient-to-br from-slate-800 via-slate-700 to-slate-900"}`}>
          <div className="absolute inset-x-0 bottom-0 h-1/3 bg-black/25" />
          {blobs}
          <div className="absolute inset-0 opacity-20" style={{ backgroundImage: "repeating-linear-gradient(0deg, transparent 0 3px, rgba(255,255,255,.15) 3px 4px)" }} />
          <div className="absolute -translate-x-1/2 -translate-y-1/2" style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }}>
            <div className={`size-7 rounded-full border-2 ${warn ? "border-red-400" : "border-white"}`} />
            <span className={`absolute left-8 top-0 whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs font-bold ${warn ? "bg-red-500" : "bg-black/60"}`}>{temp.toFixed(1)}°C</span>
          </div>
          <span className="absolute left-3 top-3 rounded-md bg-black/50 px-2 py-0.5 text-xs font-semibold">{room}</span>
          <span className="absolute right-3 top-3 rounded-md bg-black/50 px-2 py-0.5 text-xs font-semibold">{thermal ? "Thermal" : "Visual"}</span>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2 px-5">
        {[["Min", min], ["Avg", avg], ["Max", max]].map(([l, v]) => (
          <div key={l as string} className="rounded-2xl bg-white/5 p-3 text-center">
            <p className="text-xs text-slate-400">{l as string}</p>
            <p className="text-lg font-bold">{(v as number).toFixed(1)}°C</p>
          </div>
        ))}
      </div>
      {warn && (
        <p className="mx-5 mt-3 flex items-center gap-2 rounded-xl bg-red-500/20 px-3 py-2 text-xs font-semibold text-red-300">
          <Icon name="warning" className="size-4" /> High temperature at selected point
        </p>
      )}

      <div className="mt-4 px-5">
        <div className="flex gap-2">
          {(["Thermal", "Visual"] as const).map((m) => (
            <button key={m} onClick={() => setThermal(m === "Thermal")}
              className={`flex-1 rounded-2xl py-2.5 text-sm font-semibold transition ${(m === "Thermal") === thermal ? "bg-indigo-600" : "bg-white/10 text-slate-300"}`}>
              {m}
            </button>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {ROOMS.map((r) => (
            <button key={r} onClick={() => setRoom(r)}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${room === r ? "bg-white text-slate-900" : "bg-white/10 text-slate-300"}`}>
              {r}
            </button>
          ))}
        </div>
        <p className="mt-3 text-xs text-slate-500">Simulated feed. Tap the image to measure any point.</p>
      </div>
    </div>
  );
}

// ─── Confirm dialog ───────────────────────────────────────────────────────────

function ConfirmDialog({ title, message, confirmLabel, onConfirm, onCancel }: {
  title: string; message: string; confirmLabel: string; onConfirm: () => void; onCancel: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div className="absolute inset-0 z-50 grid place-items-center bg-black/40 px-8" onClick={onCancel}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-message"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xs rounded-3xl bg-card p-5 shadow-2xl ring-1 ring-line-subtle">
        <p id="confirm-title" className="text-base font-bold">{title}</p>
        <p id="confirm-message" className="mt-1 text-sm text-label-2">{message}</p>
        <div className="mt-5 flex flex-col gap-2">
          <button type="button" onClick={onConfirm}
            className="min-h-11 rounded-2xl bg-red-600 px-4 text-sm font-semibold text-white">
            {confirmLabel}
          </button>
          <button type="button" autoFocus onClick={onCancel}
            className="min-h-11 rounded-2xl bg-slate-100 px-4 text-sm font-semibold text-slate-700">
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Devices tab ──────────────────────────────────────────────────────────────

function DevicesTab({
  devices, alerts, log, isAdmin, onToggle, onOpenDetail, onAddDevice, onDeleteDevice, onDismissAlert, onOpenCamera, onOpenLog,
}: {
  onOpenLog: () => void;
  onOpenCamera: () => void;
  devices: Device[]; alerts: Alert[]; log: LogEntry[]; isAdmin: boolean;
  onToggle: (id: string) => void; onOpenDetail: (d: Device) => void;
  onAddDevice: () => void; onDeleteDevice: (id: string) => void;
  onDismissAlert: (id: string) => void;
}) {
  const unread = alerts.filter((a) => !a.read);
  const [pendingDelete, setPendingDelete] = useState<Device | null>(null);

  return (
    <>
      <div className="px-5 pt-7">
        <div className="flex items-center justify-between">
          <div>
            <p className="font-display text-xl font-bold tracking-tight">Devices</p>
            <p className="mt-1 text-sm text-label-2">
              {devices.filter((d) => d.online).length} of {devices.length} online
            </p>
          </div>
          {isAdmin && (
            <button onClick={onAddDevice}
              className="flex items-center gap-1.5 min-h-11 rounded-full bg-ink px-3 py-2 text-xs font-semibold text-on-ink">
              <Icon name="plus" className="size-3.5" />
              Add
            </button>
          )}
        </div>
      </div>

      <button type="button" onClick={onOpenCamera}
        className="mx-5 mt-5 flex w-[calc(100%-2.5rem)] items-center gap-3 rounded-2xl bg-slate-900 p-4 text-left text-white">
        <span className="grid size-10 place-items-center rounded-xl bg-white/10"><Icon name="camera" className="size-5" /></span>
        <span className="flex-1">
          <span className="block text-sm font-bold">Live camera</span>
          <span className="block text-xs text-slate-400">View feed and measure temperature</span>
        </span>
        <Icon name="arrow" className="size-4 text-slate-400" />
      </button>

      {unread.length > 0 && (
        <section className="mt-5 space-y-2 px-5">
          {unread.map((a) => (
            <div key={a.id}
              className={`flex gap-3 rounded-2xl p-4 ${a.level === "critical" ? "bg-red-50 ring-1 ring-red-200" : "bg-amber-50 ring-1 ring-amber-200"}`}>
              <span className={`mt-0.5 shrink-0 ${a.level === "critical" ? "text-red-500" : "text-amber-700"}`}>
                <Icon name="warning" className="size-5" />
              </span>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-bold">
                  <span className="sr-only">{a.level === "critical" ? "Critical: " : "Warning: "}</span>{a.title}
                </p>
                <p className="text-xs text-label-2">{a.detail}</p>
                <p className="mt-1 text-xs text-label-3">{a.time}</p>
              </div>
              <button type="button" onClick={() => onDismissAlert(a.id)} aria-label="Dismiss alert"
                className="relative hit-44 grid size-8 shrink-0 place-items-center text-label-3 hover:text-label-2">
                <Icon name="close" className="size-4" />
              </button>
            </div>
          ))}
        </section>
      )}

      <section className="mt-5 space-y-2 px-5">
        {devices.map((device) => (
          <div key={device.id}
            className="relative flex items-center gap-3 rounded-2xl bg-card p-4 shadow-sm ring-1 ring-line-subtle transition active:bg-card-muted">
            <button type="button" onClick={() => onOpenDetail(device)} aria-label={`${device.name}, details`}
              className="absolute inset-0 rounded-2xl" />
            <div className="pointer-events-none relative">
              <span className={`grid size-10 place-items-center rounded-2xl ${device.color}`}>
                <Icon name={device.icon} />
              </span>
              <span aria-hidden="true" className={`absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-card
                ${device.online ? "bg-emerald-500" : "bg-track"}`} />
            </div>
            <div className="pointer-events-none relative min-w-0 flex-1">
              <p className="text-sm font-bold">{device.name}</p>
              <p className="text-xs text-label-2">{device.room} · {device.online ? device.detail : "Offline"}</p>
            </div>
            <div className="relative">
              <Switch checked={device.active} onChange={() => onToggle(device.id)} label={device.name} />
            </div>
            {isAdmin && (
              <button type="button" onClick={() => setPendingDelete(device)}
                aria-label={`Delete ${device.name}`}
                className="relative hit-44 grid size-8 place-items-center rounded-full text-label-2 transition hover:text-red-600">
                <Icon name="trash" className="size-4" />
              </button>
            )}
          </div>
        ))}
      </section>

      <section className="mt-7 pb-4">
        <div className="mb-4 flex items-center justify-between px-5">
          <p className="font-bold">Activity log</p>
          <button type="button" onClick={onOpenLog} className="flex items-center gap-1 text-xs font-semibold text-accent">
            See all <Icon name="arrow" className="size-3.5" />
          </button>
        </div>
        <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto px-5 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {log.slice(0, 10).map((entry) => (
            <button key={entry.id} type="button" onClick={onOpenLog}
              className="w-44 shrink-0 snap-start rounded-2xl bg-card p-4 text-left shadow-sm ring-1 ring-line-subtle">
              <div className="mb-3 flex items-center justify-between">
                <span className="grid size-7 place-items-center rounded-xl bg-fill text-label-2">
                  <Icon name="clock" className="size-3.5" />
                </span>
                <span className="text-xs font-medium text-label-3">{entry.time}</span>
              </div>
              <p className="truncate text-sm font-semibold">{entry.device}</p>
              <p className="mt-0.5 line-clamp-2 min-h-8 text-xs text-label-2">{entry.action}</p>
              <p className="mt-2 text-xs text-label-3">{entry.user}</p>
            </button>
          ))}
        </div>
      </section>

      {pendingDelete && (
        <ConfirmDialog
          title={`Delete ${pendingDelete.name}?`}
          message="This removes the device for everyone in the home. You can add it again later by scanning its code."
          confirmLabel="Delete device"
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => { onDeleteDevice(pendingDelete.id); setPendingDelete(null); }} />
      )}
    </>
  );
}

// Foxit-style pager: First, Previous, [page number input] / total, Next, Last.
function PagerGlyph({ kind }: { kind: "first" | "prev" | "next" | "last" }) {
  const paths = {
    first: <><path d="M7 5v14" /><path d="M17 6l-6 6 6 6" /></>,
    prev: <path d="M15 6l-6 6 6 6" />,
    next: <path d="M9 6l6 6-6 6" />,
    last: <><path d="M17 5v14" /><path d="M7 6l6 6-6 6" /></>,
  };
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" className="size-5">
      {paths[kind]}
    </svg>
  );
}

function LogPager({ current, pageCount, onChange }: { current: number; pageCount: number; onChange: (page: number) => void }) {
  const [draft, setDraft] = useState(String(current));
  useEffect(() => { setDraft(String(current)); }, [current]);

  const commit = () => {
    const n = parseInt(draft, 10);
    if (Number.isNaN(n)) { setDraft(String(current)); return; }
    const next = Math.min(pageCount, Math.max(1, n));
    setDraft(String(next));
    onChange(next);
  };

  const btn = "grid size-11 max-[359px]:size-10 shrink-0 place-items-center rounded-full bg-card text-label ring-1 ring-line transition disabled:opacity-40";
  const atStart = current <= 1;
  const atEnd = current >= pageCount;

  return (
    <nav aria-label="Log pages" className="flex items-center justify-center gap-1 px-3 pb-[max(2rem,env(safe-area-inset-bottom))] pt-2 min-[360px]:gap-1.5">
      <button type="button" onClick={() => onChange(1)} disabled={atStart} aria-label="First page" className={btn}>
        <PagerGlyph kind="first" />
      </button>
      <button type="button" onClick={() => onChange(current - 1)} disabled={atStart} aria-label="Previous page" className={btn}>
        <PagerGlyph kind="prev" />
      </button>

      <div className="flex items-center gap-1 px-0.5 text-sm font-semibold text-label-2 min-[360px]:gap-1.5 min-[360px]:px-1">
        <input type="text" inputMode="numeric" pattern="[0-9]*" value={draft}
          aria-label={`Page number, ${pageCount} pages in total`}
          onChange={(e) => setDraft(e.target.value.replace(/\D/g, "").slice(0, String(pageCount).length + 1))}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === "Enter") { commit(); e.currentTarget.blur(); } }}
          className="h-11 w-12 rounded-xl border border-line text-center min-[360px]:w-14 text-base font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-500" />
        <span className="tabular-nums" aria-hidden="true">/ {pageCount}</span>
      </div>

      <button type="button" onClick={() => onChange(current + 1)} disabled={atEnd} aria-label="Next page" className={btn}>
        <PagerGlyph kind="next" />
      </button>
      <button type="button" onClick={() => onChange(pageCount)} disabled={atEnd} aria-label="Last page" className={btn}>
        <PagerGlyph kind="last" />
      </button>
    </nav>
  );
}

// ─── Activity log page ────────────────────────────────────────────────────────

const LOG_PAGE_SIZE = 3;

function ActivityLogPage({ log, onClose }: { log: LogEntry[]; onClose: () => void }) {
  const users = ["All", ...Array.from(new Set(log.map((l) => l.user)))];
  const [filter, setFilter] = useState("All");
  const [page, setPage] = useState(1);
  const filtered = filter === "All" ? log : log.filter((l) => l.user === filter);
  const pageCount = Math.max(1, Math.ceil(filtered.length / LOG_PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const rows = filtered.slice((current - 1) * LOG_PAGE_SIZE, current * LOG_PAGE_SIZE);

  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-canvas">
      <div className="flex items-center gap-3 px-5 pt-6 pb-3">
        <button onClick={onClose} aria-label="Back" className="relative hit-44 grid size-9 place-items-center rounded-full bg-card shadow-sm ring-1 ring-line">
          <Icon name="arrow" className="size-4 rotate-180" />
        </button>
        <div>
          <p className="text-lg font-bold tracking-tight">Activity log</p>
          <p className="text-xs text-label-2">{filtered.length} events · page {current} of {pageCount}</p>
        </div>
      </div>
      <div className="flex gap-2 overflow-x-auto px-5 pb-3 [scrollbar-width:none]">
        {users.map((u) => (
          <button key={u} onClick={() => { setFilter(u); setPage(1); }}
            className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold transition ${filter === u ? "bg-indigo-600 text-white" : "bg-card text-label-2 ring-1 ring-line"}`}>
            {u}
          </button>
        ))}
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto px-5 pb-4">
        {rows.map((entry) => (
          <div key={entry.id} className="flex items-center gap-3 rounded-2xl bg-card p-3 shadow-sm ring-1 ring-line-subtle">
            <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-fill text-label-2">
              <Icon name="clock" className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{entry.device}</p>
              <p className="text-xs text-label-2">{entry.action}</p>
            </div>
            <div className="shrink-0 text-right">
              <p className="text-xs font-medium text-label-3">{entry.time}</p>
              <p className="text-xs text-label-3">{entry.user}</p>
            </div>
          </div>
        ))}
        {rows.length === 0 && <p className="pt-10 text-center text-sm text-label-3">No activity yet.</p>}
      </div>
      <LogPager current={current} pageCount={pageCount} onChange={setPage} />
    </div>
  );
}

// ─── Settings tab ─────────────────────────────────────────────────────────────

function SettingsTab({
  currentUser, devices, members, setMembers, onLogout, demoMode,
}: {
  currentUser: Account; devices: Device[]; members: Member[];
  setMembers: (m: Member[]) => void; onLogout: () => void;
  demoMode: boolean;
}) {
  const [showAddMember, setShowAddMember] = useState(false);
  const [newName, setNewName] = useState("");
  const [newUsername, setNewUsername] = useState("");
  const [newAccess, setNewAccess] = useState<string[]>([]);
  const [bioEnabled, setBioEnabled] = useState(true);

  const toggleMemberAccess = (memberId: string, deviceId: string) => {
    const updated = members.map((m) => {
      if (m.id !== memberId) return m;
      const has = m.access.includes(deviceId);
      return { ...m, access: has ? m.access.filter((a) => a !== deviceId) : [...m.access, deviceId] };
    });
    const member = updated.find((m) => m.id === memberId);
    setMembers(updated);
    if (member && !demoMode) {
      supabase.from("members").update({ access: member.access }).eq("id", memberId).then(({ error }) => {
        if (error) console.warn("member access update failed", error.message);
      });
    }
  };

  const removeMember = (id: string) => {
    setMembers(members.filter((m) => m.id !== id));
    if (!demoMode) {
      supabase.from("members").delete().eq("id", id).then(({ error }) => {
        if (error) console.warn("member delete failed", error.message);
      });
    }
  };

  const addMember = () => {
    if (!newName || !newUsername) return;
    const member = { id: `m${Date.now()}`, name: newName, username: newUsername, access: newAccess };
    setMembers([...members, member]);
    if (!demoMode) {
      supabase.from("members").insert({
        id: member.id,
        name: member.name,
        username: member.username,
        access: member.access,
      }).then(({ error }) => {
        if (error) console.warn("member insert failed", error.message);
      });
    }
    setNewName(""); setNewUsername(""); setNewAccess([]);
    setShowAddMember(false);
  };

  return (
    <>
      {showAddMember && (
        <div className="absolute inset-x-0 bottom-0 z-40 rounded-t-3xl bg-card pb-8 shadow-2xl">
          <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-line-subtle">
            <p className="font-bold">Add member</p>
            <button type="button" onClick={() => setShowAddMember(false)} aria-label="Close"
              className="relative hit-44 grid size-8 place-items-center rounded-full bg-fill text-label-2">
              <Icon name="close" className="size-4" />
            </button>
          </div>
          <div className="space-y-4 px-6 pt-5">
            {[{ label: "Name", value: newName, setter: setNewName, placeholder: "Mai Nguyen" },
              { label: "Username", value: newUsername, setter: setNewUsername, placeholder: "mai" }].map((f) => (
              <div key={f.label}>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-label-2">{f.label}</label>
                <input value={f.value} onChange={(e) => f.setter(e.target.value)} placeholder={f.placeholder}
                  className="w-full rounded-2xl border border-line px-4 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-indigo-500" />
              </div>
            ))}
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-label-2">Device access</p>
              <div className="space-y-2">
                {devices.map((d) => (
                  <label key={d.id} className="flex items-center gap-3 cursor-pointer">
                    <input type="checkbox" checked={newAccess.includes(d.id)}
                      onChange={() => setNewAccess(newAccess.includes(d.id) ? newAccess.filter((a) => a !== d.id) : [...newAccess, d.id])}
                      className="accent-indigo-600" />
                    <span className="text-sm font-medium">{d.name}</span>
                  </label>
                ))}
              </div>
            </div>
            <button onClick={addMember} disabled={!newName || !newUsername}
              className="w-full rounded-2xl bg-ink py-3 text-sm font-semibold text-on-ink disabled:opacity-40">
              Add member
            </button>
          </div>
        </div>
      )}

      <div className="px-5 pt-7">
        <p className="font-display text-xl font-bold tracking-tight">Settings</p>
      </div>

      <section className="mx-5 mt-5 rounded-3xl bg-indigo-600 p-5 text-white">
        <div className="flex items-center gap-4">
          <span className="grid size-14 place-items-center rounded-full bg-white/20 text-white">
            <Icon name="profile" className="size-7" />
          </span>
          <div>
            <p className="font-bold text-lg">{currentUser.name}</p>
            <p className="text-sm text-indigo-200">@{currentUser.username}</p>
            <span className="mt-1 inline-block rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-semibold capitalize">
              {currentUser.role}
            </span>
          </div>
        </div>
      </section>

      {currentUser.role === "admin" && (
        <section className="mt-6 px-5">
          <div className="mb-4 flex items-end justify-between">
            <div>
              <div className="flex items-center gap-2">
                <Icon name="users" className="size-5 text-label-2" />
                <p className="font-bold">Manage Members</p>
              </div>
              <p className="mt-1 text-xs text-label-2">
                {members.length} {members.length === 1 ? "member" : "members"} · Device-level access
              </p>
            </div>
            <button onClick={() => setShowAddMember(true)}
              className="flex items-center gap-1.5 min-h-11 rounded-full bg-ink px-3 py-1.5 text-xs font-semibold text-on-ink">
              <Icon name="userPlus" className="size-3.5" />
              Add
            </button>
          </div>

          <div className="space-y-3">
            {members.length === 0 && (
              <div className="rounded-2xl border border-dashed border-line bg-card p-5 text-center">
                <span className="mx-auto mb-2 grid size-10 place-items-center rounded-full bg-fill text-label-3">
                  <Icon name="users" className="size-5" />
                </span>
                <p className="text-sm font-semibold text-label">No members yet</p>
                <p className="mt-1 text-xs text-label-2">Add a member and choose the devices they can control.</p>
              </div>
            )}
            {members.map((member) => (
              <div key={member.id} className="rounded-2xl bg-card p-4 shadow-sm ring-1 ring-line-subtle">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <span className="grid size-9 place-items-center rounded-full bg-fill text-label-2">
                      <Icon name="profile" className="size-5" />
                    </span>
                    <div>
                      <p className="text-sm font-bold">{member.name}</p>
                      <p className="text-xs text-label-2">@{member.username}</p>
                    </div>
                  </div>
                  <button onClick={() => removeMember(member.id)} aria-label={`Remove ${member.name}`}
                    className="relative hit-44 grid size-8 place-items-center rounded-full bg-red-50 text-red-500 transition hover:bg-red-100">
                    <Icon name="trash" className="size-4" />
                  </button>
                </div>
                <div className="mt-3 border-t border-line-subtle pt-3">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-xs font-semibold text-label-2">Device access</p>
                    <p className="text-xs text-label-3">{member.access.length}/{devices.length} enabled</p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {devices.map((d) => (
                      <button key={d.id} onClick={() => toggleMemberAccess(member.id, d.id)}
                        aria-pressed={member.access.includes(d.id)}
                        className={`rounded-full px-2.5 py-1 text-xs font-semibold transition
                          ${member.access.includes(d.id) ? "bg-indigo-100 text-indigo-700" : "bg-fill text-label-2"}`}>
                        {d.name}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="mt-6 px-5">
        <div className="flex items-center gap-2 mb-4">
          <Icon name="shield" className="size-5 text-label-2" />
          <p className="font-bold">Security</p>
        </div>
        <div className="rounded-2xl bg-card p-4 shadow-sm ring-1 ring-line-subtle">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <span className="grid size-9 place-items-center rounded-xl bg-indigo-50 text-accent">
                <Icon name="fingerprint" className="size-5" />
              </span>
              <div>
                <p className="text-sm font-bold">Biometric login</p>
                <p className="text-xs text-label-2">Fingerprint </p>
              </div>
            </div>
            <Switch checked={bioEnabled} onChange={() => setBioEnabled(!bioEnabled)} label="Biometric login" />
          </div>
        </div>
      </section>

      <section className="mt-6 px-5 pb-6">
        <button onClick={onLogout}
          className="flex w-full items-center justify-center gap-2 rounded-2xl bg-red-50 py-3.5 text-sm font-semibold text-red-600 ring-1 ring-red-200 transition active:scale-95">
          Sign Out
        </button>
      </section>
    </>
  );
}

// ─── App ──────────────────────────────────────────────────────────────────────

export default function App() {
  const [view, setView] = useState<AppView>("login");
  const [sessionUser, setSessionUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<Account | null>(null);
  const [isDemoSession, setIsDemoSession] = useState(false);
  const [fingerprintLoginOpen, setFingerprintLoginOpen] = useState(false);
  const [activeNav, setActiveNav] = useState<"Home" | "Scenes" | "Devices" | "Settings">("Home");

  const [devices, setDevices] = useState<Device[]>(INIT_DEVICES);
  const [activeRoom, setActiveRoom] = useState("Living room");
  const [sceneActive, setSceneActive] = useState(false);
  const [detailDevice, setDetailDevice] = useState<Device | null>(null);
  const [showCamera, setShowCamera] = useState(false);
  const [showLog, setShowLog] = useState(false);

  const [schedules, setSchedules] = useState<Schedule[]>(INIT_SCHEDULES);
  const [scenes, setScenes] = useState<Scene[]>(INIT_SCENES);
  const [rules, setRules] = useState<AutoRule[]>(INIT_RULES);

  const logSeq = useRef(0);
  const alertSeq = useRef(0);
  const [log, setLog] = useState<LogEntry[]>(INIT_LOG);
  const [alerts, setAlerts] = useState<Alert[]>(INIT_ALERTS);
  const [members, setMembers] = useState<Member[]>(INIT_MEMBERS);
  const [membersLoaded, setMembersLoaded] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);

  const [bioAction, setBioAction] = useState<{ label: string; cb: () => void } | null>(null);
  const [showAddDevice, setShowAddDevice] = useState(false);
  // Shown when a command could not be delivered; stays until dismissed (no timed auto-dismiss).
  const [notice, setNotice] = useState<string | null>(null);

  // ── MQTT (YoloHome2 board) ────────────────────────────────────────────────
  const mqttEnabled = view === "main" && !!currentUser && !isDemoSession;
  const mqtt = useMqtt(mqttEnabled);
  const { status: mqttStatus, sensorData } = mqtt;
  // Servo opens for 2 s then closes by itself, so show "locked" again shortly after
  const openDoorAndRelock = () => {
    const sent = mqtt.openDoor();
    if (sent) window.setTimeout(() => updateDevice("door", { active: true, detail: "Đã khóa" }), 3500);
    return sent;
  };
  useSensorData(sensorData, mqttEnabled && mqttStatus === "connected");
  // Firmware publishes V1-V3 every 30 s; treat the board as offline after 90 s of silence
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!mqttEnabled) return;
    const id = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, [mqttEnabled]);

  // Overlay live MQTT state on the device list (display only, nothing written to Supabase)
  const liveDevices = useMemo(() => devices.map((d) => {
    if (!MQTT_DEVICE_IDS.includes(d.id)) return d;
    const connected = mqttStatus === "connected";
    if (d.id !== "yolo-sensor") return { ...d, online: connected };
    const hasData = connected && sensorData.updatedAt !== null && now - sensorData.updatedAt < 90_000;
    const parts = [
      sensorData.temperature !== null ? `${sensorData.temperature}°C` : null,
      sensorData.humidity !== null ? `${sensorData.humidity}%` : null,
      sensorData.lightLevel !== null ? `${sensorData.lightLevel}% sáng` : null,
    ].filter(Boolean);
    return {
      ...d,
      online: hasData,
      active: hasData,
      sensorTemperature: sensorData.temperature ?? undefined,
      lightLevel: sensorData.lightLevel ?? undefined,
      detail: hasData ? parts.join(" · ") : connected ? "Đang chờ dữ liệu từ board (30 giây/lần)…" : "Chờ kết nối MQTT…",
    };
  }), [devices, mqttStatus, sensorData, now]);

  const canControlDevice = (deviceId: string) => {
    if (currentUser?.role === "admin") return true;
    if (!currentUser || !membersLoaded) return false;
    const username = currentUser.username.trim().toLowerCase();
    return members.some((member) =>
      member.username.trim().toLowerCase() === username && member.access.includes(deviceId)
    );
  };
  const availableDevices = currentUser?.role === "admin"
    ? liveDevices
    : liveDevices.filter((device) => canControlDevice(device.id));

  const loadData = async () => {
    const [dev, lg, schedulesResult, scenesResult, rulesResult, membersResult, alertsResult, nt] = await Promise.all([
      supabase.from("devices").select("*").order("created_at"),
      supabase.from("activity_log").select("*").order("created_at", { ascending: false }).limit(200),
      supabase.from("schedules").select("*").order("created_at"),
      supabase.from("scenes").select("*").order("created_at"),
      supabase.from("automation_rules").select("*").order("created_at"),
      supabase.from("members").select("*").order("created_at").order("id"),
      supabase.from("alerts").select("*").order("created_at", { ascending: false }),
      supabase.from("notifications").select("*").is("dismissed_at", null).order("created_at", { ascending: false }).limit(50),
    ]);
    if (nt.error) console.warn("Could not load notifications (did you run supabase/notifications.sql?)", nt.error.message);
    else setNotifications((nt.data as NotificationRow[]).map(rowToNotification));
    if (dev.error) console.warn("Could not load devices (did you run supabase/schema.sql?)", dev.error.message);
    else setDevices((dev.data as DeviceRow[]).map(rowToDevice) as Device[]);
    if (lg.error) console.warn("Could not load activity log", lg.error.message);
    else setLog((lg.data as LogRow[]).map(rowToLog));
    if (!schedulesResult.error && schedulesResult.data && schedulesResult.data.length > 0) {
      setSchedules(schedulesResult.data.map((row) => ({
        id: row.id,
        deviceId: row.device_id,
        deviceName: row.device_name,
        action: row.action as "on" | "off",
        time: row.time,
        days: row.days as string[],
        enabled: row.enabled,
      })));
    }
    if (!scenesResult.error && scenesResult.data && scenesResult.data.length > 0) {
      setScenes(scenesResult.data.map((row) => ({
        id: row.id,
        name: row.name,
        desc: row.description,
        icon: row.icon as IconName,
        color: row.color,
        active: row.active,
      })));
    }
    if (!rulesResult.error && rulesResult.data && rulesResult.data.length > 0) {
      setRules(rulesResult.data.map((row) => ({
        id: row.id,
        condition: row.condition,
        action: row.action,
        enabled: row.enabled,
      })));
    }
    if (!membersResult.error && membersResult.data) {
      setMembers(membersResult.data.map((row) => ({
        id: row.id,
        name: row.name,
        username: row.username,
        access: row.access as string[],
      })));
      setMembersLoaded(true);
    } else if (membersResult.error) {
      console.warn("Could not load member device access", membersResult.error.message);
    }
    if (!alertsResult.error && alertsResult.data) {
      setAlerts(alertsResult.data.map((row) => ({
        id: row.id,
        level: row.level as "warning" | "critical",
        title: row.title,
        detail: row.detail,
        time: row.time,
        read: row.read,
      })));
    }
  };

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setSessionUser(session?.user ?? null);
      setAuthReady(true);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!authReady) return;
    if (!sessionUser) {
      setIsDemoSession(false);
      setCurrentUser(null);
      setMembersLoaded(false);
      setNotifications([]); setNotifOpen(false);
      setView("login");
      return;
    }
    setMembersLoaded(false);
    let cancelled = false;
    const channel = supabase
      .channel("smart-home")
      .on("postgres_changes", { event: "*", schema: "public", table: "devices" }, (payload) => {
        if (payload.eventType === "DELETE") {
          const id = (payload.old as { id: string }).id;
          setDevices((prev) => prev.filter((d) => d.id !== id));
        } else {
          const d = rowToDevice(payload.new as DeviceRow) as Device;
          setDevices((prev) => prev.some((x) => x.id === d.id) ? prev.map((x) => x.id === d.id ? d : x) : [...prev, d]);
        }
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `recipient_id=eq.${sessionUser.id}` }, (payload) => {
        const n = rowToNotification(payload.new as NotificationRow);
        setNotifications((prev) => prev.some((x) => x.id === n.id) ? prev : [n, ...prev]);
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "notifications", filter: `recipient_id=eq.${sessionUser.id}` }, (payload) => {
        const row = payload.new as NotificationRow;
        setNotifications((prev) => {
          if (row.dismissed_at) return prev.filter((x) => x.id !== row.id);
          const n = rowToNotification(row);
          const next = prev.some((x) => x.id === n.id) ? prev.map((x) => (x.id === n.id ? n : x)) : [n, ...prev];
          return next.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        });
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "activity_log" }, (payload) => {
        const entry = rowToLog(payload.new as LogRow);
        setLog((prev) => prev.some((l) => l.id === entry.id) ? prev : [entry, ...prev]);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "schedules" }, () => {
        void loadData();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "scenes" }, () => {
        void loadData();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "automation_rules" }, () => {
        void loadData();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "members" }, () => {
        void loadData();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "alerts" }, () => {
        void loadData();
      })
      .subscribe();

    (async () => {
      const profile = await fetchProfile(sessionUser.id);
      if (cancelled) return;
      const meta = sessionUser.user_metadata as { name?: string; username?: string };
      setCurrentUser(profile ?? {
        username: meta.username ?? "user", name: meta.name ?? meta.username ?? "User", role: "member",
      });
      setView("main");
      await loadData();
    })();

    return () => { cancelled = true; supabase.removeChannel(channel); };
  }, [authReady, sessionUser?.id]);

  useEffect(() => {
    if (detailDevice && currentUser && !canControlDevice(detailDevice.id)) {
      setDetailDevice(null);
    }
  }, [detailDevice, currentUser, members, membersLoaded]);

  const addLog = (device: string, action: string, user: string) => {
    const created_at = new Date().toISOString();
    const id = crypto.randomUUID();
    setLog((prev) => [rowToLog({ id, created_at, device, action, user_name: user }), ...prev]);
    if (isDemoSession) return;
    supabase.from("activity_log").insert({ id, created_at, device, action, user_name: user }).then(({ error }) => {
      if (error) console.warn("activity_log insert failed", error.message);
    });
  };

  const toggleDevice = (id: string) => {
    if (!canControlDevice(id)) {
      setNotice("Bạn chưa được cấp quyền điều khiển thiết bị này.");
      return;
    }
    const d = devices.find((dev) => dev.id === id);
    if (!d) return;
    const next = !d.active;
    const user = currentUser?.name ?? "System";

    // Door: unlocking = servo open (V14), requires biometric like the detail screen
    if (id === "door" && !next) {
      openBiometric("Mở cửa bằng vân tay", () => {
        const sent = openDoorAndRelock();
        if (!sent) {
          addLog("Cửa trước", "Mở cửa: MQTT chưa kết nối, lệnh chưa gửi", user);
          setNotice("Can’t reach YoloHome, so the door was not opened. Check the connection and try again.");
          return;
        }
        setNotice(null);
        updateDevice("door", { active: false, detail: "Đang mở… (servo)" });
        addLog("Cửa trước", "Mở cửa (sinh trắc học + MQTT V14)", user);
      });
      return;
    }

    let sent = true;
    if (id === "lights") sent = mqtt.setLed(next);
    if (id === "purifier") sent = mqtt.setFanSpeed(next ? FAN_SPEED_BY_MODE[d.mode ?? "auto"] ?? 50 : 0);

    if (!sent) {
      // Don't show a state the device never reached.
      addLog(d.name, `${next ? "Turn on" : "Turn off"} not sent (MQTT offline, lệnh chưa gửi)`, user);
      setNotice(`Can’t reach YoloHome, so ${d.name} was not turned ${next ? "on" : "off"}. Check the connection and try again.`);
      return;
    }
    setNotice(null);
    addLog(d.name, next ? "Turned on" : "Turned off", user);
    updateDevice(id, { active: next });
  };

  const updateDevice = (id: string, patch: Partial<Device>) => {
    if (!canControlDevice(id)) {
      setNotice("Bạn chưa được cấp quyền điều khiển thiết bị này.");
      return;
    }
    setDevices((prev) => prev.map((d) => d.id === id ? { ...d, ...patch } : d));
    if (isDemoSession) return;
    const { id: _ignored, ...fields } = patch;
    supabase.from("devices").update(deviceToRow(fields)).eq("id", id).then(({ error }) => {
      if (error) { console.warn("device update failed", error.message); loadData(); }
    });
  };

  const addDevice = (d: Device) => {
    setDevices((prev) => [...prev, d]);
    if (isDemoSession) return;
    supabase.from("devices").insert(deviceToRow(d)).then(({ error }) => {
      if (error) { console.warn("device insert failed", error.message); loadData(); }
    });
  };

  const simulateSensorMotion = (sensor: Device) => {
    const now = new Date();
    const time = now.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
    const alert: Alert = {
      id: `a${Date.now()}-${alertSeq.current++}`,
      level: "warning",
      title: "Motion detected",
      detail: `${sensor.name} in ${sensor.room}`,
      time,
      read: false,
    };
    setAlerts((prev) => [alert, ...prev]);
    if (!isDemoSession) {
      supabase.from("alerts").insert({
        id: alert.id,
        level: alert.level,
        title: alert.title,
        detail: alert.detail,
        time: alert.time,
        read: alert.read,
      }).then(({ error }) => {
        if (error) console.warn("alert insert failed", error.message);
      });
    }
    addLog(sensor.name, "Motion detected (simulated)", "Sensor");
    updateDevice(sensor.id, { active: true, online: true, detail: "Motion detected · Just now" });

    const motionRule = rules.find((rule) => rule.id === "r3" && rule.enabled);
    if (motionRule && now.getHours() >= 22) {
      updateDevice("door", { active: true, detail: "Locked by automation · Just now" });
      addLog("Automation", motionRule.action, "System");
    }
  };

  const applySensorReadings = (sensor: Device, temperature: number, lightLevel: number) => {
    addLog(sensor.name, `Reading: ${temperature}°C · ${lightLevel} lux`, "Sensor");

    const temperatureRule = rules.find((rule) => rule.id === "r1" && rule.enabled);
    if (temperatureRule && temperature > 28) {
      updateDevice("climate", {
        active: true,
        online: true,
        temperature: 22,
        mode: "cool",
        detail: "22° · Cooling",
      });
      addLog("Automation", temperatureRule.action, "System");
    }

    const lightRule = rules.find((rule) => rule.id === "r2" && rule.enabled);
    if (lightRule && lightLevel < 50) {
      updateDevice("lights", {
        active: true,
        online: true,
        brightness: 60,
        detail: "4 bulbs · 60%",
      });
      addLog("Automation", lightRule.action, "System");
    }
  };

  const deleteDevice = (id: string) => {
    const d = devices.find((dev) => dev.id === id);
    if (d) addLog(d.name, "Device removed", currentUser?.name ?? "System");
    setDevices((prev) => prev.filter((d) => d.id !== id));
    if (isDemoSession) return;
    supabase.from("devices").delete().eq("id", id).then(({ error }) => {
      if (error) { console.warn("device delete failed", error.message); loadData(); }
    });
  };

  const dismissAlert = (id: string) => {
    setAlerts((prev) => prev.map((a) => a.id === id ? { ...a, read: true } : a));
    if (isDemoSession) return;
    supabase.from("alerts").update({ read: true }).eq("id", id).then(({ error }) => {
      if (error) console.warn("alert dismiss failed", error.message);
    });
  };

  const markNotificationsRead = (ids: string[]) => {
    if (ids.length === 0) return;
    setNotifications((prev) => prev.map((n) => (ids.includes(n.id) ? { ...n, read: true } : n)));
    if (isDemoSession) return;
    supabase.from("notifications").update({ read_at: new Date().toISOString() }).in("id", ids)
      .then(({ error }) => { if (error) console.warn("Could not mark notifications read", error.message); });
  };

  const closeNotifications = () => {
    setNotifOpen(false);
    markNotificationsRead(notifications.filter((n) => !n.read).map((n) => n.id));
  };

  // "Delete" hides the notification for this person; the row is kept in the database (dismissed_at).
  const dismissNotification = (id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
    if (isDemoSession) return;
    supabase.from("notifications").update({ dismissed_at: new Date().toISOString() }).eq("id", id)
      .then(({ error }) => {
        if (error) { console.warn("Could not dismiss notification", error.message); loadData(); }
      });
  };

  const openNotification = (n: AppNotification) => {
    closeNotifications();
    setActiveNav(n.kind === "member_joined" && currentUser?.role === "admin" ? "Settings" : "Devices");
  };

  const handleLogout = () => {
    if (isDemoSession) {
      setIsDemoSession(false);
      setCurrentUser(null);
      setMembersLoaded(false);
      setView("login");
      setActiveNav("Home");
      return;
    }
    supabase.auth.signOut();
    setActiveNav("Home");
  };

  const startDemoSession = (account: Account) => {
    setDevices(INIT_DEVICES);
    setSchedules(INIT_SCHEDULES);
    setScenes(INIT_SCENES);
    setRules(INIT_RULES);
    setLog(INIT_LOG);
    setAlerts(INIT_ALERTS);
    setMembers(INIT_MEMBERS);
    setMembersLoaded(true);
    setNotifications([]);
    setNotifOpen(false);
    setActiveNav("Home");
    setIsDemoSession(true);
    setCurrentUser(account);
    setView("main");
    setFingerprintLoginOpen(false);
  };

  const openBiometric = (label: string, cb: () => void) => setBioAction({ label, cb });

  // Escape closes the top-most layer
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (notifOpen) closeNotifications();
      else if (bioAction) setBioAction(null);
      else if (detailDevice) setDetailDevice(null);
      else if (showAddDevice) setShowAddDevice(false);
      else if (showLog) setShowLog(false);
      else if (showCamera) setShowCamera(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [notifOpen, notifications, bioAction, detailDevice, showAddDevice, showLog, showCamera]);

  const navItems = [
    { label: "Home" as const, icon: "home" as IconName },
    { label: "Scenes" as const, icon: "moon" as IconName },
    { label: "Devices" as const, icon: "wifi" as IconName },
    { label: "Settings" as const, icon: "settings" as IconName },
  ].filter((item) => item.label !== "Scenes" || currentUser?.role === "admin");

  return (
    <main className="h-dvh bg-backdrop text-label sm:flex sm:items-center sm:justify-center sm:p-6">
      <div className="relative mx-auto h-full w-full max-w-md overflow-hidden bg-canvas shadow-2xl sm:rounded-4xl sm:border-8 sm:border-slate-900">

        {fingerprintLoginOpen && (
          <FingerprintLoginModal onMatch={startDemoSession} onClose={() => setFingerprintLoginOpen(false)} />
        )}

        {bioAction && (
          <BiometricModal label={bioAction.label}
            onSuccess={() => { bioAction.cb(); setBioAction(null); }}
            onClose={() => setBioAction(null)} />
        )}

        {!authReady && (
          <div className="grid h-full place-items-center text-sm font-semibold text-label-3">Loading…</div>
        )}

        {authReady && view === "login" && (
          <LoginScreen onLogin={signIn} onRegister={() => setView("register")}
            onBiometric={() => setFingerprintLoginOpen(true)} />
        )}

        {authReady && view === "register" && (
          <RegisterScreen onRegister={signUp} onBack={() => setView("login")} />
        )}

        {view === "main" && currentUser && (
          <>
            <div className="h-full overflow-y-auto pt-[env(safe-area-inset-top)] pb-[calc(7rem+env(safe-area-inset-bottom))]">
              {isDemoSession && (
                <div role="status" className="mx-4 mt-4 rounded-xl bg-amber-50 px-3 py-2 text-center text-xs font-semibold text-amber-800 ring-1 ring-amber-200">
                  Chế độ demo vân tay · không xác thực Supabase, không điều khiển thiết bị
                </div>
              )}
              {activeNav === "Home" && (
                <HomeTab currentUser={currentUser} devices={availableDevices} activeRoom={activeRoom}
                  setActiveRoom={setActiveRoom} sceneActive={sceneActive} setSceneActive={setSceneActive}
                  notificationCount={notifications.filter((n) => !n.read).length}
                  onOpenNotifications={() => setNotifOpen(true)}
                  onToggle={toggleDevice} onOpenDetail={setDetailDevice}
                  sensorData={sensorData} mqttStatus={mqttStatus} />
              )}
              {activeNav === "Scenes" && currentUser.role === "admin" && (
                <ScenesTab scenes={scenes} setScenes={setScenes} schedules={schedules}
                  setSchedules={setSchedules} rules={rules} setRules={setRules}
                  devices={availableDevices} addLog={addLog} userName={currentUser.name}
                  demoMode={isDemoSession} />
              )}
              {activeNav === "Devices" && (
                <DevicesTab devices={availableDevices} alerts={alerts} log={log}
                  isAdmin={currentUser.role === "admin"}
                  onToggle={toggleDevice} onOpenDetail={setDetailDevice} onOpenCamera={() => setShowCamera(true)} onOpenLog={() => setShowLog(true)}
                  onAddDevice={() => setShowAddDevice(true)}
                  onDeleteDevice={deleteDevice} onDismissAlert={dismissAlert} />
              )}
              {activeNav === "Settings" && (
                <SettingsTab currentUser={currentUser} devices={liveDevices}
                  members={members} setMembers={setMembers} onLogout={handleLogout}
                  demoMode={isDemoSession} />
              )}
            </div>

            {notifOpen && (
              <NotificationPanel notifications={notifications} onClose={closeNotifications}
                onDismiss={dismissNotification} onOpenItem={openNotification} />
            )}

            {detailDevice && canControlDevice(detailDevice.id) && (
              <div className="absolute inset-0 z-30 bg-black/20" onClick={() => setDetailDevice(null)}>
                <div role="dialog" aria-modal="true" aria-label={`${detailDevice.name} details`} onClick={(e) => e.stopPropagation()}>
                  <DeviceDetailModal device={detailDevice} onClose={() => setDetailDevice(null)}
                    onUpdate={updateDevice}
                    onBiometric={(label, action) => {
                      if (canControlDevice(detailDevice.id)) openBiometric(label, action);
                    }}
                    onSensorMotion={(sensor) => {
                      if (canControlDevice(sensor.id)) simulateSensorMotion(sensor);
                    }}
                    onSensorReadings={(sensor, temperature, lightLevel) => {
                      if (canControlDevice(sensor.id)) applySensorReadings(sensor, temperature, lightLevel);
                    }}
                    addLog={addLog} userName={currentUser.name}
                    onMqttLed={(on) => {
                      if (canControlDevice(detailDevice.id)) mqtt.setLed(on);
                    }}
                    onMqttLedColor={(color) => {
                      if (canControlDevice(detailDevice.id)) mqtt.setLedColor(color);
                    }}
                    onMqttFanSpeed={(speed) => {
                      if (canControlDevice(detailDevice.id)) mqtt.setFanSpeed(speed);
                    }}
                    onMqttDoorOpen={() => {
                      if (canControlDevice("door")) openDoorAndRelock();
                    }}
                    mqttConnected={mqttStatus === "connected"} />
                </div>
              </div>
            )}

            {showLog && <ActivityLogPage log={log} onClose={() => setShowLog(false)} />}
            {showCamera && <CameraViewer onClose={() => setShowCamera(false)} />}

            {showAddDevice && (
              <div className="absolute inset-0 z-30 bg-black/20" onClick={() => setShowAddDevice(false)}>
                <div role="dialog" aria-modal="true" aria-label="Add device" onClick={(e) => e.stopPropagation()}>
                  <AddDeviceModal
                    existingSerials={devices.flatMap((d) => (d.serial ? [d.serial] : []))}
                    onSave={(d) => {
                      addDevice(d);
                      addLog(d.name, "Device added", currentUser.name);
                    }}
                    onClose={() => setShowAddDevice(false)} />
                </div>
              </div>
            )}

            {notice && (
              <div role="alert"
                className="absolute inset-x-4 bottom-[calc(max(1rem,env(safe-area-inset-bottom))+5.25rem)] z-20 flex items-start gap-3 rounded-2xl bg-card p-4 text-sm shadow-lg ring-1 ring-amber-200">
                <Icon name="warning" className="mt-0.5 size-5 shrink-0 text-amber-700" />
                <p className="flex-1 font-medium">{notice}</p>
                <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss"
                  className="relative hit-44 grid size-8 shrink-0 place-items-center rounded-full bg-fill text-label-2">
                  <Icon name="close" className="size-4" />
                </button>
              </div>
            )}

            <nav aria-label="Primary navigation"
              className="absolute inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] flex items-center justify-around rounded-3xl bg-card/95 px-3 py-2 shadow-xl shadow-black/10 ring-1 ring-line backdrop-blur">
              {navItems.map((item) => (
                <button key={item.label} type="button" onClick={() => { setActiveNav(item.label); setNotice(null); }}
                  aria-current={activeNav === item.label ? "page" : undefined}
                  className={`flex min-h-12 min-w-16 flex-col items-center justify-center gap-1 rounded-2xl px-2 text-xs font-semibold transition
                    ${activeNav === item.label ? "bg-fill text-accent" : "text-label-2 hover:text-label"}`}>
                  <Icon name={item.icon} className="size-5" />
                  {item.label}
                </button>
              ))}
            </nav>
          </>
        )}
      </div>
    </main>
  );
}