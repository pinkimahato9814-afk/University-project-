#include <WiFi.h>
#define ENABLE_USER_AUTH
#define ENABLE_RTDB
#include <Firebase_ESP_Client.h>
#define ENABLE_SD_BACKUP 1
#if ENABLE_SD_BACKUP
#include <SPI.h>
#include <SD.h>
#endif
#include "time.h"
#include "moisture_types.h"

/*
  System architecture
  Soil sensor
      |
  ESP32 -> LEDs, buzzer, pump relay
      |
  SD card
      |
  Firebase Realtime Database
      |
  React dashboard
      |
  Express notification server
      |-- WhatsApp through Twilio
       -- Email through Gmail

  Readings are grouped by status, averaged in batches of up to 60 samples,
  written to the SD card as JSON, and then uploaded to
  /moisture_readings/<epoch> in Firebase.
*/

// Firebase credentials (from firebase_credential.txt + Web API Key.docx)
#define API_KEY "AIzaSyBIFybKR45Z8sG3qRjQozmyke6xRChCW1k"
#define DATABASE_URL "https://smart-agriculture-9827-default-rtdb.firebaseio.com/"
#define USER_EMAIL "esp32@gmail.com"
#define USER_PASSWORD "smart_esp32"

// Fallback WiFi (auto-connect to saved first)
#define WIFI_SSID "realmeC51"
#define WIFI_PASSWORD "87654321"

//It is an internet protocol used to synchronize the clocks of computers, servers,
// and network devices (like routers and switches) to a precise, standardized time source. 
// NTP time
#define NTP_SERVER_1 "pool.ntp.org"
#define NTP_SERVER_2 "time.nist.gov"
#define GMT_OFFSET_SEC 0
#define DAYLIGHT_OFFSET_SEC 0
const long NEPAL_OFFSET_SEC = (5L * 60L * 60L) + (45L * 60L);

// Pin mapping (from existing sketches)
const int SENSOR_PIN = 32;  // moisture sensor AO
const int RED_PIN = 27;     // red LED + buzzer driver (shared)
const int GREEN_PIN = 26;
const int YELLOW_PIN = 33;
const int RELAY_PIN = 14;   // pump relay IN

// SD card module (VSPI)
// SD module -> ESP32
// CS        -> GPIO 5
// SCK/CLK   -> GPIO 18
// MOSI      -> GPIO 23
// MISO      -> GPIO 19
// GND       -> GND
// VCC       -> 3.3V
const int PROJECT_SD_CS_GPIO = 5;
const int PROJECT_SD_SCK_GPIO = 18;
const int PROJECT_SD_MOSI_GPIO = 23;
const int PROJECT_SD_MISO_GPIO = 19;
#if ENABLE_SD_BACKUP
const char *SD_PENDING_DIR = "/pending";
const char *SD_UPLOADED_DIR = "/uploaded";
#endif

// Moisture thresholds (raw ADC 0..4095)
const int YELLOW_THRESHOLD = 3500; // raw >= 3500 -> yellow
const int RED_THRESHOLD = 2500;    // 2500..3499 -> red
// raw < 2500 -> green

// Relay modules are often active-low
const bool RELAY_ACTIVE_LOW = true; // set false if relay is active-high
const int RELAY_ON = RELAY_ACTIVE_LOW ? LOW : HIGH;
const int RELAY_OFF = RELAY_ACTIVE_LOW ? HIGH : LOW;

// Sampling and aggregation
const unsigned long SAMPLE_INTERVAL_MS = 1000;
const size_t MAX_READINGS_PER_AVERAGE = 60;
// Averages within this many ADC counts are treated as effectively unchanged.
const int AVERAGE_CHANGE_THRESHOLD = 10;
const unsigned long WIFI_RECONNECT_INTERVAL_MS = 10000;
const unsigned long PENDING_SYNC_INTERVAL_MS = 1000;
const size_t MAX_PENDING_UPLOADS_PER_CYCLE = 3;

// Weather check before irrigation when soil is dry.
const char *WEATHER_API_HOST = "api.open-meteo.com";
const double DEFAULT_WEATHER_LATITUDE = 25.13181;
const double DEFAULT_WEATHER_LONGITUDE = 86.69903;
const char *FIREBASE_LOCATION_PATH = "/users/locationStored";
const int RAIN_PROBABILITY_DELAY_THRESHOLD = 60;
const unsigned long LOCATION_CACHE_MS = 60UL * 1000UL;
const unsigned long FALLBACK_LOCATION_CACHE_MS = 5UL * 1000UL;
const unsigned long WEATHER_CACHE_MS = 10UL * 60UL * 1000UL;
const unsigned long WEATHER_HTTP_TIMEOUT_MS = 10000;

FirebaseData fbdo; //Creates an object to send requests  to firebase Receives responses from Firebase 
FirebaseData locationFbdo;
FirebaseData weatherDecisionFbdo;
FirebaseAuth auth;           // used for firebase authentication 
FirebaseConfig config;

unsigned long lastSampleMs = 0;
unsigned long lastWifiReconnectAttemptMs = 0;
unsigned long lastPendingSyncMs = 0;
bool sdReady = false;

struct ReadingBuffer {
  bool active;
  MoistureState state;
  bool pumpOn;
  unsigned long long rawSum;
  size_t count;
  unsigned long lastEpoch;
  String lastIso;
  unsigned long lastSampleMs;
};

ReadingBuffer readingBuffer = {
  false,
  STATE_GREEN,
  false,
  0,
  0,
  0,
  "",
  0
};

bool hasLastUploadedData = false;
int lastUploadedAverage = 0;
String lastUploadedStatus = "";
bool lastUploadedPumpOn = false;

struct WeatherDecision {
  bool valid;
  bool fromCache;
  bool delayPump;
  int rainProbability;
  int currentRainProbability;
  int nextRainProbability;
  float precipitation;
  float rain;
  double latitude;
  double longitude;
  String forecastTime;
  String nextForecastTime;
  String reason;
};

struct WeatherLocation {
  bool valid;
  bool fromCache;
  bool fromFirebase;
  double latitude;
  double longitude;
  String updatedAt;
  String userId;
  String reason;
};

struct WeatherSlot {
  int index;
  String time;
  int probability;
  float precipitation;
  float rain;
};

WeatherDecision lastWeatherDecision = {
  false,
  false,
  false,
  -1,
  -1,
  -1,
  0.0,
  0.0,
  DEFAULT_WEATHER_LATITUDE,
  DEFAULT_WEATHER_LONGITUDE,
  "",
  "",
  ""
};
unsigned long lastWeatherFetchMs = 0;

WeatherLocation lastWeatherLocation = {
  false,
  false,
  false,
  DEFAULT_WEATHER_LATITUDE,
  DEFAULT_WEATHER_LONGITUDE,
  "",
  "",
  ""
};
unsigned long lastLocationFetchMs = 0;

const char* stateToString(MoistureState s);

// ============== WiFi Connection Tracking ==============

unsigned long wifiStartTime = 0;  // When we started trying to connect

void WiFiEvent(WiFiEvent_t event) {
  Serial.printf("[WiFi] Event: %d\n", event);
}

void printElapsedTime() {
  unsigned long elapsed = millis() - wifiStartTime;
  unsigned long seconds = elapsed / 1000;
  unsigned long minutes = seconds / 60;
  seconds = seconds % 60;
  
  Serial.print("[WiFi] Elapsed: ");
  if (minutes > 0) {
    Serial.print(minutes);
    Serial.print("m ");
  }
  Serial.print(seconds);
  Serial.print("s | Status: ");
  Serial.print(WiFi.status());
  Serial.print(" | RSSI: ");
  Serial.print(WiFi.RSSI());
  Serial.println(" dBm");
}

// Try to connect using pattern from original working code
// Returns true if connected, false otherwise
bool tryConnectWiFiOnce() {
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);

  // First try: Use ESP32's auto-saved credentials (from last successful connection)
  Serial.println("[WiFi] Trying auto-connect (saved credentials)...");
  WiFi.begin();

  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 20000) {
    printElapsedTime();
    delay(1000);
  }

  // If auto-connect failed, try with explicit credentials
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[WiFi] Auto-connect failed, trying explicit credentials...");
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

    start = millis();
    while (WiFi.status() != WL_CONNECTED && millis() - start < 20000) {
      printElapsedTime();
      delay(1000);
    }
  }

  if (WiFi.status() == WL_CONNECTED) {
    unsigned long totalTime = millis() - wifiStartTime;
    Serial.println();
    Serial.println("========================================");
    Serial.print("[WiFi] SUCCESS! Connected in ");
    Serial.print(totalTime);
    Serial.println("ms");
    Serial.print("[WiFi] IP: ");
    Serial.println(WiFi.localIP());
    Serial.print("[WiFi] RSSI: ");
    Serial.print(WiFi.RSSI());
    Serial.println(" dBm");
    Serial.println("========================================");
    return true;
  } else {
    Serial.println("[WiFi] Connection attempt FAILED");
    return false;
  }
}

// Keep trying forever until connected - records elapsed time
void waitForWiFi() {
  // Record start time for tracking total connection time
  wifiStartTime = millis();
  
  Serial.println();
  Serial.println("========================================");
  Serial.println("[WiFi] Starting connection attempts");
  Serial.println("[WiFi] Will keep trying forever until connected");
  Serial.println("========================================");
  
  WiFi.onEvent(WiFiEvent);
  
  int attemptCount = 0;
  
  while (WiFi.status() != WL_CONNECTED) {
    attemptCount++;
    Serial.println();
    Serial.print("[WiFi] ====== Attempt ");
    Serial.print(attemptCount);
    Serial.println(" ======");
    
    if (tryConnectWiFiOnce()) {
      return;  // Connected!
    }
    
    // Wait 5 seconds before next attempt (same as original working code)
    Serial.println("[WiFi] Waiting 5 seconds before retry...");
    delay(5000);
  }
}

void initTime() {
  configTime(GMT_OFFSET_SEC, DAYLIGHT_OFFSET_SEC, NTP_SERVER_1, NTP_SERVER_2);
}

void allLedsOff() {
  digitalWrite(RED_PIN, LOW);
  digitalWrite(GREEN_PIN, LOW);
  digitalWrite(YELLOW_PIN, LOW);
}

void initHardware() {
  analogReadResolution(12);

  pinMode(RED_PIN, OUTPUT);
  pinMode(GREEN_PIN, OUTPUT);
  pinMode(YELLOW_PIN, OUTPUT);
  pinMode(RELAY_PIN, OUTPUT);

  allLedsOff();
  digitalWrite(RELAY_PIN, RELAY_OFF);
}

#if ENABLE_SD_BACKUP
bool ensureSDDirectory(const char *path) {
  if (SD.exists(path)) {
    return true;
  }

  if (!SD.mkdir(path)) {
    Serial.print("[SD] Failed to create directory: ");
    Serial.println(path);
    return false;
  }

  return true;
}

bool initSDCard() {
  Serial.println();
  Serial.println("========== ESP32 SD CARD INIT ==========");

  // These are the ESP32 default VSPI pins. SD.begin(CS) matches the known
  // working standalone SD-card sketch.
  pinMode(PROJECT_SD_CS_GPIO, OUTPUT);
  digitalWrite(PROJECT_SD_CS_GPIO, HIGH);
  SPI.begin(
    PROJECT_SD_SCK_GPIO,
    PROJECT_SD_MISO_GPIO,
    PROJECT_SD_MOSI_GPIO,
    PROJECT_SD_CS_GPIO
  );

  if (!SD.begin(PROJECT_SD_CS_GPIO)) {
    Serial.println("[SD FAIL] SD.begin() could not mount the card.");
    return false;
  }

  const uint8_t cardType = SD.cardType();
  if (cardType == CARD_NONE) {
    Serial.println("[SD FAIL] SPI mounted, but no SD card was detected.");
    return false;
  }

  Serial.println("[SD PASS] Card mounted.");
  if (!ensureSDDirectory(SD_PENDING_DIR) ||
      !ensureSDDirectory(SD_UPLOADED_DIR)) {
    Serial.println("[SD FAIL] Storage directories could not be created.");
    return false;
  }

  Serial.println("[SD PASS] /pending and /uploaded are ready.");
  Serial.println("=============================================");
  return true;
}
#else
bool initSDCard() {
  Serial.println("[SD] Backup disabled to fit the default ESP32 app partition.");
  return false;
}
#endif

void initFirebase() {
  config.api_key = API_KEY;
  config.database_url = DATABASE_URL;
  auth.user.email = USER_EMAIL;
  auth.user.password = USER_PASSWORD;

  Firebase.begin(&config, &auth);
  Firebase.reconnectWiFi(true);
}

String formatEpochWithOffset(unsigned long epoch, long offsetSeconds) {
  time_t adjusted = (time_t)epoch + offsetSeconds;
  struct tm timeinfo;
  if (!gmtime_r(&adjusted, &timeinfo)) {
    return "";
  }

  char buf[32];
  strftime(buf, sizeof(buf), "%Y-%m-%d %H:%M:%S", &timeinfo);
  return String(buf);
}

String formatNepalTime(unsigned long epoch) {
  return formatEpochWithOffset(epoch, NEPAL_OFFSET_SEC);
}

bool isJsonWhitespace(char c) {
  return c == ' ' || c == '\n' || c == '\r' || c == '\t';
}

bool getJsonNumberValue(const String &payload, const char *key, int &value) {
  const String marker = String("\"") + key + "\":";
  const int keyIndex = payload.indexOf(marker);
  if (keyIndex < 0) {
    return false;
  }

  int valueStart = keyIndex + marker.length();
  while (
    valueStart < (int)payload.length() &&
    isJsonWhitespace(payload.charAt(valueStart))
  ) {
    valueStart++;
  }

  int valueEnd = valueStart;
  while (
    valueEnd < (int)payload.length() &&
    payload.charAt(valueEnd) != ',' &&
    payload.charAt(valueEnd) != '}'
  ) {
    valueEnd++;
  }

  String numberText = payload.substring(valueStart, valueEnd);
  numberText.trim();
  if (numberText.length() == 0) {
    return false;
  }

  value = numberText.toInt();
  return true;
}

bool getJsonArrayBounds(
  const String &payload,
  const char *key,
  int &arrayStart,
  int &arrayEnd
) {
  const String marker = String("\"") + key + "\":";
  const int keyIndex = payload.lastIndexOf(marker);
  if (keyIndex < 0) {
    return false;
  }

  arrayStart = payload.indexOf('[', keyIndex + marker.length());
  if (arrayStart < 0) {
    return false;
  }

  bool inString = false;
  for (int i = arrayStart + 1; i < (int)payload.length(); i++) {
    const char c = payload.charAt(i);
    const char previous = i > 0 ? payload.charAt(i - 1) : '\0';
    if (c == '"' && previous != '\\') {
      inString = !inString;
    }
    if (!inString && c == ']') {
      arrayEnd = i;
      return true;
    }
  }

  return false;
}

bool getJsonArrayItem(
  const String &payload,
  const char *key,
  int targetIndex,
  String &item
) {
  if (targetIndex < 0) {
    return false;
  }

  int arrayStart = -1;
  int arrayEnd = -1;
  if (!getJsonArrayBounds(payload, key, arrayStart, arrayEnd)) {
    return false;
  }

  bool inString = false;
  int itemStart = arrayStart + 1;
  int itemIndex = 0;

  for (int i = arrayStart + 1; i <= arrayEnd; i++) {
    const char c = i == arrayEnd ? ',' : payload.charAt(i);
    const char previous = i > 0 ? payload.charAt(i - 1) : '\0';
    if (i != arrayEnd && c == '"' && previous != '\\') {
      inString = !inString;
    }

    if (!inString && c == ',') {
      if (itemIndex == targetIndex) {
        item = payload.substring(itemStart, i);
        item.trim();
        if (
          item.length() >= 2 &&
          item.charAt(0) == '"' &&
          item.charAt(item.length() - 1) == '"'
        ) {
          item = item.substring(1, item.length() - 1);
        }
        return item.length() > 0 && item != "null";
      }

      itemIndex++;
      itemStart = i + 1;
    }
  }

  return false;
}

bool getJsonArrayIntValue(
  const String &payload,
  const char *key,
  int index,
  int &value
) {
  String item;
  if (!getJsonArrayItem(payload, key, index, item)) {
    return false;
  }

  value = item.toInt();
  return true;
}

int clampRainProbability(int probability) {
  if (probability < 0) {
    return 0;
  }
  if (probability > 100) {
    return 100;
  }
  return probability;
}

bool getJsonArrayFloatValue(
  const String &payload,
  const char *key,
  int index,
  float &value
) {
  String item;
  if (!getJsonArrayItem(payload, key, index, item)) {
    return false;
  }

  value = item.toFloat();
  return true;
}

bool readWeatherSlot(const String &payload, int index, WeatherSlot &slot) {
  slot.index = index;
  slot.precipitation = 0.0;
  slot.rain = 0.0;
  if (!getJsonArrayItem(payload, "time", index, slot.time)) {
    return false;
  }
  if (!getJsonArrayIntValue(payload, "precipitation_probability", index, slot.probability)) {
    return false;
  }
  slot.probability = clampRainProbability(slot.probability);

  getJsonArrayFloatValue(payload, "precipitation", index, slot.precipitation);
  getJsonArrayFloatValue(payload, "rain", index, slot.rain);

  return true;
}

int findCurrentWeatherHourIndex(const String &payload, int apiUtcOffsetSeconds) {
  time_t now = time(nullptr);
  String firstTime;
  if (now < 1609459200 || !getJsonArrayItem(payload, "time", 0, firstTime)) {
    return 0;
  }

  time_t apiLocalNow = now + apiUtcOffsetSeconds;
  struct tm apiTimeInfo;
  if (!gmtime_r(&apiLocalNow, &apiTimeInfo)) {
    return 0;
  }

  char currentHour[18];
  strftime(currentHour, sizeof(currentHour), "%Y-%m-%dT%H:00", &apiTimeInfo);

  for (int i = 0; i < 240; i++) {
    String forecastHour;
    if (!getJsonArrayItem(payload, "time", i, forecastHour)) {
      break;
    }
    if (forecastHour == currentHour) {
      return i;
    }
  }

  Serial.print("[Weather] Current API hour not found, falling back to hourly index 0. Target=");
  Serial.println(currentHour);
  return 0;
}

void printWeatherSlot(
  const char *label,
  const WeatherSlot &slot
) {
  Serial.print("[Weather] ");
  Serial.print(label);
  Serial.print(" slot index=");
  Serial.print(slot.index);
  Serial.print(" time=");
  Serial.print(slot.time);
  Serial.print(" probability=");
  Serial.print(slot.probability);
  Serial.print("% precipitation=");
  Serial.print(slot.precipitation, 2);
  Serial.print("mm rain=");
  Serial.print(slot.rain, 2);
  Serial.println("mm");
}

bool isSameLocation(double firstLatitude, double firstLongitude, double secondLatitude, double secondLongitude) {
  double latitudeDiff = firstLatitude - secondLatitude;
  double longitudeDiff = firstLongitude - secondLongitude;
  if (latitudeDiff < 0) {
    latitudeDiff = -latitudeDiff;
  }
  if (longitudeDiff < 0) {
    longitudeDiff = -longitudeDiff;
  }

  return latitudeDiff < 0.000001 && longitudeDiff < 0.000001;
}

bool isValidWeatherCoordinate(double latitude, double longitude) {
  return latitude >= -90.0 &&
         latitude <= 90.0 &&
         longitude >= -180.0 &&
         longitude <= 180.0;
}

void useDefaultWeatherLocation(WeatherLocation &location, const String &reason) {
  location.valid = true;
  location.fromCache = false;
  location.fromFirebase = false;
  location.latitude = DEFAULT_WEATHER_LATITUDE;
  location.longitude = DEFAULT_WEATHER_LONGITUDE;
  location.updatedAt = "";
  location.userId = "";
  location.reason = reason;
}

bool fetchWeatherLocation(WeatherLocation &location, unsigned long nowMs) {
  const unsigned long cacheMs = lastWeatherLocation.fromFirebase
    ? LOCATION_CACHE_MS
    : FALLBACK_LOCATION_CACHE_MS;

  if (
    lastWeatherLocation.valid &&
    lastLocationFetchMs != 0 &&
    nowMs - lastLocationFetchMs < cacheMs
  ) {
    location = lastWeatherLocation;
    location.fromCache = true;
    Serial.print("[Location] Using cached ");
    Serial.print(location.fromFirebase ? "Firebase" : "default");
    Serial.print(" location: latitude=");
    Serial.print(location.latitude, 6);
    Serial.print(" longitude=");
    Serial.println(location.longitude, 6);
    return location.fromFirebase;
  }

  if (WiFi.status() != WL_CONNECTED) {
    useDefaultWeatherLocation(location, "WiFi is disconnected");
    Serial.println("[Location] WiFi disconnected; using default weather location.");
  } else if (!Firebase.ready()) {
    useDefaultWeatherLocation(location, "Firebase is not ready");
    Serial.println("[Location] Firebase not ready; using default weather location.");
  } else if (!Firebase.RTDB.getJSON(&locationFbdo, FIREBASE_LOCATION_PATH)) {
    useDefaultWeatherLocation(location, locationFbdo.errorReason());
    Serial.print("[Location] Could not read ");
    Serial.print(FIREBASE_LOCATION_PATH);
    Serial.print("; using default weather location. Reason: ");
    Serial.println(location.reason);
  } else {
    FirebaseJson *json = locationFbdo.to<FirebaseJson *>();
    FirebaseJsonData latitudeData;
    FirebaseJsonData longitudeData;
    FirebaseJsonData updatedAtData;
    FirebaseJsonData uidData;

    if (json == nullptr) {
      useDefaultWeatherLocation(location, "Firebase location payload is not JSON");
      Serial.println("[Location] Stored location payload is not JSON; using default weather location.");
    } else {
      const bool hasLatitude = json->get(latitudeData, "latitude");
      const bool hasLongitude = json->get(longitudeData, "longitude");

      if (!hasLatitude || !hasLongitude) {
        useDefaultWeatherLocation(location, "stored location is missing latitude or longitude");
        Serial.println("[Location] Stored location is incomplete; using default weather location.");
      } else {
        const double latitude = latitudeData.to<double>();
        const double longitude = longitudeData.to<double>();

        if (!isValidWeatherCoordinate(latitude, longitude)) {
          useDefaultWeatherLocation(location, "stored location is outside valid coordinate range");
          Serial.println("[Location] Stored location is invalid; using default weather location.");
        } else {
          location.valid = true;
          location.fromCache = false;
          location.fromFirebase = true;
          location.latitude = latitude;
          location.longitude = longitude;
          location.updatedAt = "";
          location.userId = "";
          location.reason = "loaded from Firebase users/locationStored";

          if (json->get(updatedAtData, "updatedAt")) {
            location.updatedAt = updatedAtData.to<String>();
          }
          if (json->get(uidData, "uid")) {
            location.userId = uidData.to<String>();
          }

          Serial.print("[Location] Loaded weather location from Firebase: latitude=");
          Serial.print(location.latitude, 6);
          Serial.print(" longitude=");
          Serial.print(location.longitude, 6);
          Serial.print(" uid=");
          Serial.print(location.userId);
          Serial.print(" updatedAt=");
          Serial.println(location.updatedAt);
        }
      }
    }
  }

  lastWeatherLocation = location;
  lastLocationFetchMs = nowMs;
  return location.fromFirebase;
}

String buildWeatherApiPath(const WeatherLocation &location) {
  String path = "/v1/forecast?latitude=";
  path += String(location.latitude, 6);
  path += "&longitude=";
  path += String(location.longitude, 6);
  path += "&hourly=precipitation_probability&forecast_days=1&timezone=auto";
  return path;
}

bool fetchWeatherPayload(
  const String &weatherApiPath,
  String &payload,
  String &errorReason
) {
  WiFiClient client;
  client.setTimeout(WEATHER_HTTP_TIMEOUT_MS);

  Serial.print("[Weather] Connecting to ");
  Serial.print(WEATHER_API_HOST);
  Serial.println(":80");

  if (!client.connect(WEATHER_API_HOST, 80)) {
    errorReason = "weather server connection failed";
    return false;
  }

  client.print("GET ");
  client.print(weatherApiPath);
  client.println(" HTTP/1.0");
  client.print("Host: ");
  client.println(WEATHER_API_HOST);
  client.println("User-Agent: esp32-moisture-monitor");
  client.println("Connection: close");
  client.println();

  const String statusLine = client.readStringUntil('\n');
  Serial.print("[Weather] HTTP status line: ");
  Serial.println(statusLine);

  if (!statusLine.startsWith("HTTP/")) {
    errorReason = "invalid HTTP response";
    client.stop();
    return false;
  }

  const int firstSpace = statusLine.indexOf(' ');
  const int secondSpace = statusLine.indexOf(' ', firstSpace + 1);
  const int httpCode = statusLine.substring(
    firstSpace + 1,
    secondSpace > firstSpace ? secondSpace : statusLine.length()
  ).toInt();

  while (client.connected()) {
    const String headerLine = client.readStringUntil('\n');
    if (headerLine == "\r" || headerLine.length() == 0) {
      break;
    }
  }

  if (httpCode != 200) {
    errorReason = String("HTTP status ") + String(httpCode);
    client.stop();
    return false;
  }

  payload = client.readString();
  client.stop();

  if (payload.length() == 0) {
    errorReason = "empty weather response";
    return false;
  }

  return true;
}

bool fetchWeatherDecision(WeatherDecision &decision, unsigned long nowMs) {
  decision.valid = false;
  decision.fromCache = false;
  decision.delayPump = false;
  decision.rainProbability = -1;
  decision.currentRainProbability = -1;
  decision.nextRainProbability = -1;
  decision.precipitation = 0.0;
  decision.rain = 0.0;
  decision.latitude = DEFAULT_WEATHER_LATITUDE;
  decision.longitude = DEFAULT_WEATHER_LONGITUDE;
  decision.forecastTime = "";
  decision.nextForecastTime = "";
  decision.reason = "";

  WeatherLocation weatherLocation;
  fetchWeatherLocation(weatherLocation, nowMs);
  decision.latitude = weatherLocation.latitude;
  decision.longitude = weatherLocation.longitude;

  if (
    lastWeatherDecision.valid &&
    lastWeatherFetchMs != 0 &&
    nowMs - lastWeatherFetchMs < WEATHER_CACHE_MS &&
    isSameLocation(
      lastWeatherDecision.latitude,
      lastWeatherDecision.longitude,
      weatherLocation.latitude,
      weatherLocation.longitude
    )
  ) {
    decision = lastWeatherDecision;
    decision.fromCache = true;
    Serial.println("[Weather] Using cached forecast decision.");
    return true;
  }

  if (WiFi.status() != WL_CONNECTED) {
    decision.reason = "WiFi is disconnected";
    Serial.println("[Weather] WiFi disconnected; cannot check forecast.");
    return false;
  }

  Serial.println("[Weather] Soil is dry. Checking rain forecast before motor ON...");
  Serial.print("[Weather] Location source: ");
  Serial.print(weatherLocation.fromFirebase ? "Firebase users/locationStored" : "default fallback");
  Serial.print(" | latitude=");
  Serial.print(weatherLocation.latitude, 6);
  Serial.print(" longitude=");
  Serial.println(weatherLocation.longitude, 6);
  const String weatherApiPath = buildWeatherApiPath(weatherLocation);
  Serial.print("[Weather] URL: ");
  Serial.print("http://");
  Serial.print(WEATHER_API_HOST);
  Serial.println(weatherApiPath);

  String payload;
  if (!fetchWeatherPayload(weatherApiPath, payload, decision.reason)) {
    Serial.print("[Weather] Forecast request failed: ");
    Serial.println(decision.reason);
    return false;
  }

  Serial.print("[Weather] Response bytes: ");
  Serial.println(payload.length());

  int apiUtcOffsetSeconds = 0;
  getJsonNumberValue(payload, "utc_offset_seconds", apiUtcOffsetSeconds);

  int currentIndex = findCurrentWeatherHourIndex(payload, apiUtcOffsetSeconds);
  WeatherSlot currentSlot;
  if (!readWeatherSlot(payload, currentIndex, currentSlot)) {
    currentIndex = 0;
    if (!readWeatherSlot(payload, currentIndex, currentSlot)) {
      decision.reason = "weather JSON missing hourly rain fields";
      Serial.print("[Weather] ");
      Serial.println(decision.reason);
      return false;
    }
  }

  WeatherSlot nextSlot = currentSlot;
  WeatherSlot nextSlotCandidate;
  if (readWeatherSlot(payload, currentIndex + 1, nextSlotCandidate)) {
    nextSlot = nextSlotCandidate;
  }

  const int currentProbability = currentSlot.probability;
  const int nextProbability = clampRainProbability(nextSlot.probability);

  printWeatherSlot("Current hour", currentSlot);
  if (nextSlot.index != currentSlot.index) {
    printWeatherSlot("Next hour", nextSlot);
  }

  decision.valid = true;
  decision.fromCache = false;
  decision.delayPump = nextProbability >= RAIN_PROBABILITY_DELAY_THRESHOLD;
  decision.rainProbability = nextProbability;
  decision.currentRainProbability = currentProbability;
  decision.nextRainProbability = nextProbability;
  decision.precipitation = nextSlot.precipitation;
  decision.rain = nextSlot.rain;
  decision.latitude = weatherLocation.latitude;
  decision.longitude = weatherLocation.longitude;
  decision.forecastTime = currentSlot.time;
  decision.nextForecastTime = nextSlot.time;
  decision.reason = decision.delayPump
    ? "next 1 hour rain probability is 60% or more"
    : "next 1 hour rain probability is below 60%";

  lastWeatherDecision = decision;
  lastWeatherFetchMs = nowMs;

  Serial.print("[Weather] Next 1 hour rain probability: ");
  Serial.print(decision.rainProbability);
  Serial.print("% | Threshold: ");
  Serial.print(RAIN_PROBABILITY_DELAY_THRESHOLD);
  Serial.println("%");
  Serial.print("[Weather] Decision: ");
  Serial.println(decision.delayPump ? "Pump OFF / delay irrigation" : "Pump ON allowed");

  return true;
}

String buildReadingJson(
  int averageRaw,
  MoistureState state,
  bool pumpOn,
  unsigned long epoch,
  const String &iso,
  unsigned long nowMs,
  size_t sampleCount
) {
  FirebaseJson json;
  json.set("raw", averageRaw);
  json.set("status", stateToString(state));
  json.set("pump_on", pumpOn);
  json.set("ts_epoch", (long)epoch);
  json.set("ts_iso", iso);
  json.set("tm_nepal", formatNepalTime(epoch));
  json.set("ts_ms", (long)nowMs);
  json.set("time_valid", true);
  json.set("sample_count", (int)sampleCount);
  json.set("averaged", true);

  String payload;
  json.toString(payload, true);
  return payload;
}

bool uploadWeatherDecision(
  const WeatherDecision &decision,
  bool pumpOn,
  unsigned long epoch
) {
  if (!Firebase.ready()) {
    Serial.println("[WeatherFirebase] Firebase not ready; weather decision not uploaded.");
    return false;
  }

  FirebaseJson json;
  json.set("ts_epoch", (long)epoch);
  json.set("tm_nepal", formatNepalTime(epoch));
  json.set("rain_probability", decision.rainProbability);
  json.set("forecast_time", "Next 1 Hour");
  json.set("rain_expected", decision.delayPump);
  json.set("source", "Weather API");
  json.set("pump_on", pumpOn);
  json.set("pump_off_due_to_rain", decision.delayPump);

  if (!Firebase.RTDB.setJSON(&weatherDecisionFbdo, "/weather_decisions/latest", &json)) {
    Serial.print("[WeatherFirebase] Latest decision upload failed: ");
    Serial.println(weatherDecisionFbdo.errorReason());
    return false;
  }

  Serial.print("[WeatherFirebase] Decision uploaded: rain_probability=");
  Serial.print(decision.rainProbability);
  Serial.print("% rain_expected=");
  Serial.println(decision.delayPump ? "Yes" : "No");
  return true;
}

bool uploadReadingPayloadToFirebase(unsigned long epoch, const String &payload) {
  if (!Firebase.ready()) {
    Serial.println("[Firebase] Not ready; reading upload deferred.");
    return false;
  }

  FirebaseJson json;
  if (!json.setJsonData(payload)) {
    Serial.println("[Firebase] Reading payload is invalid JSON.");
    return false;
  }

  const String firebasePath = String("/moisture_readings/") + String(epoch);
  if (!Firebase.RTDB.setJSON(&fbdo, firebasePath.c_str(), &json)) {
    Serial.print("[Firebase] Upload failed: ");
    Serial.println(fbdo.errorReason());
    return false;
  }

  FirebaseJsonData field;
  if (json.get(field, "raw")) {
    lastUploadedAverage = field.to<int>();
  }
  if (json.get(field, "status")) {
    lastUploadedStatus = field.to<String>();
  }
  if (json.get(field, "pump_on")) {
    lastUploadedPumpOn = field.to<bool>();
  }
  hasLastUploadedData = true;

  Serial.print("[Firebase] Uploaded: ");
  Serial.println(firebasePath);
  return true;
}

#if ENABLE_SD_BACKUP
String pendingFilePath(unsigned long epoch) {
  return String(SD_PENDING_DIR) + "/" + String(epoch) + ".json";
}

String uploadedFilePath(unsigned long epoch) {
  return String(SD_UPLOADED_DIR) + "/" + String(epoch) + ".json";
}

bool saveReadingToSD(unsigned long epoch, const String &payload) {
  if (!sdReady) {
    Serial.println("[SD] Reading not saved because the SD card is unavailable.");
    return false;
  }

  const String finalPath = pendingFilePath(epoch);
  const String temporaryPath = finalPath + ".tmp";

  if (SD.exists(temporaryPath)) {
    SD.remove(temporaryPath);
  }

  File file = SD.open(temporaryPath, FILE_WRITE);
  if (!file) {
    Serial.print("[SD] Could not create ");
    Serial.println(temporaryPath);
    return false;
  }

  const size_t expectedBytes = payload.length();
  const size_t writtenBytes = file.print(payload);
  file.flush();
  file.close();

  if (writtenBytes != expectedBytes) {
    Serial.println("[SD] Incomplete JSON write.");
    SD.remove(temporaryPath);
    return false;
  }

  File verifyFile = SD.open(temporaryPath, FILE_READ);
  if (!verifyFile) {
    Serial.println("[SD] Could not verify the new JSON file.");
    SD.remove(temporaryPath);
    return false;
  }

  const size_t storedBytes = verifyFile.size();
  verifyFile.close();
  if (storedBytes != expectedBytes) {
    Serial.println("[SD] JSON verification failed: file size mismatch.");
    SD.remove(temporaryPath);
    return false;
  }

  if (SD.exists(finalPath)) {
    SD.remove(finalPath);
  }

  if (!SD.rename(temporaryPath, finalPath)) {
    Serial.println("[SD] Could not finalize the JSON file.");
    SD.remove(temporaryPath);
    return false;
  }

  Serial.print("[SD] Saved first: ");
  Serial.println(finalPath);
  return true;
}

bool getEpochFromFilePath(const String &path, unsigned long &epoch) {
  const int slashIndex = path.lastIndexOf('/');
  const int extensionIndex = path.lastIndexOf(".json");
  if (extensionIndex < 0) {
    return false;
  }

  const String epochText = path.substring(slashIndex + 1, extensionIndex);
  if (epochText.length() == 0) {
    return false;
  }

  for (size_t i = 0; i < epochText.length(); i++) {
    if (!isDigit(epochText.charAt(i))) {
      return false;
    }
  }

  epoch = strtoul(epochText.c_str(), nullptr, 10);
  return epoch > 0;
}

bool markReadingUploaded(const String &pendingPath, unsigned long epoch) {
  const String uploadedPath = uploadedFilePath(epoch);

  if (SD.exists(uploadedPath) && !SD.remove(uploadedPath)) {
    Serial.print("[SD] Could not replace existing archive file: ");
    Serial.println(uploadedPath);
    return false;
  }

  if (!SD.rename(pendingPath, uploadedPath)) {
    Serial.print("[SD] Firebase succeeded, but archive move failed: ");
    Serial.println(pendingPath);
    return false;
  }

  Serial.print("[SD] Archived uploaded reading: ");
  Serial.println(uploadedPath);
  return true;
}

bool uploadPendingFile(const String &pendingPath) {
  if (!Firebase.ready()) {
    return false;
  }

  unsigned long epoch = 0;
  if (!getEpochFromFilePath(pendingPath, epoch)) {
    Serial.print("[SD] Ignoring invalid pending filename: ");
    Serial.println(pendingPath);
    return false;
  }

  File file = SD.open(pendingPath, FILE_READ);
  if (!file) {
    Serial.print("[SD] Could not open pending reading: ");
    Serial.println(pendingPath);
    return false;
  }

  String payload = file.readString();
  file.close();
  if (payload.length() == 0) {
    Serial.print("[SD] Pending JSON file is empty: ");
    Serial.println(pendingPath);
    return false;
  }

  FirebaseJson json;
  if (!json.setJsonData(payload)) {
    Serial.print("[SD] Invalid JSON in pending file: ");
    Serial.println(pendingPath);
    return false;
  }
  const String firebasePath = String("/moisture_readings/") + String(epoch);

  if (!Firebase.RTDB.setJSON(&fbdo, firebasePath.c_str(), &json)) {
    Serial.print("[Firebase] Upload failed; retained on SD: ");
    Serial.println(fbdo.errorReason());
    return false;
  }

  FirebaseJsonData field;
  if (json.get(field, "raw")) {
    lastUploadedAverage = field.to<int>();
  }
  if (json.get(field, "status")) {
    lastUploadedStatus = field.to<String>();
  }
  if (json.get(field, "pump_on")) {
    lastUploadedPumpOn = field.to<bool>();
  }
  hasLastUploadedData = true;

  Serial.print("[Firebase] Uploaded: ");
  Serial.println(firebasePath);
  return markReadingUploaded(pendingPath, epoch);
}

void syncPendingReadings(size_t maxUploads) {
  if (!sdReady || !Firebase.ready() || maxUploads == 0) {
    return;
  }

  File directory = SD.open(SD_PENDING_DIR);
  if (!directory || !directory.isDirectory()) {
    Serial.println("[SD] Could not open pending directory.");
    if (directory) {
      directory.close();
    }
    return;
  }

  size_t uploads = 0;
  File entry = directory.openNextFile();
  while (entry && uploads < maxUploads) {
    String entryName = entry.name();
    const bool isDirectory = entry.isDirectory();
    entry.close();

    if (!isDirectory && entryName.endsWith(".json")) {
      String fullPath = entryName;
      if (!fullPath.startsWith("/")) {
        fullPath = String(SD_PENDING_DIR) + "/" + fullPath;
      }

      if (!uploadPendingFile(fullPath)) {
        // Keep the file on SD and retry it during the next cycle.
        break;
      }
      uploads++;
    }

    entry = directory.openNextFile();
  }

  if (entry) {
    entry.close();
  }
  directory.close();
}

void syncPendingReadingsIfDue(unsigned long nowMs) {
  if (
    nowMs - lastPendingSyncMs < PENDING_SYNC_INTERVAL_MS
  ) {
    return;
  }

  lastPendingSyncMs = nowMs;
  syncPendingReadings(MAX_PENDING_UPLOADS_PER_CYCLE);
}
#else
bool saveReadingToSD(unsigned long epoch, const String &payload) {
  Serial.println("[SD] Backup disabled; uploading reading directly to Firebase.");
  return uploadReadingPayloadToFirebase(epoch, payload);
}

void syncPendingReadings(size_t maxUploads) {
  (void)maxUploads;
}

void syncPendingReadingsIfDue(unsigned long nowMs) {
  (void)nowMs;
}
#endif

bool getIsoTime(String &outIso, unsigned long &outEpoch) {
  time_t now = time(nullptr);
  outEpoch = (unsigned long)now;
  if (now < 1609459200) { // before 2021-01-01 -> not synced
    outIso = "";
    return false;
  }
  struct tm timeinfo;
  if (!localtime_r(&now, &timeinfo)) {
    outIso = "";
    return false;
  }
  char buf[32];
  strftime(buf, sizeof(buf), "%Y-%m-%d %H:%M:%S", &timeinfo);
  outIso = String(buf);
  return true;
}

const char* stateToString(MoistureState s) {
  switch (s) {
    case STATE_GREEN: return "GREEN";
    case STATE_RED: return "RED";
    case STATE_YELLOW: return "YELLOW";
    default: return "UNKNOWN";
  }
}

void resetReadingBuffer() {
  readingBuffer.active = false;
  readingBuffer.rawSum = 0;
  readingBuffer.count = 0;
  readingBuffer.lastEpoch = 0;
  readingBuffer.lastIso = "";
  readingBuffer.lastSampleMs = 0;
}

void startReadingBuffer(
  int raw,
  MoistureState state,
  bool pumpOn,
  unsigned long epoch,
  const String &iso,
  unsigned long nowMs
) {
  readingBuffer.active = true;
  readingBuffer.state = state;
  readingBuffer.pumpOn = pumpOn;
  readingBuffer.rawSum = raw;
  readingBuffer.count = 1;
  readingBuffer.lastEpoch = epoch;
  readingBuffer.lastIso = iso;
  readingBuffer.lastSampleMs = nowMs;
}

void addReadingToBuffer(
  int raw,
  unsigned long epoch,
  const String &iso,
  unsigned long nowMs
) {
  readingBuffer.rawSum += raw;
  readingBuffer.count++;
  readingBuffer.lastEpoch = epoch;
  readingBuffer.lastIso = iso;
  readingBuffer.lastSampleMs = nowMs;
}

bool averageNeedsUpload(
  int averageRaw,
  MoistureState state,
  bool pumpOn
) {
  if (!hasLastUploadedData) {
    return true;
  }

  const String status = stateToString(state);
  if (status != lastUploadedStatus || pumpOn != lastUploadedPumpOn) {
    return true;
  }

  return abs(averageRaw - lastUploadedAverage) >
         AVERAGE_CHANGE_THRESHOLD;
}

bool flushReadingBuffer(const char *reason) {
  if (!readingBuffer.active || readingBuffer.count == 0) {
    return true;
  }

  const int averageRaw =
    (int)((readingBuffer.rawSum + readingBuffer.count / 2) /
          readingBuffer.count);

  Serial.print("[Average] ");
  Serial.print(reason);
  Serial.print(" | samples=");
  Serial.print(readingBuffer.count);
  Serial.print(" average=");
  Serial.print(averageRaw);
  Serial.print(" status=");
  Serial.print(stateToString(readingBuffer.state));
  Serial.print(" pump=");
  Serial.println(readingBuffer.pumpOn ? "ON" : "OFF");

  if (!averageNeedsUpload(
        averageRaw,
        readingBuffer.state,
        readingBuffer.pumpOn
      )) {
    Serial.print("[Average] Skipped: change is within ");
    Serial.print(AVERAGE_CHANGE_THRESHOLD);
    Serial.println(" ADC counts of the last successful upload.");
    resetReadingBuffer();
    return true;
  }

  const String payload = buildReadingJson(
    averageRaw,
    readingBuffer.state,
    readingBuffer.pumpOn,
    readingBuffer.lastEpoch,
    readingBuffer.lastIso,
    readingBuffer.lastSampleMs,
    readingBuffer.count
  );

  if (!saveReadingToSD(readingBuffer.lastEpoch, payload)) {
    Serial.println("[Average] Reading could not be queued or uploaded.");
    return false;
  }

  resetReadingBuffer();
  syncPendingReadings(MAX_PENDING_UPLOADS_PER_CYCLE);
  return true;
}

void processReading(
  int raw,
  MoistureState state,
  bool pumpOn,
  unsigned long epoch,
  const String &iso,
  unsigned long nowMs
) {
  if (!readingBuffer.active) {
    startReadingBuffer(raw, state, pumpOn, epoch, iso, nowMs);
    return;
  }

  const bool statusChanged = state != readingBuffer.state;
  const bool pumpChanged = pumpOn != readingBuffer.pumpOn;

  if (statusChanged || pumpChanged) {
    if (!flushReadingBuffer(
          pumpChanged ? "status/pump transition" : "status transition"
        )) {
      // Never combine readings from different status ranges.
      Serial.println(
        "[Average] Previous range could not be saved; starting a new range."
      );
      resetReadingBuffer();
    }

    startReadingBuffer(raw, state, pumpOn, epoch, iso, nowMs);

    // A pump transition must be visible in Firebase immediately rather than
    // waiting for another 60 samples.
    if (pumpChanged) {
      flushReadingBuffer("immediate pump state update");
    }
    return;
  }

  addReadingToBuffer(raw, epoch, iso, nowMs);

  if (readingBuffer.count >= MAX_READINGS_PER_AVERAGE) {
    flushReadingBuffer("60-reading batch complete");
  }
}

void setup() {
  Serial.begin(115200);
  delay(1500);

  Serial.println();
  Serial.println("========================================");
  Serial.println("   Moisture Monitor - ESP32");
  Serial.println("   SD Card + Firebase Realtime Edition");
  Serial.println("========================================");

  initHardware();
  sdReady = initSDCard();

  // Internet time is required for the epoch key shared by SD and Firebase.
  waitForWiFi();
  initTime();
  initFirebase();
  
  Serial.println();
  Serial.println("[Setup] Initialization complete!");
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) {
    const unsigned long reconnectNowMs = millis();
    if (
      reconnectNowMs - lastWifiReconnectAttemptMs >=
      WIFI_RECONNECT_INTERVAL_MS
    ) {
      lastWifiReconnectAttemptMs = reconnectNowMs;
      Serial.println("[WiFi] Disconnected. Requesting background reconnect...");
      WiFi.reconnect();
    }
  }

  const unsigned long nowMs = millis();
  if (
    lastSampleMs != 0 &&
    nowMs - lastSampleMs < SAMPLE_INTERVAL_MS
  ) {
    syncPendingReadingsIfDue(nowMs);
    delay(20);
    return;
  }
  lastSampleMs = nowMs;

  int raw = analogRead(SENSOR_PIN);
  MoistureState state;

  if (raw >= YELLOW_THRESHOLD) {
    state = STATE_YELLOW;
  } else if (raw >= RED_THRESHOLD) {
    state = STATE_RED;
  } else {
    state = STATE_GREEN;
  }

  allLedsOff();
  bool pumpOn = false;
  WeatherDecision weatherDecision;
  bool weatherChecked = false;

  if (state == STATE_RED) {
    digitalWrite(RED_PIN, HIGH); // red LED + buzzer
    weatherChecked = fetchWeatherDecision(weatherDecision, nowMs);

    if (weatherChecked && weatherDecision.delayPump) {
      digitalWrite(RELAY_PIN, RELAY_OFF);
      pumpOn = false;
      Serial.println("[Irrigation] Soil is dry, but rain probability is 60% or more.");
      Serial.println("[Irrigation] Red LED/buzzer stays ON. Pump stays OFF.");
    } else {
      digitalWrite(RELAY_PIN, RELAY_ON);
      pumpOn = true;

      if (weatherChecked) {
        Serial.println("[Irrigation] Soil is dry and rain probability is below 60%.");
        Serial.println("[Irrigation] Red LED/buzzer ON. Pump ON.");
      } else {
        Serial.print("[Irrigation] Weather check unavailable (");
        Serial.print(weatherDecision.reason);
        Serial.println("). Using previous dry-soil behavior: Pump ON.");
      }
    }
  } else if (state == STATE_GREEN) {
    digitalWrite(GREEN_PIN, HIGH);
    digitalWrite(RELAY_PIN, RELAY_OFF);
  } else {
    digitalWrite(YELLOW_PIN, HIGH);
    digitalWrite(RELAY_PIN, RELAY_OFF);
  }

  Serial.print("Raw=");
  Serial.print(raw);
  Serial.print(" State=");
  Serial.print(stateToString(state));
  Serial.print(" Pump=");
  Serial.println(pumpOn ? "ON" : "OFF");

  String iso;
  unsigned long epoch = 0;
  bool timeValid = getIsoTime(iso, epoch);

  if (!timeValid) {
    Serial.println("Time not synced yet; skipping buffered storage.");
  } else {
    Serial.print("[Time] ts_iso UTC=");
    Serial.print(iso);
    Serial.print(" | tm_nepal UTC+05:45=");
    Serial.println(formatNepalTime(epoch));
    if (weatherChecked) {
      uploadWeatherDecision(weatherDecision, pumpOn, epoch);
    }
    processReading(raw, state, pumpOn, epoch, iso, nowMs);
  }

  syncPendingReadingsIfDue(nowMs);
  delay(20);
}
