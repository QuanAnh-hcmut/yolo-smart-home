// Observer that turns "silence" into events. The board publishes every ~30 s; if nothing arrives
// for `staleMs` while MQTT is connected, emit "sensor:stale"; when data returns, emit "sensor:recovered".
// It re-arms one timeout on every reading, so there is no polling loop.
import type { bus as Bus } from "./eventBus";

export function startSensorWatchdog(b: typeof Bus, staleMs = 90_000, connectedNow = true): () => void {
  let timer: number | undefined;
  let stale = false;

  const arm = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => { stale = true; b.emit("sensor:stale", { silentMs: staleMs }); }, staleMs);
  };

  const offReading = b.on("sensor:reading", ({ ts }) => {
    if (stale) { stale = false; b.emit("sensor:recovered", { ts }); }
    arm();
  });
  const offStatus = b.on("mqtt:status", (s) => {
    if (s === "connected") arm();
    else window.clearTimeout(timer); // no connection means no verdict about the board; the status badge already says so
  });

  if (connectedNow) arm();
  return () => { window.clearTimeout(timer); offReading(); offStatus(); };
}
