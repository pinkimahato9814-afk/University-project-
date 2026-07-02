import React from "react";
import SensorView from "../components/SensorView.jsx";
import MotorStatus from "../components/MotorStatus.jsx";
import SensorGraph from "../components/SensorGraph.jsx";
import MoisturePumpScatter from "../components/MoisturePumpScatter.jsx";
import WeeklyPumpActivationBar from "../components/WeeklyPumpActivationBar.jsx";
import NotificationMonitor from "../components/NotificationMonitor.jsx";
import WeatherDecisionCard from "../components/WeatherDecisionCard.jsx";

export default function Home() {
  return (
    <div className="main-grid">
      {/* Full width graph */}
      <div style={{ gridColumn: "1 / -1" }}>
        <SensorGraph />
      </div>

      {/* Status cards */}
      <div className="status-three-row">
        <SensorView />
        <MotorStatus />
        <WeatherDecisionCard />
      </div>

      <div className="scatter-full-row">
        <MoisturePumpScatter />
      </div>

      <div className="operations-two-row">
        <WeeklyPumpActivationBar />
        <NotificationMonitor />
      </div>
    </div>
  );
}
