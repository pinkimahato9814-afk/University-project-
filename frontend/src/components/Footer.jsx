import React from "react";

export default function Footer({ isMobile }) {
  return (
    <footer
      className="app-footer"
      style={isMobile ? { padding: "1rem", fontSize: "0.75rem" } : undefined}
    >
      <span>🌱 {isMobile ? "SIS" : "Smart Irrigation System"}</span>
      <span style={{ margin: "0 0.5rem" }}>•</span>
      <span>ESP32 + Firebase</span>
      <span style={{ margin: "0 0.5rem" }}>•</span>
      <span>© {new Date().getFullYear()}</span>
    </footer>
  );
}
