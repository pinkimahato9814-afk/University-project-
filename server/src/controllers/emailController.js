const { DEFAULT_GMAIL_TO } = require("../config");
const { markAttempt, markFailure, markSuccess } = require("../state/notificationStats");
const { assertEmailConfig, sendEmail } = require("../services/emailService");
const { nowIso } = require("../utils/time");
const {
  firstNonEmpty,
  parseRequestPayload,
  shortMessage,
} = require("../utils/payload");

function resolveEmailInput(req, payload) {
  const to = firstNonEmpty(
    payload.to,
    payload.email,
    payload.receiver,
    payload.recipient,
    req.query.to,
    DEFAULT_GMAIL_TO,
  );
  const message = firstNonEmpty(
    payload.message,
    payload.body,
    payload.text,
    req.query.message,
  );
  const htmlMessage =
    typeof payload.html === "string" && payload.html.trim() ? payload.html.trim() : "";
  const subject = firstNonEmpty(payload.subject, req.query.subject) || "Notification";

  return { htmlMessage, message, subject, to };
}

function failEmail(res, routeTag, meta, status, error) {
  markFailure("email", { route: routeTag, ...meta, error });
  console.error(`[${nowIso()}] [EMAIL] ${error} for route ${routeTag}`);
  return res.status(status).json({
    success: false,
    error,
    ...(meta.receivedKeys ? { receivedKeys: meta.receivedKeys } : {}),
  });
}

async function sendEmailMessageController(req, res) {
  const routeTag = `${req.method} ${req.path}`;
  let resolvedTo = null;
  let messagePreview = null;

  try {
    const payload = parseRequestPayload(req);
    const input = resolveEmailInput(req, payload);
    resolvedTo = input.to;
    messagePreview = shortMessage(input.message);

    if (!input.to) {
      return failEmail(
        res,
        routeTag,
        {
          to: null,
          messagePreview,
          receivedKeys:
            payload && typeof payload === "object" ? Object.keys(payload) : [],
        },
        400,
        "to is required. Send 'to' or set GMAIL_TO in .env.",
      );
    }

    if (!input.message) {
      return failEmail(
        res,
        routeTag,
        { to: input.to, messagePreview },
        400,
        "message is required for email",
      );
    }

    assertEmailConfig();
    markAttempt("email", { route: routeTag, to: input.to, messagePreview });
    console.log(
      `[${nowIso()}] [EMAIL] Sending email to ${input.to} with subject "${
        input.subject
      }"`,
    );

    const info = await sendEmail(input);
    markSuccess("email", {
      route: routeTag,
      to: input.to,
      messagePreview,
      providerId: info.messageId,
    });
    console.log(`[${nowIso()}] [EMAIL] Sent successfully. messageId=${info.messageId}`);

    return res.status(200).json({
      success: true,
      channel: "gmail",
      messageId: info.messageId,
    });
  } catch (error) {
    markFailure("email", {
      route: routeTag,
      to: resolvedTo,
      messagePreview,
      error: error.message,
    });
    console.error(`[${nowIso()}] sendEmailMessageController error:`, error.message);
    const status = error.statusCode || 500;
    const body = {
      success: false,
      error: error.publicError || "Failed to send email",
    };
    if (!error.publicError) body.details = error.message;
    return res.status(status).json(body);
  }
}

module.exports = { sendEmailMessageController };
