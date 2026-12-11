// Automation logic with no React and no browser APIs, so it can move to a server later unchanged.
//   RuleEngine   : "if a reading crosses a threshold, run an action" with hysteresis and cooldown
//   AlertWatcher : "if a reading is out of range, raise an alert, and close it when back in range"
import type { SensorField } from "./eventBus";

export type Op = ">" | ">=" | "<" | "<=";

export type RuleAction =
  | { kind: "fan"; deviceId: string; speed: number }  // speed 0-100, sent to V12
  | { kind: "light"; deviceId: string; on: boolean };  // sent to V10

export type RuleConfig = {
  id: string;
  enabled: boolean;
  field: SensorField;
  op: Op;
  threshold: number;       // trips when "value op threshold"
  clearThreshold: number;  // clears on the other side of this; the gap between the two stops flapping
  action: RuleAction;
  revert: boolean;         // undo the action when the reading clears (only if the rule did it)
  cooldownS: number;       // minimum seconds between two automatic actions of this rule
};

export const FIELD_LABEL: Record<SensorField, string> = { temperature: "Nhiệt độ", humidity: "Độ ẩm", lightLevel: "Ánh sáng" };
export const FIELD_UNIT: Record<SensorField, string> = { temperature: "°C", humidity: "%", lightLevel: "%" };
const OP_LABEL: Record<Op, string> = { ">": ">", ">=": "≥", "<": "<", "<=": "≤" };
const FIELDS: SensorField[] = ["temperature", "humidity", "lightLevel"];
const OPS: Op[] = [">", ">=", "<", "<="];

// ─── Defaults: used when the database row has no `config` yet ────────────────
// r3 (motion after 22:00) is not here on purpose: the PIR sensor is not on MQTT, so it stays simulated.
const DEFAULT_RULES: Record<string, Omit<RuleConfig, "id" | "enabled">> = {
  r1: {
    field: "temperature", op: ">", threshold: 28, clearThreshold: 27,
    action: { kind: "fan", deviceId: "purifier", speed: 50 }, revert: true, cooldownS: 60,
  },
  r2: {
    // Off by default on clear: the LED strip sits next to the light sensor, so turning it off
    // would darken the room again and make the rule bounce.
    field: "lightLevel", op: "<", threshold: 50, clearThreshold: 60,
    action: { kind: "light", deviceId: "lights", on: true }, revert: false, cooldownS: 60,
  },
};

// ─── Comparison helpers ──────────────────────────────────────────────────────
const compare = (op: Op, a: number, b: number) =>
  op === ">" ? a > b : op === ">=" ? a >= b : op === "<" ? a < b : a <= b;
const isUpward = (op: Op) => op === ">" || op === ">=";

type Band = { op: Op; threshold: number; clearThreshold: number };
export const isTripped = (r: Band, v: number) => compare(r.op, v, r.threshold);
export const isClear = (r: Band, v: number) => (isUpward(r.op) ? v <= r.clearThreshold : v >= r.clearThreshold);

// ─── Reading a rule from the database (jsonb) ────────────────────────────────
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** Merge the stored config over the built-in default for that id. Returns null when the rule is not automatable. */
export function resolveRuleConfig(id: string, raw: unknown, enabled = true): RuleConfig | null {
  const base = DEFAULT_RULES[id];
  const src: Record<string, unknown> = { ...(base ?? {}), ...(isRecord(raw) ? raw : {}) };

  const field = src.field as SensorField;
  const op = src.op as Op;
  const threshold = num(src.threshold);
  if (!FIELDS.includes(field) || !OPS.includes(op) || threshold === undefined) return null;

  let clearThreshold = num(src.clearThreshold) ?? threshold;
  // The clear point must sit on the safe side of the trip point, otherwise the rule could never clear.
  if (isUpward(op) ? clearThreshold > threshold : clearThreshold < threshold) clearThreshold = threshold;

  const a = isRecord(src.action) ? src.action : null;
  let action: RuleAction;
  if (a?.kind === "fan") {
    const speed = Math.max(0, Math.min(100, Math.round(num(a.speed) ?? 50)));
    action = { kind: "fan", deviceId: typeof a.deviceId === "string" ? a.deviceId : "purifier", speed };
  } else if (a?.kind === "light") {
    action = { kind: "light", deviceId: typeof a.deviceId === "string" ? a.deviceId : "lights", on: a.on !== false };
  } else return null;

  return {
    id, enabled, field, op, threshold, clearThreshold, action,
    revert: src.revert === true,
    cooldownS: Math.max(0, num(src.cooldownS) ?? 60),
  };
}

// ─── Text shown in the UI and in the activity log ────────────────────────────
export function describeRule(r: RuleConfig): { condition: string; action: string } {
  const u = FIELD_UNIT[r.field];
  const condition = `${FIELD_LABEL[r.field]} ${OP_LABEL[r.op]} ${r.threshold}${u}`;
  const back = r.revert ? ` (tắt khi ${isUpward(r.op) ? "≤" : "≥"} ${r.clearThreshold}${u})` : "";
  const action = r.action.kind === "fan"
    ? (r.action.speed > 0 ? `Bật quạt ${r.action.speed}%` : "Tắt quạt") + back
    : (r.action.on ? "Bật đèn chính" : "Tắt đèn chính") + back;
  return { condition, action };
}

export function describeFired(r: RuleConfig, value: number, phase: "apply" | "revert"): string {
  const u = FIELD_UNIT[r.field];
  const what = r.action.kind === "fan"
    ? (phase === "apply" ? (r.action.speed > 0 ? `bật quạt ${r.action.speed}%` : "tắt quạt") : "tắt quạt")
    : (phase === "apply" ? (r.action.on ? "bật đèn" : "tắt đèn") : (r.action.on ? "tắt đèn" : "bật đèn"));
  const cmp = phase === "apply" ? `${OP_LABEL[r.op]} ${r.threshold}` : `${isUpward(r.op) ? "≤" : "≥"} ${r.clearThreshold}`;
  return `Tự động hóa: ${FIELD_LABEL[r.field].toLowerCase()} ${value}${u} ${cmp}${u} → ${what}`;
}

/** Thresholds of the enabled rules, keyed by sensor field, for drawing guide lines on charts. */
export function ruleThresholds(rules: Array<{ id: string; enabled: boolean; config?: unknown }>) {
  const out: Partial<Record<SensorField, { value: number; label: string }>> = {};
  for (const r of rules) {
    const cfg = resolveRuleConfig(r.id, r.config, r.enabled);
    if (!cfg || !cfg.enabled || out[cfg.field]) continue;
    const verb = cfg.action.kind === "fan" ? "bật quạt" : "bật đèn";
    out[cfg.field] = { value: cfg.threshold, label: `Ngưỡng ${verb}: ${cfg.threshold}${FIELD_UNIT[cfg.field]}` };
  }
  return out;
}

// ─── RuleEngine ──────────────────────────────────────────────────────────────
type RuleState = { tripped: boolean; appliedByRule: boolean; lastActionAt: number };

export type EngineDeps = {
  now(): number;
  /** Is the target device already in the state this action asks for? */
  isApplied(action: RuleAction): boolean;
  /** Send the action. Return true only if the command was really sent. */
  apply(rule: RuleConfig, value: number): boolean;
  /** Undo the action. Return true only if the command was really sent. */
  revert(rule: RuleConfig, value: number): boolean;
};

export class RuleEngine {
  private rules: RuleConfig[] = [];
  private state = new Map<string, RuleState>();

  constructor(private deps: EngineDeps) {}

  setRules(rules: RuleConfig[]) {
    this.rules = rules;
    const live = new Set(rules.filter((r) => r.enabled).map((r) => r.id));
    for (const id of [...this.state.keys()]) if (!live.has(id)) this.state.delete(id); // disabled rule starts fresh
  }

  handle(reading: { field: SensorField; value: number }) {
    for (const rule of this.rules) {
      if (!rule.enabled || rule.field !== reading.field) continue;

      // lastActionAt = -Infinity: it has never acted, so no cooldown applies yet
      let st = this.state.get(rule.id);
      if (!st) { st = { tripped: false, appliedByRule: false, lastActionAt: -Infinity }; this.state.set(rule.id, st); }
      const now = this.deps.now();

      if (!st.tripped) {
        if (!isTripped(rule, reading.value)) continue;
        if (now - st.lastActionAt < rule.cooldownS * 1000) continue;     // still cooling down: look again next reading
        if (this.deps.isApplied(rule.action)) {                           // someone already did it: do nothing, but remember
          st.tripped = true; st.appliedByRule = false; continue;
        }
        if (this.deps.apply(rule, reading.value)) {                       // not sent (MQTT hiccup): stay idle and retry next reading
          st.tripped = true; st.appliedByRule = true; st.lastActionAt = now;
        }
      } else if (isClear(rule, reading.value)) {
        st.tripped = false;
        // Undo only what this rule did, and only if nobody has changed the device since.
        if (rule.revert && st.appliedByRule && this.deps.isApplied(rule.action)) {
          if (this.deps.revert(rule, reading.value)) st.lastActionAt = now;
        }
        st.appliedByRule = false;
      }
      // While tripped and not yet clear, do nothing: a manual override by a person sticks.
    }
  }
}

// ─── AlertWatcher ────────────────────────────────────────────────────────────
export type AlertDef = Band & {
  id: string;
  field: SensorField;
  level: "warning" | "critical";
  title: string;
};

export function alertDetail(def: AlertDef, value: number): string {
  const u = FIELD_UNIT[def.field];
  return `${FIELD_LABEL[def.field]} đo được ${value}${u}, ${isUpward(def.op) ? "vượt" : "thấp hơn"} ngưỡng ${def.threshold}${u}`;
}

// Keep these in sync with the firmware's int-based sensor thresholds.
export const SENSOR_ALERTS: AlertDef[] = [
  { id: "temp-high", field: "temperature", op: ">", threshold: 30.9, clearThreshold: 30.9, level: "critical",
    title: "Nhiệt độ quá cao" },
  { id: "hum-high", field: "humidity", op: ">", threshold: 60.9, clearThreshold: 60.9, level: "warning",
    title: "Độ ẩm quá cao" },
  { id: "light-high", field: "lightLevel", op: ">", threshold: 60, clearThreshold: 60, level: "warning",
    title: "Ánh sáng quá mạnh" },
];

export class AlertWatcher {
  private tripped = new Set<string>();

  constructor(
    private defs: AlertDef[],
    private handlers: { onRaise(def: AlertDef, value?: number): void; onClear(def: AlertDef, value?: number): void },
  ) {}

  handle(reading: { field: SensorField; value: number }) {
    for (const def of this.defs) {
      if (def.field !== reading.field) continue;
      const on = this.tripped.has(def.id);
      if (!on && isTripped(def, reading.value)) this.setActive(def, true, reading.value);
      else if (on && isClear(def, reading.value)) this.setActive(def, false, reading.value);
    }
  }

  handleStatus(update: { field: SensorField; active: boolean }) {
    for (const def of this.defs) {
      if (def.field === update.field) this.setActive(def, update.active);
    }
  }

  private setActive(def: AlertDef, active: boolean, value?: number) {
    const wasActive = this.tripped.has(def.id);
    if (active === wasActive) return;

    if (active) {
      this.tripped.add(def.id);
      this.handlers.onRaise(def, value);
    } else {
      this.tripped.delete(def.id);
      this.handlers.onClear(def, value);
    }
  }
}
