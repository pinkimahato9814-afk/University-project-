import React, { useEffect, useRef, useState } from "react";
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  Outlet,
  useLocation,
} from "react-router-dom";
import { onAuthStateChanged } from "firebase/auth";
import { auth, db } from "./lib/firebase";
import {
  ref,
  onValue,
  query,
  orderByChild,
  limitToLast,
} from "firebase/database";

import Header from "./components/Header.jsx";
import Footer from "./components/Footer.jsx";
import Home from "./pages/Home.jsx";
import Login from "./pages/Login.jsx";
import Profile from "./pages/Profile.jsx";

function CheckAuth({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const location = useLocation();

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setLoading(false);
    });
    return () => unsubscribe();
  }, []);

  if (loading) {
    return (
      <div
        style={{
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          height: "100vh",
        }}
      >
        Loading...
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return children;
}

function Layout() {
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  const [theme, setTheme] = useState(() => {
    try {
      const saved = localStorage.getItem("theme");
      if (saved === "light" || saved === "dark") return saved;
    } catch (_) {}
    if (window.matchMedia?.("(prefers-color-scheme: dark)").matches)
      return "dark";
    return "light";
  });

  // Detect mobile
  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  // Apply theme
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem("theme", theme);
    } catch (_) {}
  }, [theme]);

  // Online indicator
  const [online, setOnline] = useState(false);
  const lastSeenRef = useRef(0);
  const serverOffsetRef = useRef(0);

  useEffect(() => {
    console.log("🟢 [App] Setting up connection monitor...");

    const offRef = ref(db, ".info/serverTimeOffset");
    const unsubOff = onValue(offRef, (snap) => {
      const off = snap.val();
      if (typeof off === "number") serverOffsetRef.current = off;
    });

    const q = query(
      ref(db, "moisture_readings"),
      orderByChild("ts_epoch"),
      limitToLast(1),
    );
    const unsub = onValue(q, (snap) => {
      let reading = null;
      snap.forEach((c) => {
        reading = c.val();
      });

      const ts = reading?.ts_epoch ? reading.ts_epoch * 1000 : null;
      if (ts) {
        lastSeenRef.current = ts;
        const serverNow = Date.now() + serverOffsetRef.current;
        setOnline(serverNow - ts < 5000);
      }
    });

    const interval = setInterval(() => {
      const serverNow = Date.now() + serverOffsetRef.current;
      setOnline(serverNow - lastSeenRef.current < 5000);
    }, 1000);

    return () => {
      clearInterval(interval);
      unsub();
      unsubOff();
    };
  }, []);

  return (
    <div className="app-shell">
      <Header
        isMobile={isMobile}
        theme={theme}
        setTheme={setTheme}
        online={online}
      />

      <main
        className="app-main"
        style={isMobile ? { padding: "0.75rem" } : undefined}
      >
        <Outlet />
      </main>

      <Footer isMobile={isMobile} />
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route
          path="/"
          element={
            <CheckAuth>
              <Layout />
            </CheckAuth>
          }
        >
          <Route index element={<Home />} />
          <Route path="profile" element={<Profile />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
