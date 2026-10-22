import { useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import type { SensorData } from "./useMqtt";

export type SensorPoint = { time: number; temperature: number | null; humidity: number | null; lightLevel: number | null };

/**
 * Lưu lịch sử cảm biến: cứ mỗi `intervalMs` (mặc định 60s) ghi 1 dòng vào
 * bảng sensor_readings nếu có dữ liệu mới, và giữ 60 điểm gần nhất trong state.
 */
export function useSensorData(sensorData: SensorData, enabled: boolean, intervalMs = 60_000) {
  const [history, setHistory] = useState<SensorPoint[]>([]);
  const latest = useRef(sensorData);
  const lastSaved = useRef<number | null>(null);
  latest.current = sensorData;

  // Nạp lịch sử gần nhất khi bắt đầu
  useEffect(() => {
    if (!enabled) { setHistory([]); return; }
    let cancelled = false;
    supabase
      .from("sensor_readings")
      .select("created_at, temperature, humidity, light_level")
      .order("created_at", { ascending: false })
      .limit(60)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) { console.warn("Could not load sensor_readings (did you run supabase/schema.sql?)", error.message); return; }
        setHistory(
          (data ?? []).reverse().map((r) => ({
            time: new Date(r.created_at as string).getTime(),
            temperature: r.temperature as number | null,
            humidity: r.humidity as number | null,
            lightLevel: r.light_level as number | null,
          })),
        );
      });
    return () => { cancelled = true; };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    const id = window.setInterval(() => {
      const s = latest.current;
      if (s.updatedAt === null || s.updatedAt === lastSaved.current) return;
      lastSaved.current = s.updatedAt;
      setHistory((prev) => [...prev.slice(-59), { time: s.updatedAt!, temperature: s.temperature, humidity: s.humidity, lightLevel: s.lightLevel }]);
      supabase
        .from("sensor_readings")
        .insert({ temperature: s.temperature, humidity: s.humidity, light_level: s.lightLevel })
        .then(({ error }) => { if (error) console.warn("sensor_readings insert failed", error.message); });
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [enabled, intervalMs]);

  return history;
}
