const { nowIso } = require("../utils/time");

const MAX_RECENT_EVENTS = 30;
const notificationStats = {
  serverStartedAt: nowIso(),
  routeHits: {},
  whatsapp: createChannelStats(),
  email: createChannelStats(),
  recentEvents: [],
};

function createChannelStats() {
  return {
    attempted: 0,
    success: 0,
    failed: 0,
    lastTo: null,
    lastMessagePreview: null,
    lastRoute: null,
    lastAttemptAt: null,
    lastSentAt: null,
    lastStatus: "idle",
    lastError: null,
  };
}

function pushRecentEvent(event) {
  notificationStats.recentEvents.unshift({
    at: nowIso(),
    ...event,
  });

  if (notificationStats.recentEvents.length > MAX_RECENT_EVENTS) {
    notificationStats.recentEvents.length = MAX_RECENT_EVENTS;
  }
}

function incrementRouteHit(method, path) {
  const key = `${method.toUpperCase()} ${path}`;
  notificationStats.routeHits[key] = (notificationStats.routeHits[key] || 0) + 1;
}

function getChannelBucket(channel) {
  return channel === "email" ? notificationStats.email : notificationStats.whatsapp;
}

function markAttempt(channel, meta = {}) {
  const bucket = getChannelBucket(channel);
  bucket.attempted += 1;
  bucket.lastStatus = "attempted";
  bucket.lastAttemptAt = nowIso();
  updateBucketMeta(bucket, meta);
  pushRecentEvent({ channel, stage: "attempt", ...eventMeta(meta) });
}

function markSuccess(channel, meta = {}) {
  const bucket = getChannelBucket(channel);
  bucket.success += 1;
  bucket.lastStatus = "success";
  bucket.lastSentAt = nowIso();
  bucket.lastError = null;
  updateBucketMeta(bucket, meta);
  pushRecentEvent({
    channel,
    stage: "success",
    ...eventMeta(meta),
    providerId: meta.providerId || null,
  });
}

function markFailure(channel, meta = {}) {
  const bucket = getChannelBucket(channel);
  bucket.failed += 1;
  bucket.lastStatus = "failed";
  bucket.lastError = String(meta.error || "Unknown failure");
  bucket.lastAttemptAt = nowIso();
  updateBucketMeta(bucket, meta);
  pushRecentEvent({
    channel,
    stage: "failed",
    ...eventMeta(meta),
    error: String(meta.error || "Unknown failure"),
  });
}

function updateBucketMeta(bucket, meta) {
  if (meta.route) bucket.lastRoute = meta.route;
  if (meta.to) bucket.lastTo = meta.to;
  if (meta.messagePreview !== undefined) {
    bucket.lastMessagePreview = meta.messagePreview;
  }
}

function eventMeta(meta) {
  return {
    route: meta.route || null,
    to: meta.to || null,
    messagePreview: meta.messagePreview || null,
  };
}

function getStatsSnapshot() {
  return {
    serverStartedAt: notificationStats.serverStartedAt,
    whatsapp: { ...notificationStats.whatsapp },
    email: { ...notificationStats.email },
    routeHits: { ...notificationStats.routeHits },
    recentEvents: notificationStats.recentEvents.slice(0, 20),
  };
}

module.exports = {
  getStatsSnapshot,
  incrementRouteHit,
  markAttempt,
  markFailure,
  markSuccess,
};
