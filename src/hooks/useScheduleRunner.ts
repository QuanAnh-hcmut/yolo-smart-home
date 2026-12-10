import { useEffect, useRef } from "react";

type RunnableSchedule = {
  id: string;
  time: string;
  days: string[];
  enabled: boolean;
};

export function useScheduleRunner<T extends RunnableSchedule>(
  schedules: T[],
  enabled: boolean,
  onDue: (schedule: T) => void,
) {
  const onDueRef = useRef(onDue);
  const lastRunDateById = useRef(new Map<string, string>());
  onDueRef.current = onDue;

  useEffect(() => {
    if (!enabled) return;

    const checkSchedules = () => {
      const now = new Date();
      const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][now.getDay()];
      const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

      for (const schedule of schedules) {
        if (!schedule.enabled || schedule.time !== time || !schedule.days.includes(day)) continue;
        if (lastRunDateById.current.get(schedule.id) === date) continue;

        lastRunDateById.current.set(schedule.id, date);
        onDueRef.current(schedule);
      }
    };

    checkSchedules();
    const timer = window.setInterval(checkSchedules, 1_000);
    return () => window.clearInterval(timer);
  }, [enabled, schedules]);
}
