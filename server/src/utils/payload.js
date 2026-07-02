function parseRequestPayload(req) {
  let body = {};

  if (req.body && typeof req.body === "object") {
    body = req.body;
  } else if (typeof req.body === "string") {
    try {
      body = JSON.parse(req.body);
    } catch {
      body = {};
    }
  }

  if (body?.payload && typeof body.payload === "object") return body.payload;
  if (body?.data && typeof body.data === "object") return body.data;
  return body;
}

function firstNonEmpty(...values) {
  for (const value of values) {
    if (value === undefined || value === null) continue;
    const text = String(value).trim();
    if (text) return text;
  }
  return "";
}

function shortMessage(value) {
  const text = String(value || "").trim();
  if (!text) return null;
  return text.length > 120 ? `${text.slice(0, 120)}...` : text;
}

module.exports = {
  firstNonEmpty,
  parseRequestPayload,
  shortMessage,
};
