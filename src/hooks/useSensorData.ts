import { useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import { bus } from "../lib/eventBus";
import type { SensorData } from "./useMqtt";

export type SensorPoint = { time: number; temperature: number | null; humidity: number | null; lightLevel: number | null };

const MAX_POINTS = 120;      // chart memory: about 1 hour at one point every 30 s
const SETTLE_MS = 1_500;     // V1, V2, V3 arrive within moments of each other; wait for the set to settle
const MIN_POINT_GAP_MS = 20_000;

/**
 * Observer of "sensor:reading". Keeps the chart history live (one point per board cycle) and saves a
 * row to sensor_readings at most once every `persistEveryMs`. No timers poll in the background:
 * work happens only when the board actually sends something.
 */
export function useSensorData(_sensorData: SensorData, enabled: boolean, persistEveryMs = 60_000) {
  const [history, setHistory] = useState<SensorPoint[]>([]);

  // Load the most recent saved history when the dashboard opens
  useEffect(() => {
    if (!enabled) { setHistory([]); return; }
    let cancelled = false;
    supabase
      .from("sensor_readings")
      .select("created_at, temperature, humidity, light_level")
      .order("created_at", { ascending: false })
      .limit(MAX_POINTS)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) { console.warn("Could not load sensor_readings (did you run supabase/schema.sql?)", error.message); return; }
        const saved = (data ?? []).reverse().map((r) => ({
          time: new Date(r.created_at as string).getTime(),
          temperature: r.temperature as number | null,
          humidity: r.humidity as number | null,
          lightLevel: r.light_level as number | null,
        }));
        // Keep any live points that arrived while the query was running
        setHistory((live) => [...saved, ...live.filter((p) => !saved.length || p.time > saved[saved.length - 1].time)].slice(-MAX_POINTS));
      });
    return () => { cancelled = true; };
  }, [enabled]);

  const lastPointAt = useRef(0);
  const lastSavedAt = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    let settle: number | undefined;
    let snapshot: SensorData | null = null;

    const flush = () => {
      const s = snapshot;
      if (!s || s.updatedAt === null) return;
      if (s.updatedAt - lastPointAt.current < MIN_POINT_GAP_MS) return;
      lastPointAt.current = s.updatedAt;
      const point: SensorPoint = { time: s.updatedAt, temperature: s.temperature, humidity: s.humidity, lightLevel: s.lightLevel };
      setHistory((prev) => [...prev.slice(-(MAX_POINTS - 1)), point]);

      if (s.updatedAt - lastSavedAt.current >= persistEveryMs) {
        lastSavedAt.current = s.updatedAt;
        supabase
          .from("sensor_readings")
          .insert({ temperature: s.temperature, humidity: s.humidity, light_level: s.lightLevel })
          .then(({ error }) => { if (error) console.warn("sensor_readings insert failed", error.message); });
      }
    };

    const off = bus.on("sensor:reading", (r) => {
      snapshot = r.snapshot;
      window.clearTimeout(settle);
      settle = window.setTimeout(flush, SETTLE_MS);
    });
    return () => { off(); window.clearTimeout(settle); };
  }, [enabled, persistEveryMs]);

  return history;
}
