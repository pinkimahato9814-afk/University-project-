const { getStatsSnapshot } = require("../state/notificationStats");
const { nowIso } = require("../utils/time");

function notificationStatsController(req, res) {
  const snapshot = getStatsSnapshot();
  const { whatsapp, email } = snapshot;

  return res.status(200).json({
    success: true,
    generatedAt: nowIso(),
    serverStartedAt: snapshot.serverStartedAt,
    totals: {
      attempted: whatsapp.attempted + email.attempted,
      success: whatsapp.success + email.success,
      failed: whatsapp.failed + email.failed,
    },
    whatsapp,
    email,
    routeHits: snapshot.routeHits,
    recentEvents: snapshot.recentEvents,
  });
}

module.exports = { notificationStatsController };
