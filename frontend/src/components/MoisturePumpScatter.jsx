import React, { useEffect, useMemo, useState } from "react";
import { db } from "../lib/firebase";
import {
  ref,
  onValue,
  query,
  orderByChild,
  limitToLast,
} from "firebase/database";

const READING_LIMIT = 600;
const RAW_MIN = 0;
const RAW_MAX = 4095;
const CHART_W = 500;
const CHART_H = 260;
const PAD = { left: 48, right: 20, top: 16, bottom: 38 };
const MOIST_MAX = 2000;
const WARNING_MAX = 3000;
const X_TICKS = [0, 1000, 2000, 3000, 4095];
const INNER_W = CHART_W - PAD.left - PAD.right;
const INNER_H = CHART_H - PAD.top - PAD.bottom;

function rawToX(raw) {
  return PAD.left + ((raw - RAW_MIN) / (RAW_MAX - RAW_MIN)) * INNER_W;
}

function getPointColor(status, raw) {
  const s = String(status || "").toUpperCase();
  if (s === "RED" || raw >= 3000) return "#ef4444";
  if (s === "YELLOW" || (raw >= 2000 && raw < 3000)) return "#f59e0b";
  return "#22c55e";
}

function buildPumpRuns(readings) {
  const runs = [];
  if (!readings.length) return runs;

  let inRun = false;
  let runStartTs = null;
  let runStartRaw = null;
  let runStartStatus = null;

  for (let i = 0; i < readings.length; i += 1) {
    const curr = readings[i];
    const prev = i > 0 ? readings[i - 1] : null;

    const currOn = curr.pump_on === true;
    const prevOn = prev?.pump_on === true;

    if (!inRun && currOn && !prevOn) {
      inRun = true;
      runStartTs = curr.ts_epoch;
      runStartRaw = typeof curr.raw === "number" ? curr.raw : null;
      runStartStatus = curr.status;
    }

    if (inRun && !currOn) {
      const endTs = curr.ts_epoch;
      const durationSec = Math.max(0, endTs - runStartTs);
      if (durationSec > 0 && typeof runStartRaw === "number") {
        runs.push({
          moisture: runStartRaw,
          durationSec,
          status: runStartStatus,
          startTs: runStartTs,
        });
      }
      inRun = false;
      runStartTs = null;
      runStartRaw = null;
      runStartStatus = null;
    }
  }

  if (inRun) {
    const endTs = readings[readings.length - 1].ts_epoch;
    const durationSec = Math.max(0, endTs - runStartTs);
    if (durationSec > 0 && typeof runStartRaw === "number") {
      runs.push({
        moisture: runStartRaw,
        durationSec,
        status: runStartStatus,
        startTs: runStartTs,
      });
    }
  }

  return runs;
}

export default function MoisturePumpScatter() {
  const [readings, setReadings] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const readingsRef = ref(db, "moisture_readings");
    const qRef = query(readingsRef, orderByChild("ts_epoch"), limitToLast(READING_LIMIT));

    const unsubscribe = onValue(
      qRef,
      (snap) => {
        const arr = [];
        snap.forEach((child) => {
          const v = child.val();
          if (
            v &&
            typeof v.ts_epoch === "number" &&
            typeof v.raw === "number" &&
            typeof v.pump_on === "boolean"
          ) {
            arr.push({
              raw: v.raw,
              status: v.status,
              pump_on: v.pump_on,
              ts_epoch: v.ts_epoch,
            });
          }
        });
        arr.sort((a, b) => a.ts_epoch - b.ts_epoch);
        setReadings(arr);
        setLoading(false);
      },
      () => setLoading(false),
    );

    return () => unsubscribe();
  }, []);

  const points = useMemo(() => buildPumpRuns(readings), [readings]);

  const yMax = useMemo(() => {
    if (!points.length) return 60;
    const maxVal = Math.max(...points.map((p) => p.durationSec));
    const scaled = Math.ceil((maxVal * 1.15) / 10) * 10;
    return Math.max(30, scaled);
  }, [points]);

  const plotted = useMemo(() => {
    return points.map((p) => {
      const x = rawToX(p.moisture);
      const y = PAD.top + (1 - p.durationSec / yMax) * INNER_H;
      return { ...p, x, y };
    });
  }, [points, yMax]);

  const yTicks = useMemo(() => {
    const rows = 4;
    const ticks = [];
    for (let i = 0; i <= rows; i += 1) {
      const value = Math.round((i / rows) * yMax);
      const y = PAD.top + INNER_H - (i / rows) * INNER_H;
      ticks.push({ value, y });
    }
    return ticks;
  }, [yMax]);

  const stats = useMemo(() => {
    if (!points.length) {
      return {
        runCount: 0,
        avgSec: 0,
        maxSec: 0,
        maxPoint: null,
      };
    }

    const totalSec = points.reduce((sum, p) => sum + p.durationSec, 0);
    const maxPoint = points.reduce((maxP, p) => {
      if (!maxP || p.durationSec > maxP.durationSec) return p;
      return maxP;
    }, null);

    return {
      runCount: points.length,
      avgSec: Math.round(totalSec / points.length),
      maxSec: maxPoint?.durationSec || 0,
      maxPoint,
    };
  }, [points]);

  const moistZoneEnd = rawToX(MOIST_MAX);
  const warningZoneEnd = rawToX(WARNING_MAX);

  return (
    <section className="card compact chart-card scatter-vivid">
      <div className="chart-head">
        <div>
          <h2>Moisture vs Pump Duration</h2>
          <div className="chart-subtitle">
            Each point is one completed pump run from recent sensor data
          </div>
        </div>
      </div>

      {loading ? (
        <div className="chart-loading">
          Loading chart...
        </div>
      ) : points.length === 0 ? (
        <div className="chart-empty">
          No completed pump runs found in recent readings.
        </div>
      ) : (
        <>
          <div className="chart-metrics">
            <div className="metric-pill metric-green">
              <div className="metric-label">Runs</div>
              <div className="metric-value">{stats.runCount}</div>
            </div>
            <div className="metric-pill metric-orange">
              <div className="metric-label">Avg Duration</div>
              <div className="metric-value">{stats.avgSec}s</div>
            </div>
            <div className="metric-pill metric-rose">
              <div className="metric-label">Longest Run</div>
              <div className="metric-value">{stats.maxSec}s</div>
            </div>
          </div>

          <div className="chart-frame scatter-frame">
            <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} width="100%" style={{ display: "block" }}>
              <rect
                x={PAD.left}
                y={PAD.top}
                width={moistZoneEnd - PAD.left}
                height={INNER_H}
                fill="rgba(34, 197, 94, 0.09)"
              />
              <rect
                x={moistZoneEnd}
                y={PAD.top}
                width={warningZoneEnd - moistZoneEnd}
                height={INNER_H}
                fill="rgba(245, 158, 11, 0.08)"
              />
              <rect
                x={warningZoneEnd}
                y={PAD.top}
                width={CHART_W - PAD.right - warningZoneEnd}
                height={INNER_H}
                fill="rgba(239, 68, 68, 0.08)"
              />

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
                    fontSize="10"
                    textAnchor="end"
                    fill="var(--text-muted)"
                  >
                    {t.value}s
                  </text>
                </g>
              ))}

              {X_TICKS.map((val) => (
                <g key={val}>
                  <line
                    x1={rawToX(val)}
                    y1={PAD.top}
                    x2={rawToX(val)}
                    y2={CHART_H - PAD.bottom}
                    stroke="var(--graph-grid)"
                    strokeWidth="1"
                    opacity="0.5"
                  />
                  <text
                    x={rawToX(val)}
                    y={CHART_H - 16}
                    fontSize="10"
                    textAnchor="middle"
                    fill="var(--text-muted)"
                  >
                    {val}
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

              {plotted.map((p) => (
                <circle
                  key={`${p.startTs}-${p.durationSec}`}
                  cx={p.x}
                  cy={p.y}
                  r="4"
                  fill={getPointColor(p.status, p.moisture)}
                  stroke="var(--graph-dot-stroke)"
                  strokeWidth="1"
                  opacity="1"
                >
                  <title>{`Moisture: ${p.moisture}, Duration: ${p.durationSec}s`}</title>
                </circle>
              ))}

              {stats.maxPoint && (
                <g>
                  <circle
                    cx={rawToX(stats.maxPoint.moisture)}
                    cy={PAD.top + (1 - stats.maxPoint.durationSec / yMax) * INNER_H}
                    r="8"
                    fill="none"
                    stroke="#10b981"
                    strokeWidth="2"
                  />
                  <text
                    x={rawToX(stats.maxPoint.moisture)}
                    y={PAD.top + (1 - stats.maxPoint.durationSec / yMax) * INNER_H - 10}
                    fontSize="10"
                    textAnchor="middle"
                    fill="var(--accent-primary)"
                  >
                    Peak
                  </text>
                </g>
              )}

              <text
                x={PAD.left + INNER_W / 2}
                y={CHART_H - 3}
                fontSize="11"
                textAnchor="middle"
                fill="var(--text-muted)"
              >
                Soil Moisture (raw)
              </text>
              <text
                x="14"
                y={PAD.top + INNER_H / 2}
                transform={`rotate(-90 14 ${PAD.top + INNER_H / 2})`}
                fontSize="11"
                textAnchor="middle"
                fill="var(--text-muted)"
              >
                Pump Duration (seconds)
              </text>
            </svg>
          </div>

          <div className="scatter-legend">
            <span className="scatter-legend-item">
              <span className="scatter-dot moist"></span>Moist Zone (0-2000)
            </span>
            <span className="scatter-legend-item">
              <span className="scatter-dot dry"></span>Dry Zone (2000-3000)
            </span>
            <span className="scatter-legend-item">
              <span className="scatter-dot warn"></span>Warning Zone (3000+)
            </span>
          </div>

          <div className="chart-note">
            Data window: last {readings.length} sensor readings
          </div>
        </>
      )}
    </section>
  );
}
