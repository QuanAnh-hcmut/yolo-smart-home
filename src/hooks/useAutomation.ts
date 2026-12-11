import { useEffect, useRef } from "react";
import { bus } from "../lib/eventBus";
import { AlertWatcher, SENSOR_ALERTS, alertDetail } from "../lib/ruleEngine";
import { startSensorWatchdog } from "../lib/sensorWatchdog";

const STALE_MS = 90_000; // the board publishes every ~30 s
const STALE_TITLE = "Cảm biến mất kết nối";

export type AutomationDeps = {
  /** Monitor real sensor data only when an admin session has an active MQTT connection. */
  enabled: boolean;
  addLog(device: string, action: string, user: string): void;
  raiseAlert(level: "warning" | "critical", title: string, detail: string): void;
  resolveAlert(title: string): void;
};

/**
 * Wires the observers to the event bus:
 *   "sensor:reading"   -> AlertWatcher (raise / close alerts)
 *   "sensor:firmware-alert" -> sync the watcher with the board's alert state
 *   "sensor:stale"     -> critical alert "Cảm biến mất kết nối"
 *   "sensor:recovered" -> close that alert and write a log line
 * Everything it needs from the app comes in through `deps`, held in a ref so the subscriptions
 * are created once per session instead of on every render.
 */
export function useAutomation(deps: AutomationDeps) {
  const ref = useRef(deps);
  ref.current = deps;

  useEffect(() => {
    if (!deps.enabled) return;

    const alerts = new AlertWatcher(SENSOR_ALERTS, {
      onRaise: (def, value) => ref.current.raiseAlert(
        def.level,
        def.title,
        value === undefined ? "Bo mạch YoloHome báo cảm biến đã vượt ngưỡng." : alertDetail(def, value),
      ),
      onClear: (def, value) => {
        ref.current.resolveAlert(def.title);
        const detail = value === undefined ? "đã trở lại bình thường" : `đã trở lại bình thường (${value})`;
        ref.current.addLog("Cảm biến YoloHome", `${def.title}: ${detail}`, "Hệ thống");
      },
    });

    const stopWatchdog = startSensorWatchdog(bus, STALE_MS);

    const offs = [
      bus.on("sensor:reading", (reading) => alerts.handle(reading)),
      bus.on("sensor:firmware-alert", (update) => alerts.handleStatus(update)),
      bus.on("sensor:stale", ({ silentMs }) =>
        ref.current.raiseAlert("critical", STALE_TITLE, `Không nhận được dữ liệu từ YoloHome trong ${Math.round(silentMs / 1000)} giây`)),
      bus.on("sensor:recovered", () => {
        ref.current.resolveAlert(STALE_TITLE);
        ref.current.addLog("Cảm biến YoloHome", "Đã nhận lại dữ liệu", "Hệ thống");
      }),
    ];

    return () => { offs.forEach((off) => off()); stopWatchdog(); };
  }, [deps.enabled]);
}
