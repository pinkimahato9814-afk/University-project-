import React, { useEffect, useState } from "react";
import { db } from "../lib/firebase";
import { onValue, ref } from "firebase/database";



function formatPercent(value) {
  if (typeof value !== "number") return "-";
  const clampedValue = Math.max(0, Math.min(100, value));
  return `${clampedValue}%`;
}





export default function WeatherDecisionCard() {
  const [decision, setDecision] = useState(null);
  const [status, setStatus] = useState("Loading");

  useEffect(() => {
    const weatherRef = ref(db, "weather_decisions/latest");
    const unsubscribe = onValue(
      weatherRef,
      (snap) => {
        if (!snap.exists()) {
          setDecision(null);
          setStatus("No weather decision yet");
          return;
        }

        setDecision(snap.val());
        setStatus("Connected");
      },
      () => {
        setStatus("Error");
      },
    );

    return () => unsubscribe();
  }, []);

  const blockedByRain = decision?.pump_off_due_to_rain === true;
  const pumpOn = decision?.pump_on === true;
  const rainProbability =
    typeof decision?.rain_probability === "number" ? decision.rain_probability : null;
  const rainExpected =
    typeof decision?.rain_expected === "boolean"
      ? decision.rain_expected
      : null;
  const forecastTime = decision?.forecast_time || "Next 1 Hour";
  const source = decision?.source || "Weather API";
  const panelClass = blockedByRain ? "yellow" : pumpOn ? "blue" : "gray";
  const forecastStatus = decision ? "Weather Forecast" : status;

  return (
    <section
      className={`card compact chart-card dashboard-large-card status-uniform-card ${blockedByRain ? "weather-blocked" : ""}`}
    >
      <div className="chart-head">
        <div>
          <h2>Weather Forecast</h2>
          <div className="chart-subtitle">Next 1 hour rain data from API</div>
        </div>
      </div>

      <div className="chart-metrics">
        <div className="metric-pill metric-amber">
          <div className="metric-label">Rain Probability</div>
          <div className="metric-value">
            {formatPercent(rainProbability)}
          </div>
        </div>
        <div className="metric-pill metric-blue">
          <div className="metric-label">Forecast Time</div>
          <div className="metric-value">{forecastTime}</div>
        </div>
        <div className="metric-pill metric-cyan">
          <div className="metric-label">Rain Expected</div>
          <div className="metric-value">
            {rainExpected === null ? "-" : rainExpected ? "Yes" : "No"}
          </div>
        </div>
      </div>

      <div className="chart-frame status-frame">
        <div className={`status-panel fill-panel ${panelClass}`}>
          <div style={{ fontSize: "1.25rem", fontWeight: 800 }}>
            {forecastStatus}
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
              <div className="weather-card-label">Rain Probability</div>
              <div className="weather-card-value">
                {formatPercent(rainProbability)}
              </div>
            </div>
            <div>
              <div className="weather-card-label">Forecast Time</div>
              <div className="weather-card-value">{forecastTime}</div>
            </div>
            <div>
              <div className="weather-card-label">Rain Expected</div>
              <div className="weather-card-value">
                {rainExpected === null ? "-" : rainExpected ? "Yes" : "No"}
              </div>
            </div>
            <div>
              <div className="weather-card-label">Source</div>
              <div className="weather-card-value">{source}</div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
