// A tiny typed event bus: the "subject" of the Observer pattern.
// Producers (useMqtt, the watchdog) emit events; observers (rule engine, alert watcher, history,
// UI hooks) subscribe with on() and get an unsubscribe function back. Nothing here knows React.
import type { MqttStatus, SensorData } from "../hooks/useMqtt";

export type SensorField = "temperature" | "humidity" | "lightLevel";

export type SensorReading = {
  field: SensorField;   // which topic just changed (V1, V2 or V3)
  value: number;        // the new value, rounded to 1 decimal
  ts: number;           // Date.now() when the message arrived
  snapshot: SensorData; // all three latest values at that moment
};

export type AppEvents = {
  "mqtt:status": MqttStatus;
  "sensor:reading": SensorReading;
  "sensor:firmware-alert": { field: SensorField; active: boolean };
  "sensor:stale": { silentMs: number };  // no reading for a while while MQTT is connected
  "sensor:recovered": { ts: number };    // readings are flowing again after "sensor:stale"
};

export type Unsubscribe = () => void;
type Handler<T> = (payload: T) => void;

export function createBus<E extends Record<string, unknown>>() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const listeners = new Map<keyof E, Set<Handler<any>>>();

  return {
    on<K extends keyof E>(event: K, handler: Handler<E[K]>): Unsubscribe {
      let set = listeners.get(event);
      if (!set) { set = new Set(); listeners.set(event, set); }
      set.add(handler);
      return () => { set!.delete(handler); };
    },
    emit<K extends keyof E>(event: K, payload: E[K]): void {
      const set = listeners.get(event);
      if (!set) return;
      // Copy first so an observer that unsubscribes while handling does not skip the next one;
      // one failing observer must never stop the others.
      for (const handler of [...set]) {
        try { handler(payload); } catch (err) { console.error(`[bus] observer of "${String(event)}" threw`, err); }
      }
    },
  };
}

export const bus = createBus<AppEvents>();
