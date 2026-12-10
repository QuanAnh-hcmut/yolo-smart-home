import { useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import type { SensorData } from "./useMqtt";

export type SensorPoint = { time: number; temperature: number | null; humidity: number | null; lightLevel: number | null };

const MAX_POINTS = 120;      // chart memory: about 10 minutes at one point every 5 s
const SETTLE_MS = 1_500;     // V1, V2, V3 arrive within moments of each other; wait for the set to settle
const MIN_POINT_GAP_MS = 4_000;

/**
 * Keeps chart history live (one point per board cycle) and saves a row to sensor_readings at most
 * once every `persistEveryMs`. No timers poll in the background: work happens only when the board
 * actually sends something.
 */
export function useSensorData(sensorData: SensorData, enabled: boolean, persistEveryMs = 60_000) {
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
    const pointTime = sensorData.updatedAt;
    if (!enabled || pointTime === null) return;
    const snapshot = sensorData;
    const settle = window.setTimeout(() => {
      if (pointTime - lastPointAt.current < MIN_POINT_GAP_MS) return;
      lastPointAt.current = pointTime;
      const point: SensorPoint = { time: pointTime, temperature: snapshot.temperature, humidity: snapshot.humidity, lightLevel: snapshot.lightLevel };
      setHistory((prev) => [...prev.slice(-(MAX_POINTS - 1)), point]);

      if (pointTime - lastSavedAt.current >= persistEveryMs) {
        lastSavedAt.current = pointTime;
        supabase
          .from("sensor_readings")
          .insert({ temperature: snapshot.temperature, humidity: snapshot.humidity, light_level: snapshot.lightLevel })
          .then(({ error }) => { if (error) console.warn("sensor_readings insert failed", error.message); });
      }
    }, SETTLE_MS);
    return () => window.clearTimeout(settle);
  }, [enabled, persistEveryMs, sensorData]);

  return history;
}
