import React, { useEffect, useMemo, useState } from "react";
import { db } from "../lib/firebase";
import { ref, onValue, query, orderByChild, startAt } from "firebase/database";

const PERIOD_OPTIONS = [
  { value: "date", label: "Date" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "year", label: "Year" },
];

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const BAR_COLORS = [
  { top: "#fb7185", bottom: "#e11d48" },
  { top: "#f97316", bottom: "#ea580c" },
  { top: "#f59e0b", bottom: "#d97706" },
  { top: "#84cc16", bottom: "#65a30d" },
  { top: "#22c55e", bottom: "#16a34a" },
  { top: "#14b8a6", bottom: "#0f766e" },
  { top: "#06b6d4", bottom: "#0891b2" },
  { top: "#3b82f6", bottom: "#2563eb" },
  { top: "#6366f1", bottom: "#4338ca" },
  { top: "#8b5cf6", bottom: "#7c3aed" },
  { top: "#a855f7", bottom: "#7e22ce" },
  { top: "#ec4899", bottom: "#be185d" },
];

const CHART_W = 500;
const CHART_H = 270;
const PAD = { left: 38, right: 16, top: 16, bottom: 34 };
const EDGE_BUFFER_SECONDS = 24 * 60 * 60;
const DEFAULT_PUMP_POWER_WATTS = 60;
const DEFAULT_RATE_PER_KWH = 18;
const COST_CURRENCY = "NPR";

function toPositiveNumber(value, fallback) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

const PUMP_POWER_WATTS = toPositiveNumber(
  import.meta.env.VITE_PUMP_POWER_WATTS,
  DEFAULT_PUMP_POWER_WATTS,
);
const RATE_PER_KWH = toPositiveNumber(
  import.meta.env.VITE_ELECTRICITY_RATE_PER_KWH,
  DEFAULT_RATE_PER_KWH,
);

function formatDurationHMS(totalSeconds) {
  const safe = Math.max(0, Math.floor(totalSeconds || 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return `${h}h ${m}m ${s}s`;
}

function toEpochSeconds(d) {
  return Math.floor(d.getTime() / 1000);
}

function startOfDayEpochSeconds(d = new Date()) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return toEpochSeconds(x);
}

function startOfWeekEpochSeconds(d = new Date()) {
  const x = new Date(d);
  const day = x.getDay();
  x.setDate(x.getDate() - day); // Sunday start
  x.setHours(0, 0, 0, 0);
  return toEpochSeconds(x);
}

function startOfMonthEpochSeconds(d = new Date()) {
  const x = new Date(d.getFullYear(), d.getMonth(), 1);
  x.setHours(0, 0, 0, 0);
  return toEpochSeconds(x);
}

function startOfYearEpochSeconds(d = new Date()) {
  const x = new Date(d.getFullYear(), 0, 1);
  x.setHours(0, 0, 0, 0);
  return toEpochSeconds(x);
}

function shouldShowXAxisLabel(period, idx, total) {
  if (period === "date") return idx % 3 === 0 || idx === total - 1;
  if (period === "month")
    return idx === 0 || idx === total - 1 || (idx + 1) % 5 === 0;
  return true;
}

function formatRangeDate(ts) {
  return new Date(ts * 1000).toLocaleDateString();
}

function buildPeriodConfig(period) {
  const now = new Date();
  const nowSec = toEpochSeconds(now);

  if (period === "date") {
    return {
      period,
      startTs: startOfDayEpochSeconds(now),
      endTs: nowSec,
      labels: Array.from({ length: 24 }, (_, i) => `${i}h`),
      slotName: "hour",
      subtitle: "Hourly pump starts for today",
      totalLabel: "Total Today",
      getIndex: (tsSec) => new Date(tsSec * 1000).getHours(),
    };
  }

  if (period === "month") {
    const startTs = startOfMonthEpochSeconds(now);
    const daysInMonth = new Date(
      now.getFullYear(),
      now.getMonth() + 1,
      0,
    ).getDate();
    return {
      period,
      startTs,
      endTs: nowSec,
      labels: Array.from({ length: daysInMonth }, (_, i) => `${i + 1}`),
      slotName: "day",
      subtitle: "Daily pump starts for this month",
      totalLabel: "Total This Month",
      getIndex: (tsSec) => new Date(tsSec * 1000).getDate() - 1,
    };
  }

  if (period === "year") {
    return {
      period,
      startTs: startOfYearEpochSeconds(now),
      endTs: nowSec,
      labels: MONTH_LABELS,
      slotName: "month",
      subtitle: "Monthly pump starts for this year",
      totalLabel: "Total This Year",
      getIndex: (tsSec) => new Date(tsSec * 1000).getMonth(),
    };
  }

  return {
    period: "week",
    startTs: startOfWeekEpochSeconds(now),
    endTs: nowSec,
    labels: WEEKDAY_LABELS,
    slotName: "day",
    subtitle: "Daily pump starts from Sunday to Saturday",
    totalLabel: "Total This Week",
    getIndex: (tsSec) => new Date(tsSec * 1000).getDay(),
  };
}

export default function WeeklyPumpActivationBar() {
  const [period, setPeriod] = useState("week");
  const [readings, setReadings] = useState([]);
  const [loading, setLoading] = useState(true);

  const cfg = useMemo(() => buildPeriodConfig(period), [period]);

  useEffect(() => {
    const queryStart = Math.max(0, cfg.startTs - EDGE_BUFFER_SECONDS);
    const readingsRef = ref(db, "moisture_readings");
    const qRef = query(
      readingsRef,
      orderByChild("ts_epoch"),
      startAt(queryStart),
    );

    const unsubscribe = onValue(
      qRef,
      (snap) => {
        const arr = [];
        snap.forEach((child) => {
          const v = child.val();
          if (
            v &&
            typeof v.ts_epoch === "number" &&
            typeof v.pump_on === "boolean"
          ) {
            arr.push({ ts_epoch: v.ts_epoch, pump_on: v.pump_on });
          }
        });
        arr.sort((a, b) => a.ts_epoch - b.ts_epoch);
        setReadings(arr);
        setLoading(false);
      },
      () => setLoading(false),
    );

    return () => unsubscribe();
  }, [cfg.startTs]);

  const { counts, totalActivations, totalRunSeconds } = useMemo(() => {
    const next = Array(cfg.labels.length).fill(0);
    let prevOn = false;
    let total = 0;
    let runtime = 0;
    let runStartTs = null;

    // Determine pump state at period start using last known sample at/before start.
    for (let i = 0; i < readings.length; i += 1) {
      if (readings[i].ts_epoch <= cfg.startTs) {
        prevOn = readings[i].pump_on === true;
      } else {
        break;
      }
    }
    if (prevOn) runStartTs = cfg.startTs;

    for (let i = 0; i < readings.length; i += 1) {
      const curr = readings[i];
      if (curr.ts_epoch <= cfg.startTs || curr.ts_epoch > cfg.endTs) continue;

      const currOn = curr.pump_on === true;

      if (currOn && !prevOn) {
        runStartTs = curr.ts_epoch;
        const idx = cfg.getIndex(curr.ts_epoch);
        if (idx >= 0 && idx < next.length) {
          next[idx] += 1;
          total += 1;
        }
      }

      if (!currOn && prevOn && runStartTs !== null) {
        runtime += Math.max(0, curr.ts_epoch - runStartTs);
        runStartTs = null;
      }

      prevOn = currOn;
    }

    // If still running at period end, clip runtime to endTs.
    if (prevOn && runStartTs !== null) {
      runtime += Math.max(0, cfg.endTs - runStartTs);
    }

    return { counts: next, totalActivations: total, totalRunSeconds: runtime };
  }, [readings, cfg]);

  const maxCount = useMemo(() => Math.max(1, ...counts), [counts]);
  const innerW = CHART_W - PAD.left - PAD.right;
  const innerH = CHART_H - PAD.top - PAD.bottom;

  const bars = useMemo(() => {
    const n = counts.length;
    const gap = n > 24 ? 2 : n > 12 ? 4 : 8;
    const barW = Math.max(3, (innerW - gap * (n - 1)) / n);
    const usedW = barW * n + gap * (n - 1);
    const xStart = PAD.left + Math.max(0, (innerW - usedW) / 2);

    return counts.map((count, idx) => {
      const h = (count / maxCount) * innerH;
      const x = xStart + idx * (barW + gap);
      const y = PAD.top + innerH - h;
      return {
        idx,
        label: cfg.labels[idx],
        count,
        x,
        y,
        w: barW,
        h,
      };
    });
  }, [counts, maxCount, innerW, innerH, cfg.labels]);

  const yTicks = useMemo(() => {
    const rows = 4;
    const ticks = [];
    for (let i = 0; i <= rows; i += 1) {
      const value = Math.round((i / rows) * maxCount);
      const y = PAD.top + innerH - (i / rows) * innerH;
      ticks.push({ value, y });
    }
    return ticks;
  }, [maxCount, innerH]);

  const peak = useMemo(() => {
    const peakCount = Math.max(...counts);
    const peakIdx = counts.findIndex((v) => v === peakCount);
    return {
      label: peakCount > 0 ? cfg.labels[peakIdx] : "-",
      count: peakCount,
    };
  }, [counts, cfg.labels]);

  const totalRunText = useMemo(
    () => formatDurationHMS(totalRunSeconds),
    [totalRunSeconds],
  );

  const energyKwh = useMemo(() => {
    return (totalRunSeconds / 3600) * (PUMP_POWER_WATTS / 1000);
  }, [totalRunSeconds]);

  const runCost = useMemo(() => {
    return energyKwh * RATE_PER_KWH;
  }, [energyKwh]);

  const energyText = useMemo(() => {
    return `${energyKwh >= 1 ? energyKwh.toFixed(2) : energyKwh.toFixed(3)} kWh`;
  }, [energyKwh]);

  const costText = useMemo(() => {
    return `${COST_CURRENCY} ${runCost.toFixed(2)}`;
  }, [runCost]);

  const calcBasisText = useMemo(() => {
    return `${PUMP_POWER_WATTS}W @ ${COST_CURRENCY} ${RATE_PER_KWH.toFixed(2)}/unit (1 unit = 1 kWh)`;
  }, []);

  const periodRangeText = useMemo(() => {
    return `${formatRangeDate(cfg.startTs)} to ${formatRangeDate(cfg.endTs)}`;
  }, [cfg.startTs, cfg.endTs]);

  return (
    <section className="card compact chart-card dashboard-large-card weekly-vivid">
      <div className="chart-head chart-head-with-control">
        <div>
          <h2>Pump Activations</h2>
          <div className="chart-subtitle">{cfg.subtitle}</div>
        </div>
        <select
          className="chart-select"
          value={period}
          onChange={(e) => {
            setLoading(true);
            setPeriod(e.target.value);
          }}
          aria-label="Select activation period"
        >
          {PERIOD_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="chart-loading">Loading chart...</div>
      ) : (
        <>
          <div className="chart-metrics">
            <div className="metric-pill metric-cyan">
              <div className="metric-label">{cfg.totalLabel}</div>
              <div className="metric-value">{totalActivations}</div>
            </div>
            <div className="metric-pill metric-amber">
              <div className="metric-label">Peak {cfg.slotName}</div>
              <div className="metric-value">
                {peak.label} ({peak.count})
              </div>
            </div>
            <div className="metric-pill metric-blue">
              <div className="metric-label">Total Run Time</div>
              <div className="metric-value">{totalRunText}</div>
            </div>
          </div>

          <div className="chart-frame weekly-frame">
            <svg
              viewBox={`0 0 ${CHART_W} ${CHART_H}`}
              width="100%"
              style={{ display: "block" }}
            >
              <defs>
                <linearGradient id="barPeak" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#fde047" />
                  <stop offset="100%" stopColor="#f59e0b" />
                </linearGradient>
                {bars.map((b) => {
                  const c = BAR_COLORS[b.idx % BAR_COLORS.length];
                  return (
                    <linearGradient
                      key={b.idx}
                      id={`barSlot-${b.idx}`}
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop offset="0%" stopColor={c.top} />
                      <stop offset="100%" stopColor={c.bottom} />
                    </linearGradient>
                  );
                })}
              </defs>

              {yTicks.map((t) => (
                <g key={t.value}>
                  <line
                    x1={PAD.left}
                    y1={t.y}
                    x2={CHART_W - PAD.right}
                    y2={t.y}
                    stroke="var(--graph-grid)"
                    strokeWidth="1"
                  />
                  <text
                    x={PAD.left - 8}
                    y={t.y + 4}
                    textAnchor="end"
                    fontSize="10"
                    fill="var(--text-muted)"
                  >
                    {t.value}
                  </text>
                </g>
              ))}

              <line
                x1={PAD.left}
                y1={PAD.top}
                x2={PAD.left}
                y2={CHART_H - PAD.bottom}
                stroke="var(--border-glass)"
                strokeWidth="1.2"
              />
              <line
                x1={PAD.left}
                y1={CHART_H - PAD.bottom}
                x2={CHART_W - PAD.right}
                y2={CHART_H - PAD.bottom}
                stroke="var(--border-glass)"
                strokeWidth="1.2"
              />

              {bars.map((b) => {
                const showXLabel = shouldShowXAxisLabel(
                  cfg.period,
                  b.idx,
                  bars.length,
                );
                const showValue =
                  b.count > 0 && (showXLabel || b.count === peak.count);
                return (
                  <g key={b.idx}>
                    <rect
                      x={b.x}
                      y={b.y}
                      width={b.w}
                      height={Math.max(2, b.h)}
                      rx="8"
                      fill={
                        b.count === peak.count && peak.count > 0
                          ? "url(#barPeak)"
                          : `url(#barSlot-${b.idx})`
                      }
                      stroke="rgba(255,255,255,0.35)"
                      strokeWidth="0.6"
                    >
                      <title>{`${b.label}: ${b.count} activations`}</title>
                    </rect>
                    {showValue && (
                      <text
                        x={b.x + b.w / 2}
                        y={b.y - 6}
                        textAnchor="middle"
                        fontSize="10"
                        fill="var(--text-muted)"
                      >
                        {b.count}
                      </text>
                    )}
                    {showXLabel && (
                      <text
                        x={b.x + b.w / 2}
                        y={CHART_H - 10}
                        textAnchor="middle"
                        fontSize="10"
                        fill="var(--text-secondary)"
                      >
                        {b.label}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>

          <div className="chart-note">
            Range: {periodRangeText} | Pump runtime: {totalRunText} | Power:{" "}
            {energyText} | Cost: {costText} ({calcBasisText})
          </div>
        </>
      )}
    </section>
  );
}
