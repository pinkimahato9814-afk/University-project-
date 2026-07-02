import React, { useState, useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { auth } from "../lib/firebase";
import { signOut, onAuthStateChanged } from "firebase/auth";
// Create this if needed or use inline/main styles

export default function Header({ isMobile, theme, setTheme, online }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [user, setUser] = useState(null);
  const profileRef = useRef(null);

  // Close menu on outside click
  useEffect(() => {
    function onDocClick(e) {
      if (profileRef.current && !profileRef.current.contains(e.target)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener("click", onDocClick);
    return () => document.removeEventListener("click", onDocClick);
  }, []);

  // Listen for auth state changes
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
    });
    return () => unsubscribe();
  }, []);

  const handleLogout = async () => {
    setMenuOpen(false);
    try {
      await signOut(auth);
    } catch (error) {
      console.error("Error signing out:", error);
    }
  };

  return (
    <header
      className="app-header"
      style={isMobile ? { padding: "0.6rem 1rem" } : undefined}
    >
      <h1 style={isMobile ? { fontSize: "1.1rem" } : undefined}>
        <Link
          to="/"
          style={{
            color: "inherit",
            textDecoration: "none",
          }}
        >
        {isMobile ? "🌿 SIS" : "🌿 Smart Watering System"}
        </Link>
        <span
          className={online ? "status-dot online" : "status-dot offline"}
          title={online ? "ESP32 Online" : "ESP32 Offline"}
        />
      </h1>

      <div className="header-right" ref={profileRef}>
        <button
          type="button"
          className="theme-toggle"
          role="switch"
          aria-checked={theme === "dark"}
          aria-label="Toggle theme"
          onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
          style={isMobile ? { width: "48px", height: "24px" } : undefined}
        >
          <span className="switch-track" />
          <span
            className="switch-thumb"
            style={
              isMobile
                ? { width: "16px", height: "16px", top: "2px", left: "2px" }
                : undefined
            }
          />
        </button>

        <button
          type="button"
          className="profile-button"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((v) => !v)}
          style={
            isMobile
              ? {
                  width: "36px",
                  height: "36px",
                  borderRadius: "12px",
                  padding: 0,
                  overflow: "hidden",
                }
              : { padding: 0, overflow: "hidden" }
          }
        >
          {user?.photoURL ? (
            <img
              src={user.photoURL}
              alt="Profile"
              style={{ width: "100%", height: "100%", objectFit: "cover" }}
            />
          ) : (
            <span
              className="profile-avatar"
              style={isMobile ? { fontSize: "1rem" } : undefined}
            >
              👤
            </span>
          )}
        </button>

        {menuOpen && (
          <div className="profile-menu" role="menu">
            <Link
              to="/profile"
              className="menu-item"
              onClick={() => setMenuOpen(false)}
              style={{
                textDecoration: "none",
                display: "flex",
                alignItems: "center",
                color: "inherit",
              }}
            >
              👤 Profile
            </Link>
            <button className="menu-item" onClick={() => setMenuOpen(false)}>
              ⚙️ Settings
            </button>
            <button className="menu-item" onClick={handleLogout}>
              🚪 Logout
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
