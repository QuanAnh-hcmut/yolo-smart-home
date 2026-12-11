import type { SensorField } from "./eventBus";

export const TOPICS = {
  temperature: "V1",
  humidity: "V2",
  light: "V3",
  autoLedStatus: "V4",
  autoFanStatus: "V5",
  autoDoorStatus: "V6",
  led: "V10",
  ledColor: "V11",
  fan: "V12",
  autoStatus: "V13", // legacy firmware mode status
  door: "V14",
  autoLed: "V15",
  autoFan: "V16",
  autoMotion: "V17",
  alertLight: "V18",
  alertHumidity: "V19",
  alertTemperature: "V20",
} as const;

export type AutomationModes = { led: boolean; fan: boolean; motion: boolean };
export type AutomationModeUpdate = { mode: keyof AutomationModes; enabled: boolean };
export type FirmwareAlertUpdate = { field: SensorField; active: boolean };
export type MqttCommand = { topic: string; payload: string };

export function manualDoorCommands(open: boolean): [MqttCommand, MqttCommand] {
  return [
    { topic: TOPICS.autoMotion, payload: "0" },
    { topic: TOPICS.door, payload: open ? "1" : "0" },
  ];
}

const LEGACY_MODE_MESSAGES: Record<string, AutomationModeUpdate> = {
  Den_tu_dong: { mode: "led", enabled: true },
  Den_thu_cong: { mode: "led", enabled: false },
  Quat_tu_dong: { mode: "fan", enabled: true },
  Quat_thu_cong: { mode: "fan", enabled: false },
  Cua_tu_dong: { mode: "motion", enabled: true },
  Cua_thu_cong: { mode: "motion", enabled: false },
};

const MODE_STATUS_TOPICS: Record<string, keyof AutomationModes> = {
  [TOPICS.autoLedStatus]: "led",
  [TOPICS.autoFanStatus]: "fan",
  [TOPICS.autoDoorStatus]: "motion",
};

const ALERT_TOPICS: Record<string, SensorField> = {
  [TOPICS.alertLight]: "lightLevel",
  [TOPICS.alertHumidity]: "humidity",
  [TOPICS.alertTemperature]: "temperature",
};

export function parseAutomationStatus(topic: string, message: string): AutomationModeUpdate | null {
  const value = message.trim();
  const mode = MODE_STATUS_TOPICS[topic];
  if (mode) {
    if (value === "Auto") return { mode, enabled: true };
    if (value === "Manual") return { mode, enabled: false };
    return null;
  }

  if (topic === TOPICS.autoStatus) return LEGACY_MODE_MESSAGES[value] ?? null;
  return null;
}

export function parseFirmwareAlert(topic: string, message: string): FirmwareAlertUpdate | null {
  const field = ALERT_TOPICS[topic];
  if (!field) return null;

  const value = message.trim();
  if (value === "Vuot_nguong") return { field, active: true };
  if (value === "An_toan") return { field, active: false };
  return null;
}
