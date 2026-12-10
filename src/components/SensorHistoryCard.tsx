import { useMemo, useState } from "react";
import type { SensorPoint } from "../hooks/useSensorData";

type Metric = "temperature" | "humidity" | "lightLevel";
export type Thresholds = Partial<Record<Metric, { value: number; label: string }>>;

const METRICS: Array<{ key: Metric; label: string; unit: string; minSpan: number; stroke: string; fill: string; dot: string }> = [
  { key: "temperature", label: "Nhiệt độ", unit: "°C", minSpan: 4, stroke: "stroke-rose-600", fill: "fill-rose-600/10", dot: "fill-rose-600" },
  { key: "humidity", label: "Độ ẩm", unit: "%", minSpan: 10, stroke: "stroke-sky-600", fill: "fill-sky-600/10", dot: "fill-sky-600" },
  { key: "lightLevel", label: "Ánh sáng", unit: "%", minSpan: 20, stroke: "stroke-amber-600", fill: "fill-amber-600/10", dot: "fill-amber-600" },
];

const W = 320, H = 112, PAD_X = 6, PAD_Y = 12;
const GAP_MS = 5 * 60_000; // a longer silence than this is drawn as a break, not as a straight line

const hhmm = (t: number) => new Date(t).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", hour12: false });
const fmt = (v: number) => (Math.round(v * 10) / 10).toString();

export default function SensorHistoryCard({ history, connected, thresholds = {} }: {
  history: SensorPoint[]; connected: boolean; thresholds?: Thresholds;
}) {
  const [metric, setMetric] = useState<Metric>("temperature");
  const m = METRICS.find((x) => x.key === metric)!;
  const guide = thresholds[metric];

  const chart = useMemo(() => {
    const pts = history
      .filter((p) => p[metric] !== null)
      .map((p) => ({ t: p.time, v: p[metric] as number }));
    if (pts.length === 0) return null;

    const values = pts.map((p) => p.v);
    let lo = Math.min(...values), hi = Math.max(...values);
    // Keep the guide line on the chart when the data is within reach of it
    if (guide && Math.abs(guide.value - (lo + hi) / 2) <= Math.max(m.minSpan * 2, hi - lo)) {
      lo = Math.min(lo, guide.value); hi = Math.max(hi, guide.value);
    }
    const span = Math.max(hi - lo, m.minSpan);
    const mid = (hi + lo) / 2;
    const yMin = mid - span / 2 - span * 0.1, yMax = mid + span / 2 + span * 0.1;

    const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
    const x = (t: number) => (t1 === t0 ? W / 2 : PAD_X + ((t - t0) / (t1 - t0)) * (W - PAD_X * 2));
    const y = (v: number) => PAD_Y + (1 - (v - yMin) / (yMax - yMin)) * (H - PAD_Y * 2);

    const segments: Array<Array<{ x: number; y: number }>> = [];
    pts.forEach((p, i) => {
      if (i === 0 || p.t - pts[i - 1].t > GAP_MS) segments.push([]);
      segments[segments.length - 1].push({ x: x(p.t), y: y(p.v) });
    });

    const dataMin = Math.min(...values), dataMax = Math.max(...values);
    const last = pts[pts.length - 1];
    return { segments, t0, t1, count: pts.length, dataMin, dataMax, last, lastX: x(last.t), lastY: y(last.v), guideY: guide ? y(guide.value) : null };
  }, [history, metric, guide, m.minSpan]);

  const line = (s: Array<{ x: number; y: number }>) => s.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
  const area = (s: Array<{ x: number; y: number }>) => `${line(s)} L${s[s.length - 1].x.toFixed(1)} ${H - PAD_Y} L${s[0].x.toFixed(1)} ${H - PAD_Y} Z`;

  return (
    <section aria-label="Lịch sử cảm biến" className="mt-3 rounded-2xl bg-card p-4 shadow-sm ring-1 ring-line-subtle">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-bold">Lịch sử cảm biến</p>
        {chart && chart.t1 > chart.t0 && (
          <p className="text-xs tabular-nums text-label-2">{hhmm(chart.t0)} – {hhmm(chart.t1)}</p>
        )}
      </div>

      <div className="mt-3 flex gap-2">
        {METRICS.map((x) => (
          <button key={x.key} type="button" onClick={() => setMetric(x.key)} aria-pressed={metric === x.key}
            className={`min-h-11 flex-1 rounded-full px-3 text-sm font-semibold transition
              ${metric === x.key ? "bg-ink text-on-ink" : "bg-card text-label-2 ring-1 ring-line hover:text-label"}`}>
            {x.label}
          </button>
        ))}
      </div>

      {!chart ? (
        <p className="py-8 text-center text-sm text-label-2">
          {connected ? "Chưa có số đo. Biểu đồ sẽ hiện khi board gửi dữ liệu (30 giây một lần)." : "Chờ kết nối YoloHome để vẽ biểu đồ."}
        </p>
      ) : (
        <>
          <svg viewBox={`0 0 ${W} ${H}`} className="mt-3 h-auto w-full" role="img"
            aria-label={`${m.label}: ${chart.count} số đo, thấp nhất ${fmt(chart.dataMin)}${m.unit}, cao nhất ${fmt(chart.dataMax)}${m.unit}, mới nhất ${fmt(chart.last.v)}${m.unit}${guide ? `. ${guide.label}` : ""}`}>
            <line x1={PAD_X} x2={W - PAD_X} y1={H - PAD_Y} y2={H - PAD_Y} className="stroke-line" strokeWidth="1" />
            {chart.guideY !== null && (
              <line x1={PAD_X} x2={W - PAD_X} y1={chart.guideY} y2={chart.guideY}
                className="stroke-label-2" strokeWidth="1" strokeDasharray="4 4" />
            )}
            {chart.segments.map((s, i) => s.length > 1 && (
              <g key={i}>
                <path d={area(s)} className={m.fill} />
                <path d={line(s)} fill="none" className={m.stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </g>
            ))}
            <circle cx={chart.lastX} cy={chart.lastY} r="4" className={m.dot} />
          </svg>

          {guide && (
            <p className="mt-1 flex items-center gap-2 text-xs text-label-2">
              <svg width="20" height="2" aria-hidden="true"><line x1="0" x2="20" y1="1" y2="1" className="stroke-label-2" strokeWidth="1.5" strokeDasharray="4 3" /></svg>
              {guide.label}
            </p>
          )}

          <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
            {[
              { k: "Mới nhất", v: chart.last.v },
              { k: "Thấp nhất", v: chart.dataMin },
              { k: "Cao nhất", v: chart.dataMax },
            ].map((s) => (
              <div key={s.k}>
                <dt className="text-xs text-label-2">{s.k}</dt>
                <dd className="text-sm font-bold tabular-nums">{fmt(s.v)}{m.unit}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </section>
  );
}
