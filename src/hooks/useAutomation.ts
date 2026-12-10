import { useEffect, useRef } from "react";
import { bus } from "../lib/eventBus";
import {
  AlertWatcher, RuleEngine, SENSOR_ALERTS, alertDetail, describeFired, resolveRuleConfig,
  type RuleAction, type RuleConfig,
} from "../lib/ruleEngine";
import { startSensorWatchdog } from "../lib/sensorWatchdog";

const STALE_MS = 90_000; // the board publishes every ~30 s
const STALE_TITLE = "Cảm biến mất kết nối";

export type AutomationRule = { id: string; enabled: boolean; config?: unknown };

export type AutomationDeps = {
  /** Run only where it is safe to act for the whole home: an admin session with MQTT connected. */
  enabled: boolean;
  rules: AutomationRule[];
  commands: { setFanSpeed(pct: number): boolean; setLed(on: boolean): boolean };
  getDevice(id: string): { name: string; active: boolean } | undefined;
  /** Update a device without the per-user permission check: the automation acts for the home. */
  patchDevice(id: string, patch: { active: boolean }): void;
  addLog(device: string, action: string, user: string): void;
  raiseAlert(level: "warning" | "critical", title: string, detail: string): void;
  resolveAlert(title: string): void;
};

const targetActive = (a: RuleAction) => (a.kind === "fan" ? a.speed > 0 : a.on);

/**
 * Wires the observers to the event bus:
 *   "sensor:reading"   -> RuleEngine (run actions) and AlertWatcher (raise / close alerts)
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

    const engine = new RuleEngine({
      now: () => Date.now(),
      isApplied: (action) => ref.current.getDevice(action.deviceId)?.active === targetActive(action),
      apply: (rule, value) => run(rule, value, "apply"),
      revert: (rule, value) => run(rule, value, "revert"),
    });

    function run(rule: RuleConfig, value: number, phase: "apply" | "revert"): boolean {
      const d = ref.current;
      const a = rule.action;
      const on = phase === "apply" ? targetActive(a) : !targetActive(a);
      const sent = a.kind === "fan"
        ? d.commands.setFanSpeed(phase === "apply" ? a.speed : 0)
        : d.commands.setLed(on);
      if (!sent) return false;
      d.patchDevice(a.deviceId, { active: on });
      d.addLog(d.getDevice(a.deviceId)?.name ?? a.deviceId, describeFired(rule, value, phase), "Hệ thống");
      return true;
    }

    const alerts = new AlertWatcher(SENSOR_ALERTS, {
      onRaise: (def, value) => ref.current.raiseAlert(def.level, def.title, alertDetail(def, value)),
      onClear: (def, value) => {
        ref.current.resolveAlert(def.title);
        ref.current.addLog("Cảm biến YoloHome", `${def.title}: đã trở lại bình thường (${value})`, "Hệ thống");
      },
    });

    const stopWatchdog = startSensorWatchdog(bus, STALE_MS);

    const offs = [
      bus.on("sensor:reading", (reading) => {
        const configs = ref.current.rules
          .map((r) => resolveRuleConfig(r.id, r.config, r.enabled))
          .filter((c): c is RuleConfig => c !== null);
        engine.setRules(configs);
        engine.handle(reading);
        alerts.handle(reading);
      }),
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
