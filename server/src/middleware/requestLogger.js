const { nowIso } = require("../utils/time");
const { incrementRouteHit } = require("../state/notificationStats");

module.exports = function requestLogger(req, res, next) {
  const startedAt = Date.now();
  const routePath = req.path || req.originalUrl || "/";

  incrementRouteHit(req.method, routePath);
  console.log(
    `[${nowIso()}] [ROUTE HIT] ${req.method} ${routePath} from ${
      req.ip || req.socket?.remoteAddress || "unknown"
    }`,
  );

  res.on("finish", () => {
    const tookMs = Date.now() - startedAt;
    console.log(
      `[${nowIso()}] [ROUTE DONE] ${req.method} ${routePath} -> ${
        res.statusCode
      } (${tookMs}ms)`,
    );
  });

  next();
};
