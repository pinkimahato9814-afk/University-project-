import React, { useEffect, useMemo, useRef, useState } from "react";
import { auth, db } from "../lib/firebase";
import {
  ref,
  onValue,
  query,
  orderByChild,
  limitToLast,
} from "firebase/database";

const API_BASE_URL = import.meta.env.VITE_BACKEND_URL || "http://localhost:5000";
const ALERT_WHATSAPP_TO = import.meta.env.VITE_ALERT_WHATSAPP_TO || "";
const ALERT_EMAIL_TO = import.meta.env.VITE_ALERT_EMAIL_TO || "";
const PROBE_OUT_EMAIL_SUBJECT = "Critical Alert: Soil Probe Out of Soil";
const ALERT_INITIAL_DELAY_MS = 5000;
const ALERT_REPEAT_INTERVAL_MS = 15000;
const ALERT_SOURCE = "Smart Irrigation Dashboard";

function isValidWhatsappTarget(value) {
  const raw = String(value || "").trim();
  if (!raw || raw.includes("@")) return false;
  const cleaned = raw.replace(/^whatsapp:/i, "").replace(/\s+/g, "");
  return /^\+\d{8,15}$/.test(cleaned);
}

function isValidEmailTarget(value) {
  const raw = String(value || "").trim();
  if (!raw) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw);
}

async function postNotification(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.success) {
    throw new Error(data?.error || `HTTP ${response.status}`);
  }

  return data;
}

function formatReadingTime(reading) {
  if (reading?.ts_iso) return String(reading.ts_iso);
  if (typeof reading?.ts_epoch === "number") {
    return new Date(reading.ts_epoch * 1000).toLocaleString();
  }
  return new Date().toLocaleString();
}

function getMoistureDetails(reading) {
  const rawValue = typeof reading?.raw === "number" ? reading.raw : null;
  if (rawValue === null) {
    return { rawLabel: "n/a", percentLabel: "n/a" };
  }

  const percentage = Math.round((rawValue / 4095) * 100);
  return {
    rawLabel: String(rawValue),
    percentLabel: `${percentage}%`,
  };
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function buildProfessionalProbeAlert(reading, notifiedUserEmail) {
  const { rawLabel, percentLabel } = getMoistureDetails(reading);
  const sensorStatus = String(reading?.status || "YELLOW").toUpperCase();
  const pumpStatus = reading?.pump_on ? "ON" : "OFF";
  const detectedAt = formatReadingTime(reading);
  const alertSentAt = new Date().toLocaleString();
  const recipientLabel = notifiedUserEmail || "Default notification recipient";

  const whatsappMessage = [
    "ALERT: Probe Out of Soil",
    "Severity: HIGH",
    `Sensor Status: ${sensorStatus}`,
    `Moisture: ${percentLabel} (raw ${rawLabel})`,
    `Pump: ${pumpStatus}`,
    `Detected At: ${detectedAt}`,
    `Alert Sent At: ${alertSentAt}`,
    "Action: Reinsert the probe and check wiring.",
  ].join("\n");

  const emailText = [
    "Smart Irrigation - Critical Alert",
    "",
    "The soil probe has remained out of soil for more than 5 seconds.",
    "",
    `Sensor Status: ${sensorStatus}`,
    `Moisture Reading: ${percentLabel} (raw ${rawLabel})`,
    `Pump Status: ${pumpStatus}`,
    `Detected At: ${detectedAt}`,
    `Alert Sent At: ${alertSentAt}`,
    `Notified User: ${recipientLabel}`,
    "",
    "Recommended Action:",
    "1. Reinsert probe properly into soil.",
    "2. Check probe connector and wire continuity.",
    "3. Confirm dashboard status returns to GREEN.",
    "",
    `Source: ${ALERT_SOURCE}`,
  ].join("\n");

  const emailHtml = `
    <div style="font-family:Segoe UI,Arial,sans-serif;color:#0f172a;max-width:640px;margin:0 auto;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden">
      <div style="background:#b91c1c;color:#ffffff;padding:14px 18px;font-size:18px;font-weight:700">Critical Alert: Probe Out of Soil</div>
      <div style="padding:16px 18px;background:#f8fafc">
        <p style="margin:0 0 12px 0;font-size:14px;line-height:1.5">
          The soil probe has remained out of soil for more than 5 seconds and requires immediate attention.
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:14px;background:#ffffff;border:1px solid #e2e8f0">
          <tr><td style="padding:10px;border-bottom:1px solid #e2e8f0;font-weight:600">Severity</td><td style="padding:10px;border-bottom:1px solid #e2e8f0">HIGH</td></tr>
          <tr><td style="padding:10px;border-bottom:1px solid #e2e8f0;font-weight:600">Sensor Status</td><td style="padding:10px;border-bottom:1px solid #e2e8f0">${escapeHtml(sensorStatus)}</td></tr>
          <tr><td style="padding:10px;border-bottom:1px solid #e2e8f0;font-weight:600">Moisture Reading</td><td style="padding:10px;border-bottom:1px solid #e2e8f0">${escapeHtml(percentLabel)} (raw ${escapeHtml(rawLabel)})</td></tr>
          <tr><td style="padding:10px;border-bottom:1px solid #e2e8f0;font-weight:600">Pump Status</td><td style="padding:10px;border-bottom:1px solid #e2e8f0">${escapeHtml(pumpStatus)}</td></tr>
          <tr><td style="padding:10px;border-bottom:1px solid #e2e8f0;font-weight:600">Detected At</td><td style="padding:10px;border-bottom:1px solid #e2e8f0">${escapeHtml(detectedAt)}</td></tr>
          <tr><td style="padding:10px;border-bottom:1px solid #e2e8f0;font-weight:600">Alert Sent At</td><td style="padding:10px;border-bottom:1px solid #e2e8f0">${escapeHtml(alertSentAt)}</td></tr>
          <tr><td style="padding:10px;font-weight:600">Notified User</td><td style="padding:10px">${escapeHtml(recipientLabel)}</td></tr>
        </table>
        <div style="margin-top:14px;padding:12px;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px">
          <div style="font-weight:700;margin-bottom:6px">Recommended Action</div>
          <ol style="margin:0;padding-left:20px;line-height:1.5">
            <li>Reinsert probe properly into soil.</li>
            <li>Check probe connector and wire continuity.</li>
            <li>Confirm dashboard status returns to GREEN.</li>
          </ol>
        </div>
        <p style="margin:14px 0 0 0;font-size:12px;color:#475569">Source: ${escapeHtml(ALERT_SOURCE)}</p>
      </div>
    </div>
  `;

  return {
    whatsappMessage,
    emailText,
    emailHtml,
    emailSubject: PROBE_OUT_EMAIL_SUBJECT,
  };
}

export default function SensorView() {
  const [latest, setLatest] = useState(null);
  const [history, setHistory] = useState([]);
  const [status, setStatus] = useState("Connecting...");
  const latestReadingRef = useRef(null);
  const outOfSoilInitialTimerRef = useRef(null);
  const outOfSoilRepeatIntervalRef = useRef(null);
  const isSendingOutOfSoilAlertRef = useRef(false);

  useEffect(() => {
    const readingsRef = ref(db, "moisture_readings");
    const q = query(readingsRef, orderByChild("ts_epoch"), limitToLast(10));

    const unsubscribe = onValue(
      q,
      (snap) => {
        if (!snap.exists()) {
          setStatus("No data available");
          return;
        }

        const arr = [];
        snap.forEach((child) => {
          arr.push(child.val());
        });
        arr.sort((a, b) => a.ts_epoch - b.ts_epoch);

        if (arr.length > 0) {
          const newest = arr[arr.length - 1];
          setLatest(newest);
          latestReadingRef.current = newest;
          setHistory(arr);
          setStatus("Connected");
        }
      },
      () => {
        setStatus("Error");
      },
    );

    return () => unsubscribe();
  }, []);

  const trend = useMemo(() => {
    if (history.length < 2) return null;
    const first = history[0].raw;
    const last = history[history.length - 1].raw;
    const diff = last - first;
    if (Math.abs(diff) < 50) return { dir: "stable", color: "var(--text-muted)" };
    if (diff > 0) return { dir: "drying", color: "#f87171" };
    return { dir: "wetting", color: "#4ade80" };
  }, [history]);

  useEffect(() => {
    const sensorStatus = String(latest?.status || "").toUpperCase();
    const isOutOfSoil = sensorStatus === "YELLOW";

    const sendOutOfSoilAlerts = async () => {
      if (isSendingOutOfSoilAlertRef.current) {
        return;
      }

      isSendingOutOfSoilAlertRef.current = true;
      try {
        const loggedInUserEmail = String(auth.currentUser?.email || "").trim();
        const alertContent = buildProfessionalProbeAlert(latestReadingRef.current, loggedInUserEmail);

        const whatsappPayload = { message: alertContent.whatsappMessage };
        if (isValidWhatsappTarget(ALERT_WHATSAPP_TO)) {
          whatsappPayload.to = ALERT_WHATSAPP_TO;
        } else if (ALERT_WHATSAPP_TO) {
          console.warn("Invalid VITE_ALERT_WHATSAPP_TO format. Falling back to backend default.");
        }

        const emailPayload = {
          subject: alertContent.emailSubject,
          message: alertContent.emailText,
          html: alertContent.emailHtml,
        };
        if (isValidEmailTarget(loggedInUserEmail)) {
          emailPayload.to = loggedInUserEmail;
        } else if (isValidEmailTarget(ALERT_EMAIL_TO)) {
          emailPayload.to = ALERT_EMAIL_TO;
        } else if (ALERT_EMAIL_TO) {
          console.warn(
            "Invalid VITE_ALERT_EMAIL_TO format and no valid logged-in user email. Falling back to backend default."
          );
        }

        const [whatsappResult, emailResult] = await Promise.allSettled([
          postNotification(`${API_BASE_URL}/api/watsappmessage`, whatsappPayload),
          postNotification(`${API_BASE_URL}/api/emailmessage`, emailPayload),
        ]);

        if (whatsappResult.status === "fulfilled") {
          console.log("WhatsApp out-of-soil alert sent");
        } else {
          console.error("Failed to send out-of-soil WhatsApp alert:", whatsappResult.reason?.message);
        }

        if (emailResult.status === "fulfilled") {
          console.log("Email out-of-soil alert sent");
        } else {
          console.error("Failed to send out-of-soil email alert:", emailResult.reason?.message);
        }
      } catch (error) {
        console.error("Failed to send out-of-soil alerts:", error.message);
      } finally {
        isSendingOutOfSoilAlertRef.current = false;
      }
    };

    if (isOutOfSoil) {
      if (
        !outOfSoilInitialTimerRef.current &&
        !outOfSoilRepeatIntervalRef.current &&
        !isSendingOutOfSoilAlertRef.current
      ) {
        outOfSoilInitialTimerRef.current = setTimeout(() => {
          outOfSoilInitialTimerRef.current = null;
          sendOutOfSoilAlerts();
          outOfSoilRepeatIntervalRef.current = setInterval(() => {
            sendOutOfSoilAlerts();
          }, ALERT_REPEAT_INTERVAL_MS);
        }, ALERT_INITIAL_DELAY_MS);
      }
    } else {
      if (outOfSoilInitialTimerRef.current) {
        clearTimeout(outOfSoilInitialTimerRef.current);
        outOfSoilInitialTimerRef.current = null;
      }
      if (outOfSoilRepeatIntervalRef.current) {
        clearInterval(outOfSoilRepeatIntervalRef.current);
        outOfSoilRepeatIntervalRef.current = null;
      }
      isSendingOutOfSoilAlertRef.current = false;
    }

    return () => {
      if (outOfSoilInitialTimerRef.current) {
        clearTimeout(outOfSoilInitialTimerRef.current);
        outOfSoilInitialTimerRef.current = null;
      }
      if (outOfSoilRepeatIntervalRef.current) {
        clearInterval(outOfSoilRepeatIntervalRef.current);
        outOfSoilRepeatIntervalRef.current = null;
      }
    };
  }, [latest?.status]);

  if (!latest) {
    return (
      <section className="card compact chart-card dashboard-large-card status-uniform-card">
        <div className="chart-head">
          <div>
            <h2>Soil Sensor</h2>
            <div className="chart-subtitle">Live moisture status and trend</div>
          </div>
        </div>
        <div className="chart-empty">{status}</div>
      </section>
    );
  }

  const { raw, status: sensorStatus, ts_iso, ts_epoch, pump_on } = latest;
  const percentage = Math.round((raw / 4095) * 100);

  const statusConfig = {
    GREEN: {
      class: "green",
      icon: "💧",
      label: "Optimal",
      desc: "Moisture level is good",
    },
    RED: { class: "red", icon: "🔥", label: "Dry", desc: "Needs water" },
    YELLOW: {
      class: "yellow",
      icon: "⚠️",
      label: "Warning",
      desc: "Check sensor",
    },
  };
  const config = statusConfig[sensorStatus] || statusConfig.GREEN;

  return (
    <section
      className={`card compact chart-card dashboard-large-card status-uniform-card ${config.class === "green" ? "sensor-optimal" : ""}`}
    >
      <div className="chart-head">
        <div>
          <h2>Soil Sensor</h2>
          <div className="chart-subtitle">Live moisture status and trend</div>
        </div>
      </div>

      <div className="chart-metrics">
        <div className="metric-pill metric-green">
          <div className="metric-label">Moisture</div>
          <div className="metric-value">{percentage}%</div>
        </div>
        <div className="metric-pill metric-blue">
          <div className="metric-label">Raw Reading</div>
          <div className="metric-value">{raw}</div>
        </div>
        <div className="metric-pill metric-amber">
          <div className="metric-label">Trend</div>
          <div className="metric-value" style={trend ? { color: trend.color } : undefined}>
            {trend ? trend.dir : "n/a"}
          </div>
        </div>
      </div>

      <div className="chart-frame status-frame">
        <div className={`status-panel fill-panel ${config.class}`}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
            }}
          >
            <div>
              <div style={{ fontSize: "2rem" }}>{config.icon}</div>
              <div
                style={{
                  fontSize: "1.3rem",
                  fontWeight: 700,
                  marginTop: "0.25rem",
                }}
              >
                {config.label}
              </div>
              <div style={{ fontSize: "0.8rem", opacity: 0.85 }}>{config.desc}</div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: "1.8rem", fontWeight: 700 }}>{percentage}%</div>
              <div style={{ fontSize: "0.75rem", opacity: 0.8 }}>Raw: {raw}</div>
            </div>
          </div>

          <div
            style={{
              marginTop: "1rem",
              height: "6px",
              background: "rgba(255,255,255,0.2)",
              borderRadius: "3px",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: `${100 - percentage}%`,
                height: "100%",
                background: "rgba(255,255,255,0.8)",
                borderRadius: "3px",
                transition: "width 0.5s",
              }}
            ></div>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: "0.5rem",
              marginTop: "1rem",
              paddingTop: "0.75rem",
              borderTop: "1px solid rgba(255,255,255,0.15)",
            }}
          >
            <div>
              <div
                style={{
                  fontSize: "0.65rem",
                  opacity: 0.7,
                  textTransform: "uppercase",
                }}
              >
                Pump
              </div>
              <div style={{ fontSize: "0.9rem", fontWeight: 600 }}>
                {pump_on ? "Active" : "Idle"}
              </div>
            </div>
            <div>
              <div
                style={{
                  fontSize: "0.65rem",
                  opacity: 0.7,
                  textTransform: "uppercase",
                }}
              >
                Trend
              </div>
              <div style={{ fontSize: "0.9rem", fontWeight: 600 }}>
                {trend ? <span style={{ color: trend.color }}>{trend.dir}</span> : "-"}
              </div>
            </div>
            <div style={{ gridColumn: "1 / -1" }}>
              <div
                style={{
                  fontSize: "0.65rem",
                  opacity: 0.7,
                  textTransform: "uppercase",
                }}
              >
                Updated
              </div>
              <div style={{ fontSize: "0.85rem" }}>
                {ts_iso || new Date(ts_epoch * 1000).toLocaleString()}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
