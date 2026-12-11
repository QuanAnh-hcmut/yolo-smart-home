import { useCallback, useEffect, useRef, useState } from "react";
import mqtt, { type MqttClient } from "mqtt";
import { bus } from "../lib/eventBus";
import {
  manualDoorCommands,
  parseAutomationStatus,
  parseFirmwareAlert,
  TOPICS,
  type AutomationModes,
} from "../lib/yoloHomeProtocol";

export { TOPICS };
export type { AutomationModes };

// ─── Config (override in .env, see .env.example) ──────────────────────────────
const env = import.meta.env;
const BROKER_URL: string = env.VITE_MQTT_URL ?? "wss://mqtt.ohstem.vn:8084/mqtt";
const USERNAME: string = env.VITE_MQTT_USERNAME ?? "YOLO_HOME_2";
const PASSWORD: string = env.VITE_MQTT_PASSWORD ?? "";
// OhStem thường đặt topic dạng "<username>/feeds/V1". Nếu firmware của bạn dùng
// topic trần "V1" thì đặt VITE_MQTT_TOPIC_PREFIX= (rỗng) trong .env.
const PREFIX: string = env.VITE_MQTT_TOPIC_PREFIX ?? `${USERNAME}/feeds/`;

export type MqttStatus = "disconnected" | "connecting" | "connected" | "error";

export type SensorData = {
  temperature: number | null;
  humidity: number | null;
  lightLevel: number | null;
  updatedAt: number | null; // Date.now() của tin nhắn sensor gần nhất
};

const EMPTY_SENSOR: SensorData = { temperature: null, humidity: null, lightLevel: null, updatedAt: null };
const INITIAL_AUTOMATION_MODES: AutomationModes = { led: false, fan: false, motion: false };

/**
 * Owns the MQTT connection. Besides returning React state for the UI, it publishes what happens
 * on the app event bus ("mqtt:status", "sensor:reading"), so other parts of the app can observe
 * the board without being wired through props.
 */
export function useMqtt(enabled: boolean) {
  const clientRef = useRef<MqttClient | null>(null);
  const statusRef = useRef<MqttStatus>("disconnected");
  const latestRef = useRef<SensorData>(EMPTY_SENSOR);
  const [status, setStatus] = useState<MqttStatus>("disconnected");
  const [sensorData, setSensorData] = useState<SensorData>(EMPTY_SENSOR);
  const [automationModes, setAutomationModes] = useState<AutomationModes>(INITIAL_AUTOMATION_MODES);

  // Single place that changes the status, so React state and the bus never disagree.
  const updateStatus = useCallback((next: MqttStatus | ((s: MqttStatus) => MqttStatus)) => {
    const value = typeof next === "function" ? next(statusRef.current) : next;
    if (value === statusRef.current) return;
    statusRef.current = value;
    setStatus(value);
    bus.emit("mqtt:status", value);
  }, []);

  useEffect(() => {
    if (!enabled) return;

    updateStatus("connecting");
    const client = mqtt.connect(BROKER_URL, {
      username: USERNAME,
      password: PASSWORD,
      clientId: `yolohome-web-${Math.random().toString(16).slice(2, 10)}`,
      reconnectPeriod: 3000,
      connectTimeout: 10_000,
      clean: true,
    });
    clientRef.current = client;

    client.on("connect", () => {
      updateStatus("connected");
      const subscribedTopics = [
        TOPICS.temperature,
        TOPICS.humidity,
        TOPICS.light,
        TOPICS.autoLedStatus,
        TOPICS.autoFanStatus,
        TOPICS.autoDoorStatus,
        TOPICS.autoStatus,
        TOPICS.alertLight,
        TOPICS.alertHumidity,
        TOPICS.alertTemperature,
      ].map((t) => PREFIX + t);
      client.subscribe(subscribedTopics, { qos: 0 }, (err) => {
        if (err) console.warn("[MQTT] subscribe failed", err.message);
      });
    });
    client.on("reconnect", () => updateStatus("connecting"));
    client.on("close", () => updateStatus((s) => (s === "error" ? s : "disconnected")));
    client.on("offline", () => updateStatus("disconnected"));
    client.on("error", (err) => {
      console.warn("[MQTT] error", err.message);
      updateStatus("error");
    });

    client.on("message", (topic, payload) => {
      const key = topic.split("/").pop();
      const message = payload.toString().trim();
      if (!key) return;

      const modeUpdate = parseAutomationStatus(key, message);
      if (modeUpdate) {
        setAutomationModes((modes) => ({ ...modes, [modeUpdate.mode]: modeUpdate.enabled }));
        return;
      }

      const firmwareAlert = parseFirmwareAlert(key, message);
      if (firmwareAlert) {
        bus.emit("sensor:firmware-alert", firmwareAlert);
        return;
      }

      const value = Number(message);
      if (!Number.isFinite(value)) return;
      const v = Math.round(value * 10) / 10;
      const ts = Date.now();

      // Compute the next snapshot outside setState, so the bus is notified exactly once per message
      // (a state updater function can run twice in React StrictMode).
      const next: SensorData = { ...latestRef.current, updatedAt: ts };
      let field: "temperature" | "humidity" | "lightLevel";
      if (key === TOPICS.temperature) { next.temperature = v; field = "temperature"; }
      else if (key === TOPICS.humidity) { next.humidity = v; field = "humidity"; }
      else if (key === TOPICS.light) { next.lightLevel = v; field = "lightLevel"; }
      else return;

      latestRef.current = next;
      setSensorData(next);
      bus.emit("sensor:reading", { field, value: v, ts, snapshot: next });
    });

    return () => {
      client.end(true);
      clientRef.current = null;
      latestRef.current = EMPTY_SENSOR;
      updateStatus("disconnected");
      setSensorData(EMPTY_SENSOR);
    };
  }, [enabled, updateStatus]);

  /** Trả về false nếu chưa kết nối (lệnh không được gửi). */
  const publish = useCallback((topic: string, payload: string) => {
    const c = clientRef.current;
    if (!c || !c.connected) return false;
    c.publish(PREFIX + topic, payload, { qos: 0, retain: false }); // không retain, tránh mở cửa lại khi reconnect
    return true;
  }, []);

  const setLed = useCallback((on: boolean) => publish(TOPICS.led, on ? "1" : "0"), [publish]);
  const setLedColor = useCallback((hex: string) => publish(TOPICS.ledColor, hex.toLowerCase()), [publish]);
  const setFanSpeed = useCallback(
    (pct: number) => publish(TOPICS.fan, String(Math.max(0, Math.min(100, Math.round(pct))))),
    [publish],
  );
  const sendManualDoorCommand = useCallback((open: boolean) => {
    const [modeCommand, doorCommand] = manualDoorCommands(open);
    if (!publish(modeCommand.topic, modeCommand.payload)) return false;
    setAutomationModes((modes) => ({ ...modes, motion: false }));
    return publish(doorCommand.topic, doorCommand.payload);
  }, [publish]);
  const openDoor = useCallback(() => sendManualDoorCommand(true), [sendManualDoorCommand]);
  const closeDoor = useCallback(() => sendManualDoorCommand(false), [sendManualDoorCommand]);
  const setAutoLed = useCallback((enabled: boolean) => {
    const sent = publish(TOPICS.autoLed, enabled ? "1" : "0");
    if (sent) setAutomationModes((modes) => ({ ...modes, led: enabled }));
    return sent;
  }, [publish]);
  const setAutoFan = useCallback((enabled: boolean) => {
    const sent = publish(TOPICS.autoFan, enabled ? "1" : "0");
    if (sent) setAutomationModes((modes) => ({ ...modes, fan: enabled }));
    return sent;
  }, [publish]);
  const setAutoMotion = useCallback((enabled: boolean) => {
    const sent = publish(TOPICS.autoMotion, enabled ? "1" : "0");
    if (sent) setAutomationModes((modes) => ({ ...modes, motion: enabled }));
    return sent;
  }, [publish]);

  return {
    status, sensorData, automationModes, publish, setLed, setLedColor, setFanSpeed, openDoor, closeDoor,
    setAutoLed, setAutoFan, setAutoMotion,
  };
}
