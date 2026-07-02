const {
  DEFAULT_TWILIO_CONTENT_SID,
  DEFAULT_TWILIO_CONTENT_VARIABLES,
  twilioClient,
} = require("../config");
const { normalizeWhatsappNumber } = require("../utils/whatsappNumber");

function getTemplateInputs(payload) {
  const contentSid =
    payload.contentSid || payload.content_sid || process.env.TWILIO_CONTENT_SID;
  const contentVariables =
    payload.contentVariables !== undefined
      ? payload.contentVariables
      : payload.content_variables !== undefined
        ? payload.content_variables
        : process.env.TWILIO_CONTENT_VARIABLES;

  return { contentSid, contentVariables };
}

function wantsTemplate(payload, message) {
  return (
    payload.useTemplate === true ||
    String(payload.useTemplate || "").toLowerCase() === "true" ||
    !message
  );
}

function publicError(message, statusCode) {
  const error = new Error(message);
  error.publicError = message;
  error.statusCode = statusCode;
  return error;
}

function assertWhatsappConfig() {
  if (!twilioClient || !process.env.TWILIO_WHATSAPP_FROM) {
    throw publicError(
      "Missing TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN or TWILIO_WHATSAPP_FROM environment variable",
      500,
    );
  }
}

function validateTemplateConfig(payload, message) {
  if (!wantsTemplate(payload, message)) return;

  const inputs = getTemplateInputs(payload);
  const contentSid = inputs.contentSid || DEFAULT_TWILIO_CONTENT_SID;
  if (!contentSid) {
    throw publicError(
      "Template mode requires contentSid or TWILIO_CONTENT_SID",
      400,
    );
  }
}

function validateWhatsappSend({ payload, message }) {
  assertWhatsappConfig();
  validateTemplateConfig(payload, message);
}

function buildTemplatePayload(twilioPayload, inputs) {
  const contentSid = inputs.contentSid || DEFAULT_TWILIO_CONTENT_SID;
  const variables =
    inputs.contentVariables !== undefined &&
    inputs.contentVariables !== null &&
    String(inputs.contentVariables).trim() !== ""
      ? inputs.contentVariables
      : DEFAULT_TWILIO_CONTENT_VARIABLES;

  if (!contentSid) throw publicError("Template mode requires contentSid", 400);

  twilioPayload.contentSid = contentSid;
  if (variables !== undefined && variables !== null && String(variables).trim()) {
    twilioPayload.contentVariables =
      typeof variables === "string" ? variables : JSON.stringify(variables);
  }
}

async function sendWhatsapp({ payload, to, message }) {
  validateWhatsappSend({ payload, message });

  const twilioPayload = {
    from: normalizeWhatsappNumber(process.env.TWILIO_WHATSAPP_FROM),
    to,
  };
  const shouldUseTemplate = wantsTemplate(payload, message);

  if (shouldUseTemplate) {
    buildTemplatePayload(twilioPayload, getTemplateInputs(payload));
  } else {
    twilioPayload.body = message;
  }

  const sent = await twilioClient.messages.create(twilioPayload);
  return { sid: sent.sid, usedTemplate: shouldUseTemplate };
}

module.exports = { sendWhatsapp, validateWhatsappSend };
