import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { User } from "@supabase/supabase-js";
import {
  supabase, signIn, signUp, fetchProfile, rowToDevice, deviceToRow, rowToLog,
  type DeviceRow, type LogRow,
} from "./lib/supabase";
import { verifyFingerprint, type BioFailure, type BioOwner } from "./lib/biometric";
import { SAMPLES } from "./mocks/fingerprints";
import { CATEGORIES, searchProducts, type CatalogKind } from "./data/deviceCatalog";
import { useMqtt, type SensorData, type MqttStatus } from "./hooks/useMqtt";
import { useSensorData, type SensorPoint } from "./hooks/useSensorData";
import { useAutomation } from "./hooks/useAutomation";
import SensorHistoryCard, { type Thresholds } from "./components/SensorHistoryCard";
import { describeRule, resolveRuleConfig, ruleThresholds } from "./lib/ruleEngine";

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
  | "air" | "arrow" | "bell" | "bulb" | "calendar" | "check" | "chevron"
  | "clock" | "close" | "eye" | "eyeOff" | "fingerprint" | "home" | "leaf"
  | "lock" | "minus" | "moon" | "plus" | "profile" | "settings" | "shield"
  | "sliders" | "spark" | "sun" | "thermometer" | "trash" | "userPlus"
  | "users" | "warning" | "wifi";

type AppView = "login" | "register" | "main";

type Account = { username: string; name: string; role: "admin" | "member" };

const biometricLoginKey = (username: string) => `bio-login:${username.trim().toLowerCase()}`;

function readBiometricLoginPreference(username: string): boolean {
  try {
    const saved = localStorage.getItem(biometricLoginKey(username));
    return saved === null || saved === "true";
  } catch {
    return true;
  }
}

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

type AutoRule = { id: string; condition: string; action: string; enabled: boolean; config?: unknown };

type Member = { id: string; name: string; username: string; access: string[] };

// ─── Initial data ─────────────────────────────────────────────────────────────

const INIT_DEVICES: Device[] = [
  { id: "lights", name: "Dải đèn LED (V10/V11)", detail: "YoloHome · Ngoại tuyến", icon: "bulb", color: "bg-amber-100 text-amber-700", active: false, online: false, brightness: 68, room: "Living room" },
  { id: "climate", name: "Điều hòa", detail: "22° · Sưởi ấm", icon: "thermometer", color: "bg-rose-100 text-rose-600", active: true, online: true, temperature: 22, mode: "heat", room: "Living room" },
  { id: "purifier", name: "Quạt (V12)", detail: "YoloHome · Ngoại tuyến", icon: "air", color: "bg-sky-100 text-sky-700", active: false, online: false, mode: "auto", room: "Living room" },
  { id: "light-kitchen", name: "Đèn bếp", detail: "2 bóng · 80%", icon: "bulb", color: "bg-amber-100 text-amber-700", active: false, online: true, brightness: 80, room: "Kitchen" },
  { id: "light-bedroom", name: "Đèn phòng ngủ", detail: "2 bóng · 40%", icon: "bulb", color: "bg-amber-100 text-amber-700", active: false, online: true, brightness: 40, room: "Bedroom" },
  { id: "door", name: "Cửa trước (V14)", detail: "Đã khóa · Động cơ servo", icon: "lock", color: "bg-emerald-100 text-emerald-700", active: true, online: false, room: "Living room" },
  { id: "yolo-sensor", name: "Cảm biến YoloHome", detail: "Chờ kết nối MQTT…", icon: "wifi", color: "bg-violet-100 text-violet-700", active: false, online: false, type: "Sensor", sensorTemperature: undefined, lightLevel: undefined, room: "Living room" },
];


const INIT_SCHEDULES: Schedule[] = [
  { id: "s1", deviceId: "lights", deviceName: "Đèn chính", action: "off", time: "23:00", days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], enabled: true },
  { id: "s2", deviceId: "climate", deviceName: "Điều hòa", action: "on", time: "06:30", days: ["Mon", "Tue", "Wed", "Thu", "Fri"], enabled: true },
];

const INIT_LOG: LogEntry[] = [
  { id: "l1", time: "09:12", device: "Đèn chính", action: "Đã bật", user: "Alex" },
  { id: "l2", time: "09:10", device: "Điều hòa", action: "Đặt 22°C · Sưởi ấm", user: "Alex" },
  { id: "l3", time: "08:55", device: "Cửa trước", action: "Đã mở khóa (sinh trắc học)", user: "Alex" },
  { id: "l4", time: "08:45", device: "Cửa trước", action: "Đã khóa", user: "Hệ thống" },
  { id: "l5", time: "07:30", device: "Đèn chính", action: "Độ sáng → 68%", user: "Alex" },
  { id: "l6", time: "07:00", device: "Điều hòa", action: "Đã bật", user: "Hệ thống" },
  { id: "l7", time: "06:30", device: "Đèn bếp", action: "Đã tắt", user: "Mai Nguyen" },
  { id: "l8", time: "Hôm qua 23:00", device: "Đèn chính", action: "Đã tắt (theo lịch)", user: "Hệ thống" },
  { id: "l9", time: "Hôm qua 22:40", device: "Cửa trước", action: "Đã khóa", user: "Alex" },
];

const INIT_ALERTS: Alert[] = [
  { id: "a1", level: "warning", title: "Phát hiện chuyển động", detail: "Cảm biến hồng ngoại tại lối vào", time: "09:05", read: false },
  { id: "a2", level: "critical", title: "Quạt mất kết nối", detail: "Mất kết nối từ 08:30", time: "08:30", read: false },
];

const INIT_RULES: AutoRule[] = [
  { id: "r1", condition: "Nhiệt độ > 28°C", action: "Bật quạt 50% (tắt khi ≤ 27°C)", enabled: true },
  { id: "r2", condition: "Ánh sáng < 50%", action: "Bật đèn chính", enabled: true },
  { id: "r3", condition: "Phát hiện chuyển động sau 22:00", action: "Gửi cảnh báo + khóa cửa trước", enabled: false },
];

const INIT_MEMBERS: Member[] = [
  { id: "m1", name: "Mai Nguyen", username: "mai", access: ["lights", "climate"] },
  { id: "m2", name: "Minh Tran", username: "minh", access: ["lights"] },
];

const ROOMS = ["Living room", "Kitchen", "Bedroom"];
const DAYS_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const ROOM_LABELS: Record<string, string> = { "Living room": "Phòng khách", Kitchen: "Nhà bếp", Bedroom: "Phòng ngủ" };
const DAY_LABELS: Record<string, string> = { Mon: "T2", Tue: "T3", Wed: "T4", Thu: "T5", Fri: "T6", Sat: "T7", Sun: "CN" };
const MODE_LABELS: Record<string, string> = {
  heat: "Sưởi ấm", cool: "Làm mát", fan: "Quạt", auto: "Tự động",
  low: "Thấp", medium: "Trung bình", high: "Cao",
};
const roomLabel = (room: string) => ROOM_LABELS[room] ?? room;
const DEFAULT_DEVICE_NAMES: Record<string, Record<string, string>> = {
  lights: { "Main lights": "Đèn chính", "LED Strip (V10/V11)": "Dải đèn LED (V10/V11)" },
  climate: { Climate: "Điều hòa" },
  purifier: { "Air purifier": "Máy lọc không khí", "Fan (V12)": "Quạt (V12)" },
  "light-kitchen": { "Kitchen light": "Đèn bếp" },
  "light-bedroom": { "Bedroom light": "Đèn phòng ngủ" },
  door: { "Front door": "Cửa trước", "Front door (V14)": "Cửa trước (V14)" },
  "yolo-sensor": { "YoloHome Sensor": "Cảm biến YoloHome" },
};
const DEFAULT_DEVICE_DETAILS: Record<string, string> = {
  "YoloHome · Offline": "YoloHome · Ngoại tuyến",
  "22° · Heating": "22° · Sưởi ấm",
  "Air quality · Good": "Chất lượng không khí · Tốt",
  "4 bulbs · 68%": "4 bóng đèn · 68%",
  "2 bulbs · 80%": "2 bóng đèn · 80%",
  "2 bulbs · 40%": "2 bóng đèn · 40%",
  "Locked · 2 min ago": "Đã khóa · 2 phút trước",
};
const DEFAULT_RULES: Record<string, { condition: string; action: string }> = {
  r1: { condition: "Nhiệt độ > 28°C", action: "Bật quạt 50% (tắt khi ≤ 27°C)" },
  r2: { condition: "Ánh sáng < 50%", action: "Bật đèn chính" },
  r3: { condition: "Phát hiện chuyển động sau 22:00", action: "Gửi cảnh báo + khóa cửa trước" },
};
const DEFAULT_ALERT_TEXT: Record<string, string> = {
  "Motion detected": "Phát hiện chuyển động",
  "PIR sensor at front entrance": "Cảm biến hồng ngoại tại lối vào",
  "Air purifier offline": "Máy lọc không khí ngoại tuyến",
  "Lost connection since 08:30": "Mất kết nối từ 08:30",
};
const localizeDefaultDevice = (device: Device): Device => ({
  ...device,
  name: DEFAULT_DEVICE_NAMES[device.id]?.[device.name] ?? device.name,
  detail: DEFAULT_DEVICE_DETAILS[device.detail] ?? device.detail,
});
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

const MOCK_API = import.meta.env.VITE_MOCK_API === "true";

// Dev only: pick the finger "on the sensor" and, if wanted, a service problem (see src/mocks/handlers.ts).
function MockSensorPicker() {
  const read = (key: string, fallback: string) => { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } };
  const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* ignore */ } };
  const [finger, setFinger] = useState(() => read("mock_finger", "fp-alex"));
  const [service, setService] = useState(() => read("mock_service", "normal"));
  const field = "mt-1 w-full rounded-xl border border-line px-3 py-2 text-base font-semibold text-label";
  return (
    <div className="mt-5 space-y-3 rounded-2xl bg-fill p-3 text-left text-xs font-semibold text-label-2">
      <label className="block">
        Vân tay trên cảm biến (chỉ dùng khi phát triển)
        <select value={finger} onChange={(e) => { setFinger(e.target.value); write("mock_finger", e.target.value); }} className={field}>
          <optgroup label="Đã đăng ký">
            {SAMPLES.filter((x) => x.enrolled).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </optgroup>
          <optgroup label="Chưa đăng ký">
            {SAMPLES.filter((x) => !x.enrolled).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </optgroup>
        </select>
      </label>
      <label className="block">
        Dịch vụ
        <select value={service} onChange={(e) => { setService(e.target.value); write("mock_service", e.target.value); }} className={field}>
          <option value="normal">Bình thường</option>
          <option value="slow">Quá chậm (hết thời gian chờ)</option>
          <option value="offline">Lỗi mạng</option>
          <option value="error503">Lỗi máy chủ 503</option>
        </select>
      </label>
    </div>
  );
}

type BioPhase = "idle" | "scanning" | "done" | "failed";

function BiometricModal({ label, onSuccess, onClose, onFailure }: {
  label: string; onSuccess: (owner: BioOwner) => void; onClose: () => void; onFailure?: (reason: BioFailure) => void;
}) {
  const [phase, setPhase] = useState<BioPhase>("idle");
  const [message, setMessage] = useState("");
  const [step, setStep] = useState("");
  const [owner, setOwner] = useState<BioOwner | null>(null);
  const [lockedFor, setLockedFor] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  // Cancel any request still in flight when the dialog closes.
  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (lockedFor <= 0) return;
    const t = setTimeout(() => {
      setLockedFor((n) => n - 1);
      if (lockedFor === 1) setMessage("Bạn có thể thử lại.");
    }, 1000);
    return () => clearTimeout(t);
  }, [lockedFor]);

  const startScan = async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setPhase("scanning");
    setMessage("");
    setStep("Đang quét vân tay…");

    const result = await verifyFingerprint(label, ctrl.signal, setStep);
    if (ctrl.signal.aborted) return; // dialog was closed

    if (result.ok) {
      setOwner(result.owner);
      setPhase("done");
      setTimeout(() => onSuccess(result.owner), 900);
      return;
    }
    onFailure?.(result.reason);
    setPhase("failed");
    if (result.reason === "no_match") {
      setMessage(result.attemptsLeft
        ? `Không nhận diện được vân tay. Bạn còn ${result.attemptsLeft} lần thử.`
        : "Không nhận diện được vân tay. Vui lòng thử lại.");
    } else if (result.reason === "locked") {
      setLockedFor(result.retryAfter ?? 30);
      setMessage("Bạn đã thử quá nhiều lần.");
    } else if (result.reason === "timeout") {
      setMessage("Quá thời gian xác minh. Vui lòng thử lại.");
    } else if (result.reason === "network") {
      setMessage("Không thể kết nối dịch vụ xác minh. Hãy kiểm tra kết nối mạng.");
    } else if (result.reason === "no_sensor") {
      setMessage("Không tìm thấy cảm biến vân tay trên thiết bị này.");
    } else {
      setMessage("Dịch vụ xác minh hiện không khả dụng. Vui lòng thử lại sau.");
    }
  };

  const locked = lockedFor > 0;

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 px-6" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Xác thực sinh trắc học" onClick={(e) => e.stopPropagation()}
        className="max-h-full w-full max-w-xs overflow-y-auto rounded-3xl bg-card p-7 text-center">
        <div className={`mx-auto mb-5 grid size-20 place-items-center rounded-full transition-colors
          ${phase === "done" ? "bg-emerald-100" : phase === "failed" ? "bg-rose-100" : phase === "scanning" ? "bg-indigo-100 animate-pulse" : "bg-fill"}`}>
          <Icon name={phase === "done" ? "check" : phase === "failed" ? "close" : "fingerprint"}
            className={`size-10 ${phase === "done" ? "text-emerald-600" : phase === "failed" ? "text-rose-600" : phase === "scanning" ? "text-accent" : "text-label-2"}`} />
        </div>
        <p className="text-lg font-bold">
          {phase === "done" ? "Đã xác minh!" : phase === "failed" ? "Xác minh thất bại" : "Xác thực sinh trắc học"}
        </p>
        <p className="mt-1 text-sm text-label-2">
          {phase === "done" && owner ? `${owner.name} · ${owner.role === "admin" ? "Quản trị viên" : "Thành viên"}` : label}
        </p>

        <div role="status" aria-live="polite" className="min-h-5">
          {phase === "scanning" && <p className="mt-4 text-sm font-medium text-accent animate-pulse">{step}</p>}
          {phase === "failed" && (
            <p className="mt-4 text-sm font-medium text-rose-600">
              {message}{locked ? ` Thử lại sau ${lockedFor} giây.` : ""}
            </p>
          )}
        </div>

        {(phase === "idle" || phase === "failed") && (
          <>
            <button type="button" onClick={startScan} disabled={locked}
              className="mt-5 min-h-11 w-full rounded-2xl bg-indigo-600 py-3 text-sm font-semibold text-white transition motion-safe:active:scale-[0.98] disabled:opacity-40">
              {phase === "failed" ? "Thử lại" : "Quét vân tay"}
            </button>
            <button type="button" onClick={onClose} className="mt-2 min-h-11 w-full rounded-2xl py-2 text-sm font-semibold text-label-2">
              Hủy
            </button>
          </>
        )}
        {MOCK_API && phase !== "done" && <MockSensorPicker />}
      </div>
    </div>
  );
}

// ─── Device detail modal ──────────────────────────────────────────────────────

function DeviceDetailModal({
  device, onClose, onUpdate, onBiometric, onSensorMotion, onSensorReadings,
  addLog, userName,
  onMqttLed, onMqttLedColor, onMqttFanSpeed, onMqttDoorOpen, mqttConnected, doorBiometricRequired,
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
  doorBiometricRequired: boolean;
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
        addLog(device.name, `Độ sáng → ${local.brightness}% | MQTT V10`, userName);
      }
    }
    if (device.id === "purifier") {
      // V12: Fan speed (0-100)
      const speed = FAN_SPEED_BY_MODE[local.mode ?? "auto"] ?? 50;
      onMqttFanSpeed(local.active ? speed : 0);
      addLog(device.name, `Quạt ${local.active ? speed + "%" : "TẮT"} | MQTT V12`, userName);
    }
    if (device.id === "climate" && local.temperature !== undefined) {
      addLog(device.name, `Đặt ${local.temperature}°C · ${MODE_LABELS[local.mode ?? ""] ?? local.mode}`, userName);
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
    addLog(device.name, `Màu đèn LED → ${ledColor} | MQTT V11`, userName);
  };

  const unlockDoor = () => {
    const open = () => {
      // V14: Send "A" to open servo door
      onMqttDoorOpen();
      onUpdate("door", { active: false, detail: "Đang mở… (servo)", online: true });
      addLog("Cửa trước", doorBiometricRequired ? "Mở cửa (sinh trắc học + MQTT V14)" : "Mở cửa trực tiếp (MQTT V14)", userName);
      onClose();
    };
    if (doorBiometricRequired) onBiometric("Mở cửa bằng vân tay", open);
    else open();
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
            <p className="text-xs text-label-2">{local.online ? "Đang hoạt động" : "Ngoại tuyến"}</p>
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Đóng" className="relative hit-44 grid size-8 place-items-center rounded-full bg-fill text-label-2">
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
                <p className="text-sm font-semibold text-label">Độ sáng</p>
                <p className="text-sm font-bold text-accent">{local.brightness}%</p>
              </div>
              <input type="range" min={0} max={100} value={local.brightness ?? 50}
                onChange={(e) => setLocal({ ...local, brightness: +e.target.value })}
                aria-label="Độ sáng"
                className="w-full accent-indigo-600" />
              <div className="flex justify-between mt-1 text-xs text-label-3">
                <span>0%</span><span>100%</span>
              </div>
            </div>
            <div>
              <p className="mb-2 text-sm font-semibold text-label">Màu đèn LED (V11)</p>
              <div className="flex items-center gap-3">
                <input type="color" value={ledColor} onChange={(e) => setLedColor(e.target.value)}
                  aria-label="Màu đèn LED"
                  className="size-11 cursor-pointer rounded-xl border border-line bg-card p-1" />
                <span className="text-sm font-mono text-label-2">{ledColor}</span>
                <button type="button" onClick={handleLedColorApply} disabled={!mqttConnected}
                  className="ml-auto rounded-full bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition active:scale-95 disabled:opacity-40">
                  Áp dụng màu
                </button>
              </div>
            </div>
          </div>
        )}

        {device.id === "climate" && (
          <div className="space-y-5">
            <div>
              <p className="mb-3 text-sm font-semibold text-label">Nhiệt độ mục tiêu</p>
              <div className="flex items-center gap-4">
                <button onClick={() => setLocal({ ...local, temperature: Math.max(16, (local.temperature ?? 22) - 1) })}
                  aria-label="Giảm nhiệt độ"
                  className="grid size-10 place-items-center rounded-full bg-fill text-label">
                  <Icon name="minus" className="size-4" />
                </button>
                <span className="text-3xl font-bold tabular-nums">{local.temperature}°C</span>
                <button onClick={() => setLocal({ ...local, temperature: Math.min(30, (local.temperature ?? 22) + 1) })}
                  aria-label="Tăng nhiệt độ"
                  className="grid size-10 place-items-center rounded-full bg-fill text-label">
                  <Icon name="plus" className="size-4" />
                </button>
              </div>
            </div>
            <div>
              <p className="mb-3 text-sm font-semibold text-label">Chế độ</p>
              <div className="flex flex-wrap gap-2">
                {CLIMATE_MODES.map((m) => (
                  <button key={m} onClick={() => setLocal({ ...local, mode: m })}
                    className={`rounded-full px-4 py-1.5 text-sm font-semibold capitalize transition
                      ${local.mode === m ? "bg-indigo-600 text-white" : "bg-fill text-label-2"}`}>
                    {MODE_LABELS[m] ?? m}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {device.id === "purifier" && (
          <div>
            <p className="mb-3 text-sm font-semibold text-label">Chế độ quạt</p>
            <div className="grid grid-cols-2 gap-2">
              {PURIFIER_MODES.map((m) => (
                <button key={m} onClick={() => setLocal({ ...local, mode: m })}
                  className={`rounded-2xl py-3 text-sm font-semibold capitalize transition
                    ${local.mode === m ? "bg-sky-100 text-sky-700 ring-2 ring-sky-300" : "bg-fill text-label-2"}`}>
                  {MODE_LABELS[m] ?? m}
                </button>
              ))}
            </div>
          </div>
        )}

        {device.id === "door" && (
          <div className="space-y-3">
            <div className={`rounded-2xl p-4 text-center ${local.active ? "bg-emerald-50" : "bg-amber-50"}`}>
              <Icon name="lock" className={`mx-auto mb-2 size-8 ${local.active ? "text-emerald-600" : "text-amber-600"}`} />
              <p className="font-bold">{local.active ? "Cửa đang khóa" : "Cửa đang mở khóa"}</p>
              <p className="mt-1 text-xs text-label-2">{local.detail}</p>
            </div>
            {local.active ? (
              <button onClick={unlockDoor}
                className="w-full rounded-2xl bg-amber-700 py-3 text-sm font-semibold text-white transition active:scale-95">
                {doorBiometricRequired ? "Mở khóa (xác thực sinh trắc học)" : "Mở khóa trực tiếp"}
              </button>
            ) : (
              <button onClick={lockDoor}
                className="w-full rounded-2xl bg-emerald-600 py-3 text-sm font-semibold text-white transition active:scale-95">
                Khóa cửa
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
                    {motionSimulated ? "Đã gửi sự kiện chuyển động" : "Cảm biến chuyển động"}
                  </p>
                  <p className="text-xs text-label-2">
                    {motionSimulated ? "Đã tạo cảnh báo an ninh mới." : "Tạo sự kiện thử nghiệm UC-10."}
                  </p>
                </div>
              </div>
              <button type="button" onClick={() => {
                onSensorMotion(device);
                setMotionSimulated(true);
              }}
                className="mt-4 w-full rounded-2xl bg-violet-600 py-3 text-sm font-semibold text-white transition active:scale-95">
                Mô phỏng chuyển động
              </button>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-sm font-semibold text-label">Nhiệt độ</p>
                <p className="text-sm font-bold text-rose-600">{local.sensorTemperature ?? 24}°C</p>
              </div>
              <input type="range" min={10} max={40} value={local.sensorTemperature ?? 24}
                onChange={(e) => setLocal({ ...local, sensorTemperature: +e.target.value })}
                aria-label="Nhiệt độ cảm biến mô phỏng"
                className="w-full accent-rose-500" />
              <div className="mt-1 flex justify-between text-xs text-label-3">
                <span>10°C</span><span>40°C</span>
              </div>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-sm font-semibold text-label">Cường độ ánh sáng</p>
                <p className="text-sm font-bold text-amber-600">{local.lightLevel ?? 300} lux</p>
              </div>
              <input type="range" min={0} max={1000} step={10} value={local.lightLevel ?? 300}
                onChange={(e) => setLocal({ ...local, lightLevel: +e.target.value })}
                aria-label="Cường độ ánh sáng cảm biến mô phỏng"
                className="w-full accent-amber-500" />
              <div className="mt-1 flex justify-between text-xs text-label-3">
                <span>0 lux</span><span>1,000 lux</span>
              </div>
            </div>

            <div className="rounded-2xl bg-card-muted p-3 text-xs leading-relaxed text-label-2">
              Các quy tắc tự động hóa đang bật sẽ chạy khi áp dụng dữ liệu cảm biến.
              Thử đặt trên 28°C hoặc dưới 50 lux.
            </div>
          </div>
        )}

        {device.id !== "door" && (
          <button onClick={save}
            className="mt-6 w-full rounded-2xl bg-ink py-3 text-sm font-semibold text-on-ink transition active:scale-95">
            {isSensor ? "Áp dụng dữ liệu cảm biến" : "Lưu thay đổi"}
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
        <p className="font-bold">Thêm lịch</p>
        <button type="button" onClick={onClose} aria-label="Đóng" className="relative hit-44 grid size-8 place-items-center rounded-full bg-fill text-label-2">
          <Icon name="close" className="size-4" />
        </button>
      </div>
      <div className="space-y-4 px-6 pt-5">
        <div>
          <p className="mb-2 text-sm font-semibold text-label">Thiết bị</p>
          <select value={deviceId} onChange={(e) => setDeviceId(e.target.value)}
            className="w-full rounded-2xl border border-line bg-card px-4 py-2.5 text-base font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500">
            {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </div>
        <div>
          <p className="mb-2 text-sm font-semibold text-label">Thời gian</p>
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)}
            className="w-full rounded-2xl border border-line px-4 py-2.5 text-base font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500" />
        </div>
        <div>
          <p className="mb-2 text-sm font-semibold text-label">Thao tác</p>
          <div className="flex gap-2">
            {(["on", "off"] as const).map((a) => (
              <button key={a} onClick={() => setAction(a)}
                className={`flex-1 rounded-2xl py-2.5 text-sm font-semibold capitalize transition
                  ${action === a ? "bg-indigo-600 text-white" : "bg-fill text-label-2"}`}>
                {a === "on" ? "Bật" : "Tắt"}
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-2 text-sm font-semibold text-label">Lặp lại</p>
          <div className="flex gap-1">
            {DAYS_SHORT.map((d) => (
              <button key={d} onClick={() => toggleDay(d)}
                className={`flex-1 rounded-xl py-1.5 text-xs font-semibold transition
                  ${days.includes(d) ? "bg-indigo-600 text-white" : "bg-fill text-label-2"}`}>
                {DAY_LABELS[d]}
              </button>
            ))}
          </div>
        </div>
        <button onClick={submit}
          className="w-full rounded-2xl bg-ink py-3 text-sm font-semibold text-on-ink transition active:scale-95">
          Lưu lịch
        </button>
      </div>
    </div>
  );
}

// ─── Add device modal ─────────────────────────────────────────────────────────
// Pick a type (light, fan, air conditioner), search the catalog, tap a result to see its details, then add it.

const KIND_COLOR: Record<CatalogKind, string> = {
  light: "bg-amber-100 text-amber-700",
  fan: "bg-sky-100 text-sky-700",
  ac: "bg-rose-100 text-rose-600",
};

function AddDeviceModal({ onSave, onClose }: { onSave: (d: Device) => void; onClose: () => void }) {
  const [kind, setKind] = useState<CatalogKind | null>(null);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [nameEdited, setNameEdited] = useState(false);
  const [room, setRoom] = useState(ROOMS[0]);

  const category = CATEGORIES.find((c) => c.kind === kind) ?? null;
  const results = useMemo(() => (kind ? searchProducts(kind, query) : []), [kind, query]);
  // A selection only counts while it is still among the results.
  const selected = results.find((p) => p.id === selectedId) ?? null;

  const chooseKind = (k: CatalogKind) => {
    if (k === kind) return;
    setKind(k);
    setQuery("");
    setSelectedId(null);
  };

  const choose = (id: string, productName: string) => {
    setSelectedId(id);
    if (!nameEdited) setName(productName);
  };

  const submit = () => {
    if (!selected || !category || !name.trim()) return;

    onSave({
      id: `dev-${Date.now()}`, name: name.trim(), detail: `${roomLabel(room)} · Ngoại tuyến`,
      icon: category.icon, color: KIND_COLOR[category.kind],
      active: false, online: false, room, type: category.deviceType,
    });
    onClose();
  };

  return (
    <div className="absolute inset-x-0 bottom-0 z-40 flex max-h-full flex-col rounded-t-3xl bg-card pb-8 shadow-2xl">
      <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-line-subtle">
        <p className="font-bold">Thêm thiết bị</p>
        <button type="button" onClick={onClose} aria-label="Đóng" className="relative hit-44 grid size-8 place-items-center rounded-full bg-fill text-label-2">
          <Icon name="close" className="size-4" />
        </button>
      </div>

      <div className="space-y-4 overflow-y-auto px-6 pt-5">
        {/* 1. Type */}
        <div>
          <p className="mb-2 text-sm font-semibold text-label">Loại thiết bị</p>
          <div className="grid grid-cols-3 gap-2">
            {CATEGORIES.map((c) => (
              <button key={c.kind} type="button" onClick={() => chooseKind(c.kind)} aria-pressed={kind === c.kind}
                className={`flex min-h-11 flex-col items-center justify-center gap-1 rounded-2xl py-2.5 text-sm font-semibold transition
                  ${kind === c.kind ? "bg-indigo-600 text-white" : "bg-fill text-label-2"}`}>
                <Icon name={c.icon} className="size-5" />
                {c.label}
              </button>
            ))}
          </div>
        </div>

        {/* 2. Search */}
        <div>
          <label htmlFor="device-search" className="mb-2 block text-sm font-semibold text-label">Tìm thiết bị</label>
          <input id="device-search" type="search" inputMode="search" autoComplete="off" enterKeyHint="search"
            value={query} onChange={(e) => setQuery(e.target.value)} disabled={!kind}
            placeholder={kind ? "Nhập tên, thương hiệu hoặc model" : "Chọn loại thiết bị trước"}
            className="w-full rounded-2xl border border-line px-4 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50" />
        </div>

        {!kind && (
          <p className="text-xs text-label-2">Chọn loại thiết bị, sau đó nhập tên, thương hiệu hoặc model để tìm.</p>
        )}

        {/* 3. Details of the tapped result, right under the search box */}
        {selected && category && (
          <div className="rounded-2xl bg-card-muted p-4 ring-1 ring-line" aria-live="polite">
            <p className="text-xs font-semibold uppercase tracking-wide text-label-2">{category.title}</p>
            <p className="mt-1 font-bold">{selected.name}</p>
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
              <dt className="text-label-2">Thương hiệu</dt><dd className="font-semibold">{selected.brand}</dd>
              <dt className="text-label-2">Mã kiểu máy</dt><dd className="font-semibold">{selected.model}</dd>
              {selected.power && (<><dt className="text-label-2">Công suất</dt><dd className="font-semibold">{selected.power}</dd></>)}
              <dt className="text-label-2">Kết nối</dt><dd className="font-semibold">Wi-Fi</dd>
            </dl>
          </div>
        )}

        {/* 4. Matching devices (scrolls) or "not suitable" */}
        {kind && results.length === 0 && (
          <div role="status" className="rounded-2xl bg-rose-50 p-4 text-center ring-1 ring-rose-100">
            <p className="font-semibold text-rose-600">Thiết bị không phù hợp</p>
            <p className="mt-1 text-xs text-label-2">
              Không tìm thấy “{query.trim()}” trong nhóm {category?.title}. Hãy kiểm tra lại tên, thương hiệu hoặc model.
            </p>
          </div>
        )}
        {kind && results.length > 0 && (
          <div>
            <p className="mb-2 text-xs text-label-2" aria-live="polite">{results.length} thiết bị phù hợp</p>
            <ul className="max-h-60 divide-y divide-line-subtle overflow-y-auto rounded-2xl ring-1 ring-line">
              {results.map((p) => {
                const isSelected = p.id === selected?.id;
                return (
                  <li key={p.id}>
                    <button type="button" onClick={() => choose(p.id, p.name)} aria-pressed={isSelected}
                      className={`flex min-h-12 w-full items-center gap-3 px-4 py-2.5 text-left transition ${isSelected ? "bg-indigo-50" : "hover:bg-card-muted"}`}>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold">{p.name}</span>
                        <span className="block text-xs text-label-2">{p.brand} · {p.model}</span>
                      </span>
                      {p.power && <span className="shrink-0 text-xs font-semibold text-label-2">{p.power}</span>}
                      {isSelected && <Icon name="check" className="size-4 shrink-0 text-accent" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* 5. Name and room, once a device is chosen */}
        {selected && category && (
          <>
            <div>
              <label htmlFor="device-name" className="mb-2 block text-sm font-semibold text-label">Tên thiết bị</label>
              <input id="device-name" value={name} onChange={(e) => { setName(e.target.value); setNameEdited(true); }}
                placeholder="Ví dụ: Đèn phòng ngủ"
                className="w-full rounded-2xl border border-line px-4 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-indigo-500" />
            </div>

            <div>
              <p className="mb-2 text-sm font-semibold text-label">Phòng</p>
              <div className="flex flex-wrap gap-2">
                {ROOMS.map((r) => (
                  <button key={r} type="button" onClick={() => setRoom(r)} aria-pressed={room === r}
                    className={`min-h-9 rounded-full px-3 py-1.5 text-xs font-semibold transition
                      ${room === r ? "bg-indigo-600 text-white" : "bg-fill text-label-2"}`}>
                    {r}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        <button type="button" onClick={submit} disabled={!selected || !name.trim()}
          className="min-h-11 w-full rounded-2xl bg-ink py-3 text-sm font-semibold text-on-ink transition motion-safe:active:scale-[0.98] disabled:opacity-40">
          {selected ? "Thêm thiết bị" : "Chọn một thiết bị để thêm"}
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
        <h1 className="text-2xl font-bold tracking-tight">Chào mừng trở lại</h1>
        <p className="mt-1 text-sm text-label-2">Đăng nhập vào ngôi nhà thông minh của bạn</p>
      </div>

      <div className="space-y-3">
        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-label-2">Tên đăng nhập</label>
          <input value={username} onChange={(e) => setUsername(e.target.value)}
            placeholder="alex"
            className="w-full rounded-2xl border border-line bg-card px-4 py-3 text-base focus:outline-none focus:ring-2 focus:ring-indigo-500" />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-label-2">Mật khẩu</label>
          <div className="relative">
            <input type={showPwd ? "text" : "password"} value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••"
              className="w-full rounded-2xl border border-line bg-card px-4 py-3 pr-11 text-base focus:outline-none focus:ring-2 focus:ring-indigo-500" />
            <button type="button" onClick={() => setShowPwd(!showPwd)}
              aria-label={showPwd ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
              className="hit-44 absolute right-3 top-1/2 -translate-y-1/2 text-label-2">
              <Icon name={showPwd ? "eyeOff" : "eye"} className="size-5" />
            </button>
          </div>
        </div>
        {error && <p className="text-xs font-medium text-red-500">{error}</p>}
        <button onClick={submit} disabled={busy}
          className="w-full rounded-2xl bg-indigo-600 py-3 text-sm font-bold text-white shadow-lg shadow-indigo-200 transition active:scale-95 disabled:opacity-60">
          {busy ? "Đang đăng nhập…" : "Đăng nhập"}
        </button>
        <button onClick={onBiometric}
          className="flex w-full items-center justify-center gap-2 rounded-2xl border border-line py-3 text-sm font-semibold text-label transition active:scale-95">
          <Icon name="fingerprint" className="size-5 text-accent" />
          Đăng nhập bằng sinh trắc học
        </button>
      </div>

      <div className="my-5 flex items-center gap-3">
        <span className="h-px flex-1 bg-line" />
        <span className="text-xs font-semibold uppercase tracking-wide text-label-3">Đăng nhập nhanh</span>
        <span className="h-px flex-1 bg-line" />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <button type="button" onClick={() => quickLogin("alex")}
          className="rounded-2xl bg-indigo-50 p-3 text-left ring-1 ring-indigo-100 transition hover:bg-indigo-100 active:scale-95">
          <span className="mb-3 grid size-9 place-items-center rounded-xl bg-indigo-600 text-white">
            <Icon name="shield" className="size-4" />
          </span>
          <span className="block text-sm font-bold text-label">Alex</span>
          <span className="mt-0.5 block text-xs font-semibold text-accent">Quản trị viên</span>
        </button>
        <button type="button" onClick={() => quickLogin("mai")}
          className="rounded-2xl bg-violet-50 p-3 text-left ring-1 ring-violet-100 transition hover:bg-violet-100 active:scale-95">
          <span className="mb-3 grid size-9 place-items-center rounded-xl bg-violet-600 text-white">
            <Icon name="profile" className="size-4" />
          </span>
          <span className="block text-sm font-bold text-label">Mai</span>
          <span className="mt-0.5 block text-xs font-semibold text-violet-600">Thành viên</span>
        </button>
      </div>

      <p className="mt-6 text-center text-sm text-label-2">
        {"Chưa có tài khoản? "}
        <button onClick={onRegister} className="font-semibold text-accent">Đăng ký</button>
      </p>
      <p className="mt-4 text-center text-xs text-label-3">Mật khẩu dùng thử: 1234</p>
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
    if (!name || !username || !password) { setError("Vui lòng điền đầy đủ các trường."); return; }
    if (password !== confirm) { setError("Mật khẩu xác nhận không khớp."); return; }
    if (password.length < 4) { setError("Mật khẩu phải có ít nhất 4 ký tự."); return; }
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
        Quay lại đăng nhập
      </button>
      <h1 className="text-2xl font-bold tracking-tight">Tạo tài khoản</h1>
      <p className="mt-1 mb-6 text-sm text-label-2">Tham gia hệ thống nhà thông minh của bạn</p>

      <div className="space-y-3">
        {[
          { label: "Họ và tên", value: name, setter: setName, placeholder: "Alex Nguyen", type: "text" },
          { label: "Tên đăng nhập", value: username, setter: setUsername, placeholder: "alex", type: "text" },
        ].map((field) => (
          <div key={field.label}>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-label-2">{field.label}</label>
            <input type={field.type} value={field.value} onChange={(e) => field.setter(e.target.value)}
              placeholder={field.placeholder}
              className="w-full rounded-2xl border border-line bg-card px-4 py-3 text-base focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          </div>
        ))}
        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-label-2">Mật khẩu</label>
          <div className="relative">
            <input type={showPwd ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)}
              placeholder="Tối thiểu 4 ký tự"
              className="w-full rounded-2xl border border-line bg-card px-4 py-3 pr-11 text-base focus:outline-none focus:ring-2 focus:ring-indigo-500" />
            <button type="button" onClick={() => setShowPwd(!showPwd)}
              aria-label={showPwd ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
              className="hit-44 absolute right-3 top-1/2 -translate-y-1/2 text-label-2">
              <Icon name={showPwd ? "eyeOff" : "eye"} className="size-5" />
            </button>
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-label-2">Xác nhận mật khẩu</label>
          <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)}
            placeholder="••••••"
            className="w-full rounded-2xl border border-line bg-card px-4 py-3 text-base focus:outline-none focus:ring-2 focus:ring-indigo-500" />
        </div>
        {error && <p className="text-xs font-medium text-red-500">{error}</p>}
        <button onClick={submit} disabled={busy}
          className="w-full rounded-2xl bg-indigo-600 py-3 text-sm font-bold text-white shadow-lg shadow-indigo-200 transition active:scale-95 disabled:opacity-60">
          {busy ? "Đang tạo tài khoản…" : "Tạo tài khoản"}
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
  notificationCount, onOpenNotifications, onToggle, onOpenDetail, sensorData, mqttStatus, history, thresholds,
}: {
  currentUser: Account; devices: Device[]; activeRoom: string;
  setActiveRoom: (r: string) => void; sceneActive: boolean;
  setSceneActive: (v: boolean) => void;
  notificationCount: number; onOpenNotifications: () => void;
  onToggle: (id: string) => void; onOpenDetail: (d: Device) => void;
  sensorData: SensorData; mqttStatus: MqttStatus;
  history: SensorPoint[]; thresholds: Thresholds;
}) {
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Chào buổi sáng" : hour < 17 ? "Chào buổi chiều" : "Chào buổi tối";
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
            <p className="mt-1 font-display text-2xl font-bold tracking-tight">Nhà của {currentUser.name}</p>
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
              {mqttStatus === "connected" ? "YoloHome" : mqttStatus === "connecting" ? "Đang kết nối…" : mqttStatus === "error" ? "Lỗi kết nối" : "Ngoại tuyến"}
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
                    Trực tiếp
                  </span>
                )}
              </div>
              <p className="mt-2 font-display text-xl font-extrabold leading-none tracking-tight tabular-nums">{s.value}</p>
              <p className="mt-1 text-xs text-label-2">{s.label}</p>
            </div>
          ))}
        </div>

        <SensorHistoryCard history={history} connected={isLive} thresholds={thresholds} />

        <button type="button" onClick={() => setSceneActive(!sceneActive)} aria-pressed={sceneActive}
          className="relative mt-4 w-full overflow-hidden rounded-3xl bg-indigo-600 p-5 text-left text-white shadow-lg shadow-indigo-600/20 transition motion-safe:active:scale-[0.98]">
          <span className="relative flex items-start justify-between">
            <span>
              <span className="flex items-center gap-2 text-sm font-semibold text-indigo-100">
                <Icon name="spark" className="size-4" />
                {sceneActive ? "Đang chạy ngữ cảnh" : "Ngữ cảnh gợi ý"}
              </span>
              <span className="mt-5 block font-display text-2xl font-bold">Buổi sáng nhẹ nhàng</span>
              <span className="mt-1 block text-sm text-indigo-100">Đèn, điều hòa và rèm cửa</span>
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
            <p className="font-display text-xl font-bold tracking-tight">Không gian của tôi</p>
            <p className="mt-1 text-sm text-label-2">{devices.length} thiết bị</p>
          </div>
        </div>
        <div className="mt-4 flex gap-2 overflow-x-auto px-5 pb-1" style={{ scrollbarWidth: "none" }}>
          {ROOMS.map((room) => (
            <button key={room} type="button" onClick={() => setActiveRoom(room)} aria-pressed={activeRoom === room}
              className={`min-h-11 shrink-0 rounded-full px-4 py-2 text-sm font-semibold transition
                ${activeRoom === room ? "bg-ink text-on-ink" : "bg-card text-label-2 ring-1 ring-line hover:text-label"}`}>
              {roomLabel(room)}
            </button>
          ))}
        </div>
      </section>

      <section className="mt-5 grid grid-cols-2 gap-3 px-5">
        {roomDevices.length === 0 && (
          <p className="col-span-2 py-8 text-center text-sm text-label-3">Không có thiết bị nào trong phòng này</p>
        )}
        {roomDevices.map((device) => (
          <article key={device.id}
            className={`relative rounded-3xl border p-4 transition
              ${device.active ? "border-card bg-card shadow-sm" : "border-line bg-card-muted"}`}>
            <button type="button" onClick={() => onOpenDetail(device)} aria-label={`${device.name}, xem chi tiết`}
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
                {device.id === "door" ? (device.active ? "Đã khóa" : "Đã mở khóa") : device.active ? "Đang bật" : "Đang tắt"}
              </span>
            </div>
            <p className="pointer-events-none relative mt-4 font-bold">{device.name}</p>
            <p className="pointer-events-none relative mt-1 truncate text-xs font-medium text-label-2">
              {device.online ? device.detail : "Ngoại tuyến"}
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
              <p className="font-bold">Thông tin năng lượng</p>
              <p className="mt-1 text-sm leading-5 text-emerald-100">Tuần này bạn dùng ít hơn 12% năng lượng.</p>
            </div>
          </div>
          <Icon name="arrow" className="mt-2 size-4 shrink-0 text-emerald-300" />
        </div>
      </section>
    </>
  );
}

// ─── Automation tab ────────────────────────────────────────────────────────────

function AutomationTab({
  schedules, setSchedules, rules, setRules, devices, addLog, userName, darkMode, onToggleDarkMode,
}: {
  schedules: Schedule[]; setSchedules: (s: Schedule[]) => void;
  rules: AutoRule[]; setRules: (r: AutoRule[]) => void;
  devices: Device[]; addLog: (d: string, a: string, u: string) => void; userName: string;
  darkMode: boolean; onToggleDarkMode: () => void;
}) {
  const [showScheduleModal, setShowScheduleModal] = useState(false);

  const toggleSchedule = (id: string) => {
    const schedule = schedules.find((s) => s.id === id);
    if (!schedule) return;
    const enabled = !schedule.enabled;
    setSchedules(schedules.map((s) => s.id === id ? { ...s, enabled } : s));
    supabase.from("schedules").update({ enabled }).eq("id", id).then(({ error }) => {
      if (error) console.warn("schedule update failed", error.message);
    });
  };

  const deleteSchedule = (id: string) => {
    setSchedules(schedules.filter((s) => s.id !== id));
    supabase.from("schedules").delete().eq("id", id).then(({ error }) => {
      if (error) console.warn("schedule delete failed", error.message);
    });
  };

  const toggleRule = (id: string) => {
    const rule = rules.find((r) => r.id === id);
    if (!rule) return;
    const enabled = !rule.enabled;
    setRules(rules.map((r) => r.id === id ? { ...r, enabled } : r));
    supabase.from("automation_rules").update({ enabled }).eq("id", id).then(({ error }) => {
      if (error) console.warn("automation rule update failed", error.message);
    });
  };

  return (
    <>
      {showScheduleModal && (
        <div className="absolute inset-0 z-40 bg-black/20" onClick={() => setShowScheduleModal(false)}>
          <div onClick={(e) => e.stopPropagation()}>
            <ScheduleModal devices={devices}
              onSave={(s) => {
                setSchedules([...schedules, s]);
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
                addLog(s.deviceName, `Đã thêm lịch: ${s.time} · ${s.action === "on" ? "bật" : "tắt"}`, userName);
              }}
              onClose={() => setShowScheduleModal(false)} />
          </div>
        </div>
      )}

      <div className="px-5 pt-7">
        <p className="font-display text-xl font-bold tracking-tight">Ngữ cảnh &amp; quy tắc tự động hóa</p>
        <p className="mt-1 text-sm text-label-2">Quản lý tự động hóa và giao diện ngôi nhà</p>
      </div>

      <section className="mt-5 grid grid-cols-2 gap-3 px-5">
        {rules.map((rule) => {
          const color = rule.id === "r1" ? "bg-rose-700" : rule.id === "r2" ? "bg-amber-700" : "bg-violet-700";
          return (
            <button key={rule.id} type="button" onClick={() => toggleRule(rule.id)} aria-pressed={rule.enabled}
              className={`min-h-40 rounded-3xl p-4 text-left transition active:scale-95
                ${rule.enabled ? `${color} text-white shadow-lg` : "bg-card text-label shadow-sm ring-1 ring-line-subtle"}`}>
              <span className={`mb-3 inline-grid size-10 place-items-center rounded-2xl
                ${rule.enabled ? "bg-white/20" : "bg-fill"}`}>
                <Icon name="spark" className={`size-5 ${rule.enabled ? "text-white" : "text-label"}`} />
              </span>
              <p className="text-sm font-bold">{rule.condition}</p>
              <p className={`mt-1 text-xs ${rule.enabled ? "text-white/80" : "text-label-2"}`}>{rule.action}</p>
              {rule.enabled && (
                <span className="mt-2 inline-block rounded-full bg-white/20 px-2 py-0.5 text-xs font-semibold">Đang bật</span>
              )}
            </button>
          );
        })}
        <button type="button" onClick={onToggleDarkMode} aria-pressed={darkMode}
          className={`min-h-40 rounded-3xl p-4 text-left transition active:scale-95
            ${darkMode ? "bg-slate-800 text-white shadow-lg" : "bg-card text-label shadow-sm ring-1 ring-line-subtle"}`}>
          <span className={`mb-3 inline-grid size-10 place-items-center rounded-2xl ${darkMode ? "bg-white/20" : "bg-fill"}`}>
            <Icon name="moon" className={`size-5 ${darkMode ? "text-white" : "text-label"}`} />
          </span>
          <p className="text-sm font-bold">{darkMode ? "Tắt dark mode" : "Bật dark mode"}</p>
          <p className={`mt-1 text-xs ${darkMode ? "text-white/80" : "text-label-2"}`}>
            {darkMode ? "Giao diện tối" : "Bật giao diện tối"}
          </p>
          {darkMode && (
              <span className="mt-2 inline-block rounded-full bg-white/20 px-2 py-0.5 text-xs font-semibold">Đang bật</span>
          )}
        </button>
      </section>

      <section className="mt-7 px-5">
        <div className="flex items-center justify-between mb-4">
          <p className="font-bold">Lịch</p>
          <button onClick={() => setShowScheduleModal(true)}
            className="flex items-center gap-1 min-h-11 rounded-full bg-ink px-3 py-1.5 text-xs font-semibold text-on-ink">
            <Icon name="plus" className="size-3.5" />
            Thêm
          </button>
        </div>
        {schedules.length === 0 && (
          <p className="text-center py-6 text-sm text-label-3">Chưa có lịch nào</p>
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
                  {s.action === "on" ? "Bật" : "Tắt"} lúc {s.time} · {s.days.length === 7 ? "Hằng ngày" : s.days.map((day) => DAY_LABELS[day] ?? day).join(", ")}
                </p>
              </div>
              <Switch checked={s.enabled} onChange={() => toggleSchedule(s.id)} label={`Lịch cho ${s.deviceName}`} />
              <button onClick={() => deleteSchedule(s.id)} aria-label="Xóa lịch"
                className="relative hit-44 grid size-7 place-items-center rounded-full text-label-2 hover:text-red-600">
                <Icon name="trash" className="size-4" />
              </button>
            </div>
          ))}
        </div>
      </section>

    </>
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
            Hủy
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Devices tab ──────────────────────────────────────────────────────────────

function DevicesTab({
  devices, alerts, log, isAdmin, onToggle, onOpenDetail, onAddDevice, onDeleteDevice, onDismissAlert, onOpenLog,
}: {
  onOpenLog: () => void;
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
            <p className="font-display text-xl font-bold tracking-tight">Thiết bị</p>
            <p className="mt-1 text-sm text-label-2">
              {devices.filter((d) => d.online).length}/{devices.length} thiết bị đang hoạt động
            </p>
          </div>
          {isAdmin && (
            <button onClick={onAddDevice}
              className="flex items-center gap-1.5 min-h-11 rounded-full bg-ink px-3 py-2 text-xs font-semibold text-on-ink">
              <Icon name="plus" className="size-3.5" />
              Thêm
            </button>
          )}
        </div>
      </div>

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
                  <span className="sr-only">{a.level === "critical" ? "Nghiêm trọng: " : "Cảnh báo: "}</span>{a.title}
                </p>
                <p className="text-xs text-label-2">{a.detail}</p>
                <p className="mt-1 text-xs text-label-3">{a.time}</p>
              </div>
              <button type="button" onClick={() => onDismissAlert(a.id)} aria-label="Đánh dấu cảnh báo đã đọc"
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
            <button type="button" onClick={() => onOpenDetail(device)} aria-label={`${device.name}, xem chi tiết`}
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
              <p className="text-xs text-label-2">{roomLabel(device.room)} · {device.online ? device.detail : "Ngoại tuyến"}</p>
            </div>
            <div className="relative">
              <Switch checked={device.active} onChange={() => onToggle(device.id)} label={device.name} />
            </div>
            {isAdmin && (
              <button type="button" onClick={() => setPendingDelete(device)}
                aria-label={`Xóa ${device.name}`}
                className="relative hit-44 grid size-8 place-items-center rounded-full text-label-2 transition hover:text-red-600">
                <Icon name="trash" className="size-4" />
              </button>
            )}
          </div>
        ))}
      </section>

      <section className="mt-7 pb-4">
        <div className="mb-4 flex items-center justify-between px-5">
          <p className="font-bold">Nhật ký hoạt động</p>
          <button type="button" onClick={onOpenLog} className="flex items-center gap-1 text-xs font-semibold text-accent">
            Xem tất cả <Icon name="arrow" className="size-3.5" />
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
          title={`Xóa ${pendingDelete.name}?`}
          message="Thiết bị sẽ bị xóa khỏi nhà của mọi người. Bạn có thể thêm lại sau bằng cách quét mã của thiết bị."
          confirmLabel="Xóa thiết bị"
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => { onDeleteDevice(pendingDelete.id); setPendingDelete(null); }} />
      )}
    </>
  );
}

// Điều hướng trang: đầu, trước, [số trang] / tổng, sau, cuối.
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
    <nav aria-label="Các trang nhật ký" className="flex items-center justify-center gap-1 px-3 pb-[max(2rem,env(safe-area-inset-bottom))] pt-2 min-[360px]:gap-1.5">
      <button type="button" onClick={() => onChange(1)} disabled={atStart} aria-label="Trang đầu" className={btn}>
        <PagerGlyph kind="first" />
      </button>
      <button type="button" onClick={() => onChange(current - 1)} disabled={atStart} aria-label="Trang trước" className={btn}>
        <PagerGlyph kind="prev" />
      </button>

      <div className="flex items-center gap-1 px-0.5 text-sm font-semibold text-label-2 min-[360px]:gap-1.5 min-[360px]:px-1">
        <input type="text" inputMode="numeric" pattern="[0-9]*" value={draft}
          aria-label={`Số trang, tổng cộng ${pageCount} trang`}
          onChange={(e) => setDraft(e.target.value.replace(/\D/g, "").slice(0, String(pageCount).length + 1))}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === "Enter") { commit(); e.currentTarget.blur(); } }}
          className="h-11 w-12 rounded-xl border border-line text-center min-[360px]:w-14 text-base font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-500" />
        <span className="tabular-nums" aria-hidden="true">/ {pageCount}</span>
      </div>

      <button type="button" onClick={() => onChange(current + 1)} disabled={atEnd} aria-label="Trang sau" className={btn}>
        <PagerGlyph kind="next" />
      </button>
      <button type="button" onClick={() => onChange(pageCount)} disabled={atEnd} aria-label="Trang cuối" className={btn}>
        <PagerGlyph kind="last" />
      </button>
    </nav>
  );
}

// ─── Activity log page ────────────────────────────────────────────────────────

const LOG_PAGE_SIZE = 3;

function ActivityLogPage({ log, onClose }: { log: LogEntry[]; onClose: () => void }) {
  const users = ["Tất cả", ...Array.from(new Set(log.map((l) => l.user)))];
  const [filter, setFilter] = useState("Tất cả");
  const [page, setPage] = useState(1);
  const filtered = filter === "Tất cả" ? log : log.filter((l) => l.user === filter);
  const pageCount = Math.max(1, Math.ceil(filtered.length / LOG_PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const rows = filtered.slice((current - 1) * LOG_PAGE_SIZE, current * LOG_PAGE_SIZE);

  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-canvas">
      <div className="flex items-center gap-3 px-5 pt-6 pb-3">
        <button onClick={onClose} aria-label="Quay lại" className="relative hit-44 grid size-9 place-items-center rounded-full bg-card shadow-sm ring-1 ring-line">
          <Icon name="arrow" className="size-4 rotate-180" />
        </button>
        <div>
          <p className="text-lg font-bold tracking-tight">Nhật ký hoạt động</p>
          <p className="text-xs text-label-2">{filtered.length} sự kiện · trang {current}/{pageCount}</p>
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
        {rows.length === 0 && <p className="pt-10 text-center text-sm text-label-3">Chưa có hoạt động nào.</p>}
      </div>
      <LogPager current={current} pageCount={pageCount} onChange={setPage} />
    </div>
  );
}

// ─── Settings tab ─────────────────────────────────────────────────────────────

function SettingsTab({
  currentUser, devices, members, setMembers, onLogout,
  bioLoginEnabled, onToggleBioLogin, doorBiometricRequired, onToggleDoorBiometric,
}: {
  currentUser: Account; devices: Device[]; members: Member[];
  setMembers: (m: Member[]) => void; onLogout: () => void;
  bioLoginEnabled: boolean; onToggleBioLogin: () => void;
  doorBiometricRequired: boolean; onToggleDoorBiometric: () => void;
}) {
  const [showAddMember, setShowAddMember] = useState(false);
  const [newName, setNewName] = useState("");
  const [newUsername, setNewUsername] = useState("");
  const [newAccess, setNewAccess] = useState<string[]>([]);
  const toggleMemberAccess = (memberId: string, deviceId: string) => {
    const updated = members.map((m) => {
      if (m.id !== memberId) return m;
      const has = m.access.includes(deviceId);
      return { ...m, access: has ? m.access.filter((a) => a !== deviceId) : [...m.access, deviceId] };
    });
    const member = updated.find((m) => m.id === memberId);
    setMembers(updated);
    if (member) {
      supabase.from("members").update({ access: member.access }).eq("id", memberId).then(({ error }) => {
        if (error) console.warn("member access update failed", error.message);
      });
    }
  };

  const removeMember = (id: string) => {
    setMembers(members.filter((m) => m.id !== id));
    supabase.from("members").delete().eq("id", id).then(({ error }) => {
      if (error) console.warn("member delete failed", error.message);
    });
  };

  const addMember = () => {
    if (!newName || !newUsername) return;
    const member = { id: `m${Date.now()}`, name: newName, username: newUsername, access: newAccess };
    setMembers([...members, member]);
    supabase.from("members").insert({
      id: member.id,
      name: member.name,
      username: member.username,
      access: member.access,
    }).then(({ error }) => {
      if (error) console.warn("member insert failed", error.message);
    });
    setNewName(""); setNewUsername(""); setNewAccess([]);
    setShowAddMember(false);
  };

  return (
    <>
      {showAddMember && (
        <div className="absolute inset-x-0 bottom-0 z-40 rounded-t-3xl bg-card pb-8 shadow-2xl">
          <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-line-subtle">
            <p className="font-bold">Thêm thành viên</p>
            <button type="button" onClick={() => setShowAddMember(false)} aria-label="Đóng"
              className="relative hit-44 grid size-8 place-items-center rounded-full bg-fill text-label-2">
              <Icon name="close" className="size-4" />
            </button>
          </div>
          <div className="space-y-4 px-6 pt-5">
            {[{ label: "Họ và tên", value: newName, setter: setNewName, placeholder: "Mai Nguyen" },
              { label: "Tên đăng nhập", value: newUsername, setter: setNewUsername, placeholder: "mai" }].map((f) => (
              <div key={f.label}>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-label-2">{f.label}</label>
                <input value={f.value} onChange={(e) => f.setter(e.target.value)} placeholder={f.placeholder}
                  className="w-full rounded-2xl border border-line px-4 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-indigo-500" />
              </div>
            ))}
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-label-2">Quyền truy cập thiết bị</p>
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
              Thêm thành viên
            </button>
          </div>
        </div>
      )}

      <div className="px-5 pt-7">
        <p className="font-display text-xl font-bold tracking-tight">Cài đặt</p>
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
              {currentUser.role === "admin" ? "Quản trị viên" : "Thành viên"}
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
                <p className="font-bold">Quản lý thành viên</p>
              </div>
              <p className="mt-1 text-xs text-label-2">
                {members.length} thành viên · Quyền theo từng thiết bị
              </p>
            </div>
            <button onClick={() => setShowAddMember(true)}
              className="flex items-center gap-1.5 min-h-11 rounded-full bg-ink px-3 py-1.5 text-xs font-semibold text-on-ink">
              <Icon name="userPlus" className="size-3.5" />
              Thêm
            </button>
          </div>

          <div className="space-y-3">
            {members.length === 0 && (
              <div className="rounded-2xl border border-dashed border-line bg-card p-5 text-center">
                <span className="mx-auto mb-2 grid size-10 place-items-center rounded-full bg-fill text-label-3">
                  <Icon name="users" className="size-5" />
                </span>
                <p className="text-sm font-semibold text-label">Chưa có thành viên</p>
                <p className="mt-1 text-xs text-label-2">Thêm thành viên và chọn thiết bị họ được phép điều khiển.</p>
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
                  <button onClick={() => removeMember(member.id)} aria-label={`Xóa ${member.name} khỏi danh sách`}
                    className="relative hit-44 grid size-8 place-items-center rounded-full bg-red-50 text-red-500 transition hover:bg-red-100">
                    <Icon name="trash" className="size-4" />
                  </button>
                </div>
                <div className="mt-3 border-t border-line-subtle pt-3">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-xs font-semibold text-label-2">Quyền truy cập thiết bị</p>
                    <p className="text-xs text-label-3">{member.access.length}/{devices.length} thiết bị được cấp quyền</p>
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
          <p className="font-bold">Bảo mật</p>
        </div>
        <div className="rounded-2xl bg-card p-4 shadow-sm ring-1 ring-line-subtle">
          <button type="button" onClick={onToggleBioLogin} aria-pressed={bioLoginEnabled}
            className="flex w-full items-center justify-between text-left">
            <div className="flex items-center gap-3">
              <span className={`grid size-9 place-items-center rounded-xl ${bioLoginEnabled ? "bg-indigo-50 text-accent" : "bg-fill text-label-3"}`}>
                <Icon name="fingerprint" className="size-5" />
              </span>
              <div>
                <p className="text-sm font-bold">Đăng nhập bằng sinh trắc</p>
                <p className={`text-xs font-semibold ${bioLoginEnabled ? "text-indigo-600" : "text-label-3"}`}>
                  {bioLoginEnabled ? "Đang bật" : "Đang tắt"}
                </p>
              </div>
            </div>
          </button>
        </div>
        {currentUser.role === "admin" && (
          <div className="mt-3 flex items-center justify-between rounded-2xl bg-card p-4 shadow-sm ring-1 ring-line-subtle">
            <div className="pr-3">
              <p className="text-sm font-bold">Xác thực sinh trắc khi mở cửa</p>
              <p className="mt-1 text-xs text-label-2">
                {doorBiometricRequired ? "Admin và thành viên cần xác thực khi mở." : "Admin và thành viên có thể mở trực tiếp."}
              </p>
            </div>
            <Switch checked={doorBiometricRequired} onChange={onToggleDoorBiometric} label="Yêu cầu sinh trắc khi mở cửa" />
          </div>
        )}
      </section>

      <section className="mt-6 px-5 pb-6">
        <button onClick={onLogout}
          className="flex w-full items-center justify-center gap-2 rounded-2xl bg-red-50 py-3.5 text-sm font-semibold text-red-600 ring-1 ring-red-200 transition active:scale-95">
          Đăng xuất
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
  const [bioLoginEnabled, setBioLoginEnabled] = useState(false);
  const [doorBiometricRequired, setDoorBiometricRequired] = useState(true);
  const [activeNav, setActiveNav] = useState<"Home" | "Automation" | "Devices" | "Settings">("Home");
  const [darkMode, setDarkMode] = useState(() => {
    try {
      const saved = localStorage.getItem("dark-mode");
      if (saved !== null) return saved === "true";
    } catch { /* Use the system preference when storage is unavailable. */ }
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  });

  const [devices, setDevices] = useState<Device[]>(INIT_DEVICES);
  const [activeRoom, setActiveRoom] = useState("Living room");
  const [sceneActive, setSceneActive] = useState(false);
  const [detailDevice, setDetailDevice] = useState<Device | null>(null);
  const [showLog, setShowLog] = useState(false);

  const [schedules, setSchedules] = useState<Schedule[]>(INIT_SCHEDULES);
  const [rules, setRules] = useState<AutoRule[]>(INIT_RULES);

  const logSeq = useRef(0);
  const alertSeq = useRef(0);
  const [log, setLog] = useState<LogEntry[]>(INIT_LOG);
  const [alerts, setAlerts] = useState<Alert[]>(INIT_ALERTS);
  const [members, setMembers] = useState<Member[]>(INIT_MEMBERS);
  const [membersLoaded, setMembersLoaded] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);

  const [bioAction, setBioAction] = useState<{ label: string; cb: () => void; logDevice?: string } | null>(null);
  const [showAddDevice, setShowAddDevice] = useState(false);
  // Shown when a command could not be delivered; stays until dismissed (no timed auto-dismiss).
  const [notice, setNotice] = useState<string | null>(null);

  // ── MQTT (YoloHome2 board) ────────────────────────────────────────────────
  const mqttEnabled = view === "main" && !!currentUser;
  const mqtt = useMqtt(mqttEnabled);
  const { status: mqttStatus, sensorData } = mqtt;

  useEffect(() => {
    document.documentElement.dataset.theme = darkMode ? "dark" : "light";
    try {
      localStorage.setItem("dark-mode", String(darkMode));
    } catch (error) {
      console.warn("Could not save theme preference", error);
    }
  }, [darkMode]);

  useEffect(() => {
    if (!currentUser) {
      setBioLoginEnabled(false);
      return;
    }
    setBioLoginEnabled(readBiometricLoginPreference(currentUser.username));
  }, [currentUser?.username]);

  useEffect(() => {
    if (!currentUser) return;
    let active = true;
    supabase.from("door_security_settings").select("biometric_required").eq("id", "main").maybeSingle()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          console.warn("Could not load door biometric setting", error.message);
          setNotice("Không tải được cấu hình sinh trắc cửa. Hãy chạy supabase/door_security_settings.sql.");
          return;
        }
        if (data) setDoorBiometricRequired(data.biometric_required);
      });
    return () => { active = false; };
  }, [currentUser?.username]);

  const toggleBioLogin = () => {
    if (!currentUser) return;
    const next = !bioLoginEnabled;
    try {
      localStorage.setItem(biometricLoginKey(currentUser.username), String(next));
    } catch {
      setNotice("Không thể lưu trạng thái đăng nhập sinh trắc trên thiết bị này.");
      return;
    }
    setBioLoginEnabled(next);
  };

  const setDoorBiometricSetting = (required: boolean) => {
    const previous = doorBiometricRequired;
    setDoorBiometricRequired(required);
    supabase.from("door_security_settings").update({ biometric_required: required }).eq("id", "main")
      .then(({ error }) => {
        if (error) {
          console.warn("Could not update door biometric setting", error.message);
          setDoorBiometricRequired(previous);
          setNotice("Không lưu được cấu hình sinh trắc cửa. Hãy kiểm tra quyền admin và kết nối Supabase.");
        }
      });
  };
  const toggleDarkMode = () => setDarkMode((enabled) => !enabled);

  // Servo opens for 2 s then closes by itself, so show "locked" again shortly after
  const openDoorAndRelock = () => {
    const sent = mqtt.openDoor();
    if (sent) window.setTimeout(() => updateDevice("door", { active: true, detail: "Đã khóa" }), 3500);
    return sent;
  };
  const sensorHistory = useSensorData(sensorData, mqttEnabled && mqttStatus === "connected");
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
    if (deviceId === "door" && currentUser) return true;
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
    const [dev, lg, schedulesResult, rulesResult, membersResult, alertsResult, nt] = await Promise.all([
      supabase.from("devices").select("*").order("created_at"),
      supabase.from("activity_log").select("*").order("created_at", { ascending: false }).limit(200),
      supabase.from("schedules").select("*").order("created_at"),
      supabase.from("automation_rules").select("*").order("created_at"),
      supabase.from("members").select("*").order("created_at").order("id"),
      supabase.from("alerts").select("*").order("created_at", { ascending: false }),
      supabase.from("notifications").select("*").is("dismissed_at", null).order("created_at", { ascending: false }).limit(50),
    ]);
    if (nt.error) console.warn("Could not load notifications (did you run supabase/notifications.sql?)", nt.error.message);
    else setNotifications((nt.data as NotificationRow[]).map(rowToNotification));
    if (dev.error) console.warn("Could not load devices (did you run supabase/schema.sql?)", dev.error.message);
    else setDevices((dev.data as DeviceRow[]).map((row) => localizeDefaultDevice(rowToDevice(row) as Device)));
    if (lg.error) console.warn("Could not load activity log", lg.error.message);
    else setLog((lg.data as LogRow[]).map(rowToLog));
    if (!schedulesResult.error && schedulesResult.data && schedulesResult.data.length > 0) {
      setSchedules(schedulesResult.data.map((row) => ({
        id: row.id,
        deviceId: row.device_id,
        deviceName: DEFAULT_DEVICE_NAMES[row.device_id]?.[row.device_name] ?? row.device_name,
        action: row.action as "on" | "off",
        time: row.time,
        days: row.days as string[],
        enabled: row.enabled,
      })));
    }
    if (!rulesResult.error && rulesResult.data && rulesResult.data.length > 0) {
      setRules(rulesResult.data.map((row) => {
        // A rule the engine understands is described from its config, so the text always matches what runs.
        const config = (row as { config?: unknown }).config ?? null;
        const resolved = resolveRuleConfig(row.id, config);
        const text = resolved ? describeRule(resolved) : null;
        return {
          id: row.id,
          condition: text?.condition ?? (row.condition.includes("Temperature") || row.condition.startsWith("Light level") || row.condition.startsWith("Motion detected")
            ? DEFAULT_RULES[row.id]?.condition ?? row.condition
            : row.condition),
          action: text?.action ?? (row.action.startsWith("Turn on") || row.action.startsWith("Alert +")
            ? DEFAULT_RULES[row.id]?.action ?? row.action
            : row.action),
          enabled: row.enabled,
          config,
        };
      }));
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
        title: DEFAULT_ALERT_TEXT[row.title] ?? row.title,
        detail: DEFAULT_ALERT_TEXT[row.detail] ?? row.detail,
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
          const d = localizeDefaultDevice(rowToDevice(payload.new as DeviceRow) as Device);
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
        username: meta.username ?? "user", name: meta.name ?? meta.username ?? "Người dùng", role: "member",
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
    const user = currentUser?.name ?? "Hệ thống";

    // Locking is direct; when required, only the unlock action asks for biometric verification.
    if (id === "door" && !next) {
      const openDoor = () => {
        const sent = openDoorAndRelock();
        if (!sent) {
          addLog("Cửa trước", "Mở cửa: MQTT chưa kết nối, lệnh chưa gửi", user);
          setNotice("Không thể kết nối với YoloHome nên cửa chưa được mở. Hãy kiểm tra kết nối rồi thử lại.");
          return;
        }
        setNotice(null);
        updateDevice("door", { active: false, detail: "Đang mở… (servo)" });
        addLog("Cửa trước", doorBiometricRequired ? "Mở cửa (sinh trắc học + MQTT V14)" : "Mở cửa trực tiếp (MQTT V14)", user);
      };
      if (doorBiometricRequired) openBiometric("Mở cửa bằng vân tay", openDoor, "Cửa trước");
      else openDoor();
      return;
    }

    let sent = true;
    if (id === "lights") sent = mqtt.setLed(next);
    if (id === "purifier") sent = mqtt.setFanSpeed(next ? FAN_SPEED_BY_MODE[d.mode ?? "auto"] ?? 50 : 0);

    if (!sent) {
      // Don't show a state the device never reached.
      addLog(d.name, `Chưa gửi lệnh ${next ? "bật" : "tắt"} (MQTT ngoại tuyến)`, user);
      setNotice(`Không thể kết nối với YoloHome nên chưa thể ${next ? "bật" : "tắt"} ${d.name}. Hãy kiểm tra kết nối rồi thử lại.`);
      return;
    }
    setNotice(null);
    addLog(d.name, next ? "Đã bật" : "Đã tắt", user);
    updateDevice(id, { active: next });
  };

  const updateDevice = (id: string, patch: Partial<Device>) => {
    if (!canControlDevice(id)) {
      setNotice("Bạn chưa được cấp quyền điều khiển thiết bị này.");
      return;
    }
    setDevices((prev) => prev.map((d) => d.id === id ? { ...d, ...patch } : d));
    const { id: _ignored, ...fields } = patch;
    supabase.from("devices").update(deviceToRow(fields)).eq("id", id).then(({ error }) => {
      if (error) { console.warn("device update failed", error.message); loadData(); }
    });
  };

  const addDevice = (d: Device) => {
    setDevices((prev) => [...prev, d]);
    supabase.from("devices").insert(deviceToRow(d)).then(({ error }) => {
      if (error) { console.warn("device insert failed", error.message); loadData(); }
    });
  };

  // ── Automation: observers of the sensor event bus (see src/hooks/useAutomation.ts) ──
  const devicesRef = useRef(devices);
  devicesRef.current = devices;
  const alertsRef = useRef(alerts);
  alertsRef.current = alerts;

  // The automation acts for the whole home, so it skips the per-member permission check in updateDevice.
  const applyAutomationPatch = (id: string, patch: Partial<Device>) => {
    setDevices((prev) => prev.map((d) => d.id === id ? { ...d, ...patch } : d));
    supabase.from("devices").update(deviceToRow(patch)).eq("id", id).then(({ error }) => {
      if (error) console.warn("automation device update failed", error.message);
    });
  };

  // One open alert per title: raising it again while it is still unread does nothing.
  const raiseAlert = (level: "warning" | "critical", title: string, detail: string) => {
    if (alertsRef.current.some((a) => a.title === title && !a.read)) return;
    const time = new Date().toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", hour12: false });
    const alert: Alert = { id: `a${Date.now()}-${alertSeq.current++}`, level, title, detail, time, read: false };
    alertsRef.current = [alert, ...alertsRef.current];
    setAlerts((prev) => [alert, ...prev]);
    supabase.from("alerts").insert({ id: alert.id, level, title, detail, time, read: false }).then(({ error }) => {
      if (error) console.warn("alert insert failed", error.message);
    });
  };

  // Closing an alert = marking it read, the same as dismissing it by hand.
  const resolveAlert = (title: string) => {
    const open = alertsRef.current.filter((a) => a.title === title && !a.read);
    if (open.length === 0) return;
    const ids = open.map((a) => a.id);
    alertsRef.current = alertsRef.current.map((a) => ids.includes(a.id) ? { ...a, read: true } : a);
    setAlerts((prev) => prev.map((a) => ids.includes(a.id) ? { ...a, read: true } : a));
    supabase.from("alerts").update({ read: true }).in("id", ids).then(({ error }) => {
      if (error) console.warn("alert resolve failed", error.message);
    });
  };

  useAutomation({
    // Admin only: every open session would otherwise send the same command and raise the same alert.
    enabled: mqttEnabled && mqttStatus === "connected" && currentUser?.role === "admin",
    rules,
    commands: { setFanSpeed: mqtt.setFanSpeed, setLed: mqtt.setLed },
    getDevice: (id) => devicesRef.current.find((d) => d.id === id),
    patchDevice: applyAutomationPatch,
    addLog,
    raiseAlert,
    resolveAlert,
  });
  const sensorThresholds = useMemo(() => ruleThresholds(rules), [rules]);

  const simulateSensorMotion = (sensor: Device) => {
    const now = new Date();
    const time = now.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", hour12: false });
    const alert: Alert = {
      id: `a${Date.now()}-${alertSeq.current++}`,
      level: "warning",
      title: "Phát hiện chuyển động",
      detail: `${sensor.name} tại ${roomLabel(sensor.room)}`,
      time,
      read: false,
    };
    setAlerts((prev) => [alert, ...prev]);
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
    addLog(sensor.name, "Phát hiện chuyển động (mô phỏng)", "Cảm biến");
    updateDevice(sensor.id, { active: true, online: true, detail: "Phát hiện chuyển động · Vừa xong" });

    const motionRule = rules.find((rule) => rule.id === "r3" && rule.enabled);
    if (motionRule && now.getHours() >= 22) {
      updateDevice("door", { active: true, detail: "Đã khóa tự động · Vừa xong" });
      addLog("Tự động hóa", motionRule.action, "Hệ thống");
    }
  };

  const applySensorReadings = (sensor: Device, temperature: number, lightLevel: number) => {
    addLog(sensor.name, `Số đo: ${temperature}°C · ${lightLevel} lux`, "Cảm biến");

    const temperatureRule = rules.find((rule) => rule.id === "r1" && rule.enabled);
    if (temperatureRule && temperature > 28) {
      updateDevice("climate", {
        active: true,
        online: true,
        temperature: 22,
        mode: "cool",
        detail: "22° · Làm mát",
      });
      addLog("Tự động hóa", temperatureRule.action, "Hệ thống");
    }

    const lightRule = rules.find((rule) => rule.id === "r2" && rule.enabled);
    if (lightRule && lightLevel < 50) {
      updateDevice("lights", {
        active: true,
        online: true,
        brightness: 60,
        detail: "4 bóng đèn · 60%",
      });
      addLog("Tự động hóa", lightRule.action, "Hệ thống");
    }
  };

  const deleteDevice = (id: string) => {
    const d = devices.find((dev) => dev.id === id);
    if (d) addLog(d.name, "Đã xóa thiết bị", currentUser?.name ?? "Hệ thống");
    setDevices((prev) => prev.filter((d) => d.id !== id));
    supabase.from("devices").delete().eq("id", id).then(({ error }) => {
      if (error) { console.warn("device delete failed", error.message); loadData(); }
    });
  };

  const dismissAlert = (id: string) => {
    setAlerts((prev) => prev.map((a) => a.id === id ? { ...a, read: true } : a));
    supabase.from("alerts").update({ read: true }).eq("id", id).then(({ error }) => {
      if (error) console.warn("alert dismiss failed", error.message);
    });
  };

  const markNotificationsRead = (ids: string[]) => {
    if (ids.length === 0) return;
    setNotifications((prev) => prev.map((n) => (ids.includes(n.id) ? { ...n, read: true } : n)));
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
    supabase.auth.signOut();
    setActiveNav("Home");
  };

  const openBiometric = (label: string, cb: () => void, logDevice?: string) => setBioAction({ label, cb, logDevice });

  // Escape closes the top-most layer
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (notifOpen) closeNotifications();
      else if (bioAction) setBioAction(null);
      else if (detailDevice) setDetailDevice(null);
      else if (showAddDevice) setShowAddDevice(false);
      else if (showLog) setShowLog(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [notifOpen, notifications, bioAction, detailDevice, showAddDevice, showLog]);

  const navItems = [
    { label: "Home" as const, title: "Trang chủ", icon: "home" as IconName },
    { label: "Automation" as const, title: "Tự động hóa", icon: "spark" as IconName },
    { label: "Devices" as const, title: "Thiết bị", icon: "wifi" as IconName },
    { label: "Settings" as const, title: "Cài đặt", icon: "settings" as IconName },
  ].filter((item) => item.label !== "Automation" || currentUser?.role === "admin");

  return (
    <main className="h-dvh bg-backdrop text-label sm:flex sm:items-center sm:justify-center sm:p-6">
      <div className="relative mx-auto h-full w-full max-w-md overflow-hidden bg-canvas shadow-2xl sm:rounded-4xl sm:border-8 sm:border-slate-900">

        {bioAction && (
          <BiometricModal label={bioAction.label}
            onSuccess={(owner) => {
              if (bioAction.logDevice && currentUser) addLog(bioAction.logDevice, `Vân tay hợp lệ: ${owner.name} (${owner.role === "admin" ? "quản trị viên" : "thành viên"})`, currentUser.name);
              bioAction.cb();
              setBioAction(null);
            }}
            onFailure={(reason) => {
              if (bioAction.logDevice && currentUser) addLog(bioAction.logDevice, `Mở cửa: xác thực vân tay thất bại (${reason})`, currentUser.name);
            }}
            onClose={() => setBioAction(null)} />
        )}

        {!authReady && (
          <div className="grid h-full place-items-center text-sm font-semibold text-label-3">Đang tải…</div>
        )}

        {authReady && view === "login" && (
          <LoginScreen onLogin={signIn} onRegister={() => setView("register")}
            onBiometric={() => openBiometric("Đăng nhập bằng vân tay", () => { signIn("alex", "1234"); })} />
        )}

        {authReady && view === "register" && (
          <RegisterScreen onRegister={signUp} onBack={() => setView("login")} />
        )}

        {view === "main" && currentUser && (
          <>
            <div className="h-full overflow-y-auto pt-[env(safe-area-inset-top)] pb-[calc(7rem+env(safe-area-inset-bottom))]">
              {activeNav === "Home" && (
                <HomeTab currentUser={currentUser} devices={availableDevices} activeRoom={activeRoom}
                  setActiveRoom={setActiveRoom} sceneActive={sceneActive} setSceneActive={setSceneActive}
                  notificationCount={notifications.filter((n) => !n.read).length}
                  onOpenNotifications={() => setNotifOpen(true)}
                  onToggle={toggleDevice} onOpenDetail={setDetailDevice}
                  sensorData={sensorData} mqttStatus={mqttStatus}
                  history={sensorHistory} thresholds={sensorThresholds} />
              )}
              {activeNav === "Automation" && currentUser.role === "admin" && (
                <AutomationTab schedules={schedules}
                  setSchedules={setSchedules} rules={rules} setRules={setRules}
                  devices={availableDevices} addLog={addLog} userName={currentUser.name}
                  darkMode={darkMode} onToggleDarkMode={toggleDarkMode} />
              )}
              {activeNav === "Devices" && (
                <DevicesTab devices={availableDevices} alerts={alerts} log={log}
                  isAdmin={currentUser.role === "admin"}
                  onToggle={toggleDevice} onOpenDetail={setDetailDevice} onOpenLog={() => setShowLog(true)}
                  onAddDevice={() => setShowAddDevice(true)}
                  onDeleteDevice={deleteDevice} onDismissAlert={dismissAlert} />
              )}
              {activeNav === "Settings" && (
                <SettingsTab currentUser={currentUser} devices={liveDevices}
                  members={members} setMembers={setMembers} onLogout={handleLogout}
                  bioLoginEnabled={bioLoginEnabled} onToggleBioLogin={toggleBioLogin}
                  doorBiometricRequired={doorBiometricRequired}
                  onToggleDoorBiometric={() => setDoorBiometricSetting(!doorBiometricRequired)} />
              )}
            </div>

            {notifOpen && (
              <NotificationPanel notifications={notifications} onClose={closeNotifications}
                onDismiss={dismissNotification} onOpenItem={openNotification} />
            )}

            {detailDevice && canControlDevice(detailDevice.id) && (
              <div className="absolute inset-0 z-30 bg-black/20" onClick={() => setDetailDevice(null)}>
                <div role="dialog" aria-modal="true" aria-label={`${detailDevice.name} - chi tiết`} onClick={(e) => e.stopPropagation()}>
                  <DeviceDetailModal device={detailDevice} onClose={() => setDetailDevice(null)}
                    onUpdate={updateDevice}
                    onBiometric={(label, action) => {
                      if (canControlDevice(detailDevice.id)) {
                        if (detailDevice.id === "door" && !doorBiometricRequired) action();
                        else openBiometric(label, action, detailDevice.id === "door" ? "Cửa trước" : undefined);
                      }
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
                    mqttConnected={mqttStatus === "connected"}
                    doorBiometricRequired={doorBiometricRequired} />
                </div>
              </div>
            )}

            {showLog && <ActivityLogPage log={log} onClose={() => setShowLog(false)} />}
            {showAddDevice && (
              <div className="absolute inset-0 z-30 bg-black/20" onClick={() => setShowAddDevice(false)}>
                <div role="dialog" aria-modal="true" aria-label="Thêm thiết bị" onClick={(e) => e.stopPropagation()}>
                  <AddDeviceModal
                    onSave={(d) => {
                      addDevice(d);
                      addLog(d.name, "Đã thêm thiết bị", currentUser.name);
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
                <button type="button" onClick={() => setNotice(null)} aria-label="Đóng thông báo"
                  className="relative hit-44 grid size-8 shrink-0 place-items-center rounded-full bg-fill text-label-2">
                  <Icon name="close" className="size-4" />
                </button>
              </div>
            )}

            <nav aria-label="Điều hướng chính"
              className="absolute inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] flex items-center justify-around rounded-3xl bg-card/95 px-3 py-2 shadow-xl shadow-black/10 ring-1 ring-line backdrop-blur">
              {navItems.map((item) => (
                <button key={item.label} type="button" onClick={() => { setActiveNav(item.label); setNotice(null); }}
                  aria-current={activeNav === item.label ? "page" : undefined}
                  className={`flex min-h-12 min-w-16 flex-col items-center justify-center gap-1 rounded-2xl px-2 text-xs font-semibold transition
                    ${activeNav === item.label ? "bg-fill text-accent" : "text-label-2 hover:text-label"}`}>
                  <Icon name={item.icon} className="size-5" />
                  {item.title}
                </button>
              ))}
            </nav>
          </>
        )}
      </div>
    </main>
  );
}