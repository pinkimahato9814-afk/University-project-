import React, { useEffect, useMemo, useState } from "react";

const API_BASE_URL = import.meta.env.VITE_BACKEND_URL || "http://localhost:5000";

function formatDateTime(value) {
  if (!value) return "Never";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Invalid time";
  return date.toLocaleString();
}

function toCount(value) {
  return typeof value === "number" ? value : 0;
}

function sumRouteHits(routeHits, keys) {
  return keys.reduce((total, key) => total + toCount(routeHits?.[key]), 0);
}

function ChannelBlock({ title, channelStats, routeHits }) {
  const attempted = toCount(channelStats?.attempted);
  const success = toCount(channelStats?.success);
  const failed = toCount(channelStats?.failed);
  const target = channelStats?.lastTo || "Not set";
  const status = channelStats?.lastStatus || "idle";

  return (
    <div
      style={{
        background: "var(--bg-secondary)",
        border: "1px solid var(--border-glass)",
        borderRadius: "12px",
        padding: "0.9rem",
      }}
    >
      <div style={{ fontSize: "0.9rem", fontWeight: 700, marginBottom: "0.5rem" }}>{title}</div>
      <div style={{ fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.25rem" }}>
        Destination
      </div>
      <div style={{ fontSize: "0.86rem", wordBreak: "break-word", marginBottom: "0.6rem" }}>
        {target}
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
          gap: "0.5rem",
          marginBottom: "0.6rem",
        }}
      >
        <div>
          <div style={{ fontSize: "0.68rem", color: "var(--text-muted)" }}>Tried</div>
          <div style={{ fontSize: "1rem", fontWeight: 700 }}>{attempted}</div>
        </div>
        <div>
          <div style={{ fontSize: "0.68rem", color: "var(--text-muted)" }}>Sent</div>
          <div style={{ fontSize: "1rem", fontWeight: 700, color: "#22c55e" }}>{success}</div>
        </div>
        <div>
          <div style={{ fontSize: "0.68rem", color: "var(--text-muted)" }}>Failed</div>
          <div style={{ fontSize: "1rem", fontWeight: 700, color: "#ef4444" }}>{failed}</div>
        </div>
      </div>

      <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
        Last status: <span style={{ color: "var(--text-primary)" }}>{status}</span>
      </div>
      <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
        Last sent: <span style={{ color: "var(--text-primary)" }}>{formatDateTime(channelStats?.lastSentAt)}</span>
      </div>
      <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
        Route hits: <span style={{ color: "var(--text-primary)" }}>{routeHits}</span>
      </div>
    </div>
  );
}

export default function NotificationMonitor() {
  const [stats, setStats] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;

    const loadStats = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/api/notification-stats`);
        const data = await response.json().catch(() => null);
        if (!response.ok || !data?.success) {
          throw new Error(data?.error || `HTTP ${response.status}`);
        }

        if (!active) return;
        setStats(data);
        setError("");
      } catch (err) {
        if (!active) return;
        setError(err.message || "Failed to load notification stats");
      } finally {
        if (active) setLoading(false);
      }
    };

    loadStats();
    const intervalId = setInterval(loadStats, 3000);

    return () => {
      active = false;
      clearInterval(intervalId);
    };
  }, []);

  const whatsappRouteHits = useMemo(
    () =>
      sumRouteHits(stats?.routeHits, [
        "POST /watsapmessage",
        "POST /watsappmessage",
        "POST /whatsappmessage",
        "POST /api/watsapmessage",
        "POST /api/watsappmessage",
        "POST /api/whatsappmessage",
      ]),
    [stats]
  );

  const emailRouteHits = useMemo(
    () =>
      sumRouteHits(stats?.routeHits, [
        "POST /emailmessage",
        "POST /api/emailmessage",
      ]),
    [stats]
  );

  return (
    <section className="card compact chart-card dashboard-large-card status-uniform-card">
      <div className="chart-head">
        <div>
          <h2>Notification Monitor</h2>
          <div className="chart-subtitle">Where alerts were sent and how many times</div>
        </div>
      </div>

      {loading && !stats ? (
        <div className="chart-empty">Loading notification stats...</div>
      ) : (
        <>
          {error ? (
            <div style={{ marginBottom: "0.75rem", color: "#ef4444", fontSize: "0.8rem" }}>
              Stats fetch error: {error}
            </div>
          ) : null}

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))",
              gap: "0.75rem",
              marginBottom: "0.75rem",
            }}
          >
            <ChannelBlock
              title="WhatsApp"
              channelStats={stats?.whatsapp}
              routeHits={whatsappRouteHits}
            />
            <ChannelBlock title="Email" channelStats={stats?.email} routeHits={emailRouteHits} />
          </div>

          <div style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
            Server started: {formatDateTime(stats?.serverStartedAt)}
          </div>
          <div style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
            Last stats update: {formatDateTime(stats?.generatedAt)}
          </div>
          <div style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
            Total sent: {toCount(stats?.totals?.success)} | Total failed: {toCount(stats?.totals?.failed)}
          </div>
        </>
      )}
    </section>
  );
}
