const { DEFAULT_TWILIO_TO } = require("../config");
const { markAttempt, markFailure, markSuccess } = require("../state/notificationStats");
const { nowIso } = require("../utils/time");
const {
  firstNonEmpty,
  parseRequestPayload,
  shortMessage,
} = require("../utils/payload");
const { parseValidWhatsappNumber } = require("../utils/whatsappNumber");
const {
  sendWhatsapp,
  validateWhatsappSend,
} = require("../services/whatsappService");

function resolveWhatsappInput(req, payload) {
  const requestedTo = firstNonEmpty(
    payload.to,
    payload.phone,
    payload.whatsappTo,
    payload.whatsapp_to,
    payload.receiver,
    payload.recipient,
    req.query.to,
    req.query.phone,
  );
  const to =
    parseValidWhatsappNumber(requestedTo) ||
    parseValidWhatsappNumber(DEFAULT_TWILIO_TO);
  const message = firstNonEmpty(
    payload.message,
    payload.body,
    payload.text,
    req.query.message,
  );

  return {
    invalidTo: requestedTo || DEFAULT_TWILIO_TO || null,
    message,
    messagePreview: shortMessage(message || "[template message]"),
    to,
  };
}

function respondInvalidTo(res, payload, routeTag, invalidTo, messagePreview) {
  markFailure("whatsapp", {
    route: routeTag,
    to: invalidTo,
    messagePreview,
    error: "Invalid WhatsApp phone number",
  });
  console.error(
    `[${nowIso()}] [WHATSAPP] Invalid destination from route ${routeTag}. Received: ${
      invalidTo || "empty"
    }`,
  );
  return res.status(400).json({
    success: false,
    error:
      "Valid WhatsApp phone number is required in E.164 format (example: +919827021335).",
    receivedKeys: payload && typeof payload === "object" ? Object.keys(payload) : [],
  });
}

async function sendWhatsappMessageController(req, res) {
  const routeTag = `${req.method} ${req.path}`;
  let resolvedTo = null;
  let messagePreview = null;

  try {
    const payload = parseRequestPayload(req);
    const input = resolveWhatsappInput(req, payload);
    resolvedTo = input.to;
    messagePreview = input.messagePreview;

    if (!input.to) {
      return respondInvalidTo(
        res,
        payload,
        routeTag,
        input.invalidTo,
        input.messagePreview,
      );
    }

    validateWhatsappSend({
      payload,
      message: input.message,
    });

    markAttempt("whatsapp", {
      route: routeTag,
      to: input.to,
      messagePreview: input.messagePreview,
    });

    const sent = await sendWhatsapp({
      payload,
      to: input.to,
      message: input.message,
    });
    markSuccess("whatsapp", {
      route: routeTag,
      to: input.to,
      messagePreview: input.messagePreview,
      providerId: sent.sid,
    });
    console.log(`[${nowIso()}] [WHATSAPP] Sent successfully. SID=${sent.sid}`);

    return res.status(200).json({
      success: true,
      channel: "whatsapp",
      sid: sent.sid,
    });
  } catch (error) {
    markFailure("whatsapp", {
      route: routeTag,
      to: resolvedTo,
      messagePreview,
      error: error.message,
    });
    console.error(`[${nowIso()}] sendWhatsappMessageController error:`, error.message);
    const status = error.statusCode || 500;
    const body = {
      success: false,
      error: error.publicError || "Failed to send WhatsApp message",
    };
    if (!error.publicError) body.details = error.message;
    return res.status(status).json(body);
  }
}

module.exports = { sendWhatsappMessageController };
