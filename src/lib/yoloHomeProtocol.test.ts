import assert from "node:assert/strict";
import test from "node:test";
import { AlertWatcher, SENSOR_ALERTS } from "./ruleEngine.ts";
import {
  manualDoorCommands,
  parseAutomationStatus,
  parseFirmwareAlert,
} from "./yoloHomeProtocol.ts";

test("parses automatic mode state from firmware topics V4-V6", () => {
  assert.deepEqual(parseAutomationStatus("V4", "Auto"), { mode: "led", enabled: true });
  assert.deepEqual(parseAutomationStatus("V5", "Manual"), { mode: "fan", enabled: false });
  assert.deepEqual(parseAutomationStatus("V6", "Auto"), { mode: "motion", enabled: true });
});

test("continues to parse legacy V13 mode state", () => {
  assert.deepEqual(parseAutomationStatus("V13", "Cua_tu_dong"), { mode: "motion", enabled: true });
});

test("parses sensor alert activation and recovery topics V18-V20", () => {
  assert.deepEqual(parseFirmwareAlert("V18", "Vuot_nguong"), { field: "lightLevel", active: true });
  assert.deepEqual(parseFirmwareAlert("V19", "An_toan"), { field: "humidity", active: false });
  assert.deepEqual(parseFirmwareAlert("V20", "Vuot_nguong"), { field: "temperature", active: true });
});

test("ignores unknown topics and payloads", () => {
  assert.equal(parseAutomationStatus("V4", "unknown"), null);
  assert.equal(parseFirmwareAlert("V19", "unknown"), null);
  assert.equal(parseFirmwareAlert("V2", "Vuot_nguong"), null);
});

test("manual door commands switch automation off before opening or locking", () => {
  assert.deepEqual(manualDoorCommands(true), [
    { topic: "V17", payload: "0" },
    { topic: "V14", payload: "1" },
  ]);
  assert.deepEqual(manualDoorCommands(false), [
    { topic: "V17", payload: "0" },
    { topic: "V14", payload: "0" },
  ]);
});

test("sensor alert thresholds match the latest firmware", () => {
  const raised: string[] = [];
  const watcher = new AlertWatcher(SENSOR_ALERTS, {
    onRaise: (def) => raised.push(def.id),
    onClear: () => {},
  });

  watcher.handle({ field: "temperature", value: 31 });
  watcher.handle({ field: "humidity", value: 61 });
  watcher.handle({ field: "lightLevel", value: 61 });

  assert.deepEqual(raised, ["temp-high", "hum-high", "light-high"]);
});

test("firmware alert status synchronizes with sensor readings without duplicates", () => {
  const raised: string[] = [];
  const cleared: string[] = [];
  const watcher = new AlertWatcher(SENSOR_ALERTS, {
    onRaise: (def) => raised.push(def.id),
    onClear: (def) => cleared.push(def.id),
  });

  watcher.handleStatus({ field: "temperature", active: true });
  watcher.handle({ field: "temperature", value: 31 });
  watcher.handleStatus({ field: "temperature", active: false });

  assert.deepEqual(raised, ["temp-high"]);
  assert.deepEqual(cleared, ["temp-high"]);
});
