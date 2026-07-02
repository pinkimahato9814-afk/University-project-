import React, { useEffect } from "react";
import { auth, googleProvider, db } from "../lib/firebase";
import { signInWithPopup, onAuthStateChanged } from "firebase/auth";
import { ref, update } from "firebase/database";
import { useNavigate } from "react-router-dom";
import "./Login.css"; // Create this file for styling

export default function Login() {
  const navigate = useNavigate();

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (user) {
        navigate("/");
      }
    });

    return () => unsubscribe();
  }, [navigate]);

  const handleGoogleLogin = async () => {
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const user = result.user;

      // Store user details in Realtime Database
      const userRef = ref(db, `users/${user.uid}`);
      await update(userRef, {
        displayName: user.displayName,
        email: user.email,
        photoURL: user.photoURL,
        lastLogin: Date.now(),
        uid: user.uid,
        metadata: {
          creationTime: user.metadata.creationTime,
          lastSignInTime: user.metadata.lastSignInTime,
        },
      });

      // Navigation handled by onAuthStateChanged
    } catch (error) {
      console.error("Error signing in with Google:", error);
      alert("Failed to sign in with Google. See console for details.");
    }
  };

  return (
    <div className="login-container">
      <div className="login-card">
        <h1>🌿 Smart Watering System</h1>
        <p>Sign in to monitor and control your system</p>
        <button className="google-btn" onClick={handleGoogleLogin}>
          <img
            src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg"
            alt="Google logo"
          />
          <span>Sign in with Google</span>
        </button>
      </div>
    </div>
  );
}
