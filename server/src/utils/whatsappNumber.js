function normalizeWhatsappNumber(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  return raw.startsWith("whatsapp:") ? raw : `whatsapp:${raw}`;
}

function parseValidWhatsappNumber(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;

  const withoutPrefix = raw.replace(/^whatsapp:/i, "").trim();
  if (!withoutPrefix || withoutPrefix.includes("@")) return null;

  const sanitized = withoutPrefix.replace(/\s+/g, "");
  if (!/^\+\d{8,15}$/.test(sanitized)) return null;

  return normalizeWhatsappNumber(sanitized);
}

module.exports = {
  normalizeWhatsappNumber,
  parseValidWhatsappNumber,
};
