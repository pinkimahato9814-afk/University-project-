import React, { useEffect, useState } from "react";
import { auth, db } from "../lib/firebase";
import { onAuthStateChanged } from "firebase/auth";
import { ref, onValue, update } from "firebase/database";
import "./Profile.css"; // Create this file for styling

const DEFAULT_LOCATION = {
  latitude: 25.13181,
  longitude: 86.69903,
};
const DEFAULT_MAP_ZOOM = 13;
const MIN_MAP_ZOOM = 3;
const MAX_MAP_ZOOM = 18;
const TILE_SIZE = 256;
const TILE_RADIUS = 1;
const TILE_COUNT = TILE_RADIUS * 2 + 1;

function lonToTileX(longitude, zoom) {
  return ((longitude + 180) / 360) * 2 ** zoom;
}

function latToTileY(latitude, zoom) {
  const rad = (latitude * Math.PI) / 180;
  return (
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) *
    2 ** zoom
  );
}

function tileXToLon(tileX, zoom) {
  return (tileX / 2 ** zoom) * 360 - 180;
}

function tileYToLat(tileY, zoom) {
  const n = Math.PI - (2 * Math.PI * tileY) / 2 ** zoom;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

function clampLatitude(latitude) {
  return Math.max(-85.05112878, Math.min(85.05112878, latitude));
}

function clampZoom(zoom) {
  return Math.max(MIN_MAP_ZOOM, Math.min(MAX_MAP_ZOOM, zoom));
}

function formatCoordinate(value) {
  return Number(value).toFixed(6);
}

function isValidLocation(latitude, longitude) {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

function parseCoordinateMatch(match) {
  if (!match) return null;

  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  if (!isValidLocation(latitude, longitude)) return null;

  return {
    latitude: clampLatitude(latitude),
    longitude,
  };
}

function parseLocationInput(value) {
  const rawValue = String(value || "").trim();
  if (!rawValue) return null;

  let text = rawValue;
  try {
    text = decodeURIComponent(rawValue);
  } catch {
    text = rawValue;
  }

  const reverseMatch = text.match(
    /(?:lon|lng|longitude)=(-?\d+(?:\.\d+)?).*?(?:lat|latitude)=(-?\d+(?:\.\d+)?)/i,
  );
  if (reverseMatch) {
    const longitude = Number(reverseMatch[1]);
    const latitude = Number(reverseMatch[2]);
    if (isValidLocation(latitude, longitude)) {
      return {
        latitude: clampLatitude(latitude),
        longitude,
      };
    }
  }

  const patterns = [
    /@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/,
    /#map=\d+\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)/,
    /[?&](?:q|ll|center)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/,
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    /(?:lat|latitude)=(-?\d+(?:\.\d+)?).*?(?:lon|lng|longitude)=(-?\d+(?:\.\d+)?)/i,
    /(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/,
  ];

  for (const pattern of patterns) {
    const parsedLocation = parseCoordinateMatch(text.match(pattern));
    if (parsedLocation) return parsedLocation;
  }

  return null;
}

function LocationMap({
  center,
  selectedLocation,
  chooseMode,
  zoom,
  onZoomChange,
  onSelect,
}) {
  const safeCenter = {
    latitude: clampLatitude(center.latitude),
    longitude: center.longitude,
  };
  const centerTileX = lonToTileX(safeCenter.longitude, zoom);
  const centerTileY = latToTileY(safeCenter.latitude, zoom);
  const startTileX = Math.floor(centerTileX) - TILE_RADIUS;
  const startTileY = Math.floor(centerTileY) - TILE_RADIUS;
  const maxTile = 2 ** zoom;
  const gridSize = TILE_COUNT * TILE_SIZE;
  const offsetX = `calc(50% - ${(centerTileX - startTileX) * TILE_SIZE}px)`;
  const offsetY = `calc(50% - ${(centerTileY - startTileY) * TILE_SIZE}px)`;

  const locationFromPointer = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const clickX = event.clientX - rect.left;
    const clickY = event.clientY - rect.top;
    const clickedTileX = centerTileX + (clickX - rect.width / 2) / TILE_SIZE;
    const clickedTileY = centerTileY + (clickY - rect.height / 2) / TILE_SIZE;

    return {
      latitude: clampLatitude(tileYToLat(clickedTileY, zoom)),
      longitude: tileXToLon(clickedTileX, zoom),
    };
  };

  const handleMapClick = (event) => {
    if (!chooseMode) return;
    onSelect(locationFromPointer(event));
  };

  const handleMouseMove = (event) => {
    if (!event.ctrlKey) return;
    onSelect(locationFromPointer(event));
  };

  const handleWheel = (event) => {
    event.preventDefault();
    onZoomChange((currentZoom) =>
      clampZoom(currentZoom + (event.deltaY < 0 ? 1 : -1)),
    );
  };

  return (
    <div
      className={`location-map ${chooseMode ? "is-choosing" : ""}`}
      onClick={handleMapClick}
      onMouseMove={handleMouseMove}
      onWheel={handleWheel}
      role="button"
      tabIndex={0}
      aria-label="Choose farm location on map"
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
        }
      }}
    >
      <div
        className="location-map-grid"
        style={{
          width: `${gridSize}px`,
          height: `${gridSize}px`,
          left: offsetX,
          top: offsetY,
        }}
      >
        {Array.from({ length: TILE_COUNT }).map((_, row) =>
          Array.from({ length: TILE_COUNT }).map((__, column) => {
            const x = ((startTileX + column) % maxTile + maxTile) % maxTile;
            const y = startTileY + row;
            if (y < 0 || y >= maxTile) return null;

            return (
              <img
                key={`${x}-${y}`}
                src={`https://tile.openstreetmap.org/${zoom}/${x}/${y}.png`}
                alt=""
                draggable="false"
                style={{
                  left: `${column * TILE_SIZE}px`,
                  top: `${row * TILE_SIZE}px`,
                }}
              />
            );
          }),
        )}
      </div>
      <div className="location-zoom-indicator">Zoom {zoom}</div>
      {selectedLocation && <span className="location-marker" />}
    </div>
  );
}

export default function Profile() {
  const [user, setUser] = useState(null);
  const [dbUser, setDbUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [mapCenter, setMapCenter] = useState(DEFAULT_LOCATION);
  const [selectedLocation, setSelectedLocation] = useState(DEFAULT_LOCATION);
  const [mapZoom, setMapZoom] = useState(DEFAULT_MAP_ZOOM);
  const [locationInput, setLocationInput] = useState("");
  const [chooseMode, setChooseMode] = useState(false);
  const [savingLocation, setSavingLocation] = useState(false);
  const [locationMessage, setLocationMessage] = useState("");

  useEffect(() => {
    let unsubscribeUserValue = null;
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      if (unsubscribeUserValue) {
        unsubscribeUserValue();
        unsubscribeUserValue = null;
      }

      if (currentUser) {
        const userRef = ref(db, `users/${currentUser.uid}`);
        unsubscribeUserValue = onValue(userRef, (snapshot) => {
          const data = snapshot.val();
          setDbUser(data);

          if (
            typeof data?.location?.latitude === "number" &&
            typeof data?.location?.longitude === "number"
          ) {
            const storedLocation = {
              latitude: data.location.latitude,
              longitude: data.location.longitude,
            };
            setSelectedLocation(storedLocation);
            setMapCenter(storedLocation);
          }

          setLoading(false);
        });
      } else {
        setLoading(false);
      }
    });

    return () => {
      if (unsubscribeUserValue) unsubscribeUserValue();
      unsubscribe();
    };
  }, []);

  const handleSelectLocation = (location) => {
    setSelectedLocation(location);
    setMapCenter(location);
    setLocationMessage("Location selected. Save it to update Firebase.");
  };

  const handleLocationSearch = (event) => {
    event.preventDefault();

    const parsedLocation = parseLocationInput(locationInput);
    if (!parsedLocation) {
      setLocationMessage("Could not find latitude and longitude in that input.");
      return;
    }

    setSelectedLocation(parsedLocation);
    setMapCenter(parsedLocation);
    setMapZoom((currentZoom) => Math.max(currentZoom, DEFAULT_MAP_ZOOM));
    setLocationMessage("Location loaded from input. Save it to update Firebase.");
  };

  const handleSaveLocation = async () => {
    if (!user || !selectedLocation) return;

    setSavingLocation(true);
    setLocationMessage("");

    const locationPayload = {
      latitude: Number(selectedLocation.latitude.toFixed(6)),
      longitude: Number(selectedLocation.longitude.toFixed(6)),
      updatedAt: Date.now(),
      source: "profile_map",
    };

    try {
      await update(ref(db), {
        [`users/${user.uid}/location`]: locationPayload,
        "users/locationStored": {
          ...locationPayload,
          uid: user.uid,
          email: user.email || "",
        },
      });
      setChooseMode(false);
      setLocationMessage("Location saved for weather-based irrigation.");
    } catch (error) {
      console.error("Failed to save location:", error);
      setLocationMessage("Could not save location. Check the console.");
    } finally {
      setSavingLocation(false);
    }
  };

  if (loading) {
    return <div className="profile-loading">Loading profile...</div>;
  }

  if (!user) {
    return (
      <div className="profile-container">Please log in to view profile.</div>
    );
  }

  return (
    <div className="profile-container">
      <div className="profile-card">
        <div className="profile-header">
          <div className="profile-avatar-large">
            {user.photoURL ? (
              <img
                src={user.photoURL}
                alt="Profile"
                referrerPolicy="no-referrer"
              />
            ) : (
              <span>👤</span>
            )}
          </div>
          <h1>{user.displayName}</h1>
          <p className="profile-email">{user.email}</p>
        </div>

        <div className="profile-details">
          <div className="detail-item">
            <label>User ID</label>
            <span>{user.uid}</span>
          </div>
          <div className="detail-item">
            <label>Account Created</label>
            <span>{user.metadata.creationTime}</span>
          </div>
          <div className="detail-item">
            <label>Last Sign In</label>
            <span>{user.metadata.lastSignInTime}</span>
          </div>
          {dbUser && dbUser.lastLogin && (
            <div className="detail-item">
              <label>Last Database Sync</label>
              <span>{new Date(dbUser.lastLogin).toLocaleString()}</span>
            </div>
          )}
        </div>

        <div className="profile-location">
          <div className="location-header">
            <div>
              <h2>Farm Location</h2>
              <p>
                This location is used by the ESP32 to request local rain
                forecast data before irrigation.
              </p>
            </div>
            <button
              type="button"
              className={`location-action ${chooseMode ? "is-active" : ""}`}
              onClick={() => {
                setChooseMode((current) => !current);
                setLocationMessage("");
              }}
            >
              {chooseMode ? "Selecting" : "Choose Location"}
            </button>
          </div>

          <form className="location-search" onSubmit={handleLocationSearch}>
            <input
              type="text"
              value={locationInput}
              onChange={(event) => setLocationInput(event.target.value)}
              placeholder="Paste map link or coordinates, e.g. 25.280584, 86.58848"
              aria-label="Map link or latitude and longitude"
            />
            <button type="submit">Use Location</button>
          </form>

          <LocationMap
            center={mapCenter}
            selectedLocation={selectedLocation}
            chooseMode={chooseMode}
            zoom={mapZoom}
            onZoomChange={setMapZoom}
            onSelect={handleSelectLocation}
          />

          <div className="location-values">
            <div>
              <label>Latitude</label>
              <span>{formatCoordinate(selectedLocation.latitude)}</span>
            </div>
            <div>
              <label>Longitude</label>
              <span>{formatCoordinate(selectedLocation.longitude)}</span>
            </div>
          </div>

          <div className="location-footer">
            <button
              type="button"
              className="location-save"
              onClick={handleSaveLocation}
              disabled={savingLocation}
            >
              {savingLocation ? "Saving..." : "Save Location"}
            </button>
            {locationMessage && (
              <span className="location-message">{locationMessage}</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
