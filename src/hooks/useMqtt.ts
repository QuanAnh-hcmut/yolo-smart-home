import { useCallback, useEffect, useRef, useState } from "react";
import mqtt, { type MqttClient } from "mqtt";

// ─── Config (override in .env, see .env.example) ──────────────────────────────
const env = import.meta.env;
const BROKER_URL: string = env.VITE_MQTT_URL ?? "wss://mqtt.ohstem.vn:8084/mqtt";
const USERNAME: string = env.VITE_MQTT_USERNAME ?? "YOLO_HOME_2";
const PASSWORD: string = env.VITE_MQTT_PASSWORD ?? "";
// OhStem thường đặt topic dạng "<username>/feeds/V1". Nếu firmware của bạn dùng
// topic trần "V1" thì đặt VITE_MQTT_TOPIC_PREFIX= (rỗng) trong .env.
const PREFIX: string = env.VITE_MQTT_TOPIC_PREFIX ?? `${USERNAME}/feeds/`;

// ─── Topics (từ YoloHome2.json) ───────────────────────────────────────────────
export const TOPICS = {
  temperature: "V1", // °C
  humidity: "V2", // %
  light: "V3", // 0-100
  led: "V10", // "1" / "0"
  ledColor: "V11", // "#rrggbb"
  fan: "V12", // 0-100
  door: "V14", // "A" = open
} as const;

export type MqttStatus = "disconnected" | "connecting" | "connected" | "error";

export type SensorData = {
  temperature: number | null;
  humidity: number | null;
  lightLevel: number | null;
  updatedAt: number | null; // Date.now() của tin nhắn sensor gần nhất
};

const EMPTY_SENSOR: SensorData = { temperature: null, humidity: null, lightLevel: null, updatedAt: null };

export function useMqtt(enabled: boolean) {
  const clientRef = useRef<MqttClient | null>(null);
  const [status, setStatus] = useState<MqttStatus>("disconnected");
  const [sensorData, setSensorData] = useState<SensorData>(EMPTY_SENSOR);

  useEffect(() => {
    if (!enabled) return;

    setStatus("connecting");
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
      setStatus("connected");
      const sensorTopics = [TOPICS.temperature, TOPICS.humidity, TOPICS.light].map((t) => PREFIX + t);
      client.subscribe(sensorTopics, { qos: 0 }, (err) => {
        if (err) console.warn("[MQTT] subscribe failed", err.message);
      });
    });
    client.on("reconnect", () => setStatus("connecting"));
    client.on("close", () => setStatus((s) => (s === "error" ? s : "disconnected")));
    client.on("offline", () => setStatus("disconnected"));
    client.on("error", (err) => {
      console.warn("[MQTT] error", err.message);
      setStatus("error");
    });

    client.on("message", (topic, payload) => {
      const key = topic.split("/").pop();
      const value = Number(payload.toString().trim());
      if (!Number.isFinite(value)) return;
      const v = Math.round(value * 10) / 10;
      setSensorData((prev) => {
        const next = { ...prev, updatedAt: Date.now() };
        if (key === TOPICS.temperature) next.temperature = v;
        else if (key === TOPICS.humidity) next.humidity = v;
        else if (key === TOPICS.light) next.lightLevel = v;
        else return prev;
        return next;
      });
    });

    return () => {
      client.end(true);
      clientRef.current = null;
      setStatus("disconnected");
      setSensorData(EMPTY_SENSOR);
    };
  }, [enabled]);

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
  const openDoor = useCallback(() => publish(TOPICS.door, "A"), [publish]);

  return { status, sensorData, publish, setLed, setLedColor, setFanSpeed, openDoor };
}
