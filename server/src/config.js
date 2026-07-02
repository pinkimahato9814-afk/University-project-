const twilio = require("twilio");

const PORT = process.env.PORT || 5000;
const twilioClient =
  process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN
    ? twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN)
    : null;

module.exports = {
  PORT,
  twilioClient,
  DEFAULT_GMAIL_TO: process.env.GMAIL_TO || process.env.GMAIL_USER || "",
  DEFAULT_TWILIO_TO: process.env.TWILIO_WHATSAPP_TO || "",
  DEFAULT_TWILIO_CONTENT_SID:
    process.env.TWILIO_CONTENT_SID || "HXb5b62575e6e4ff6129ad7c8efe1f983e",
  DEFAULT_TWILIO_CONTENT_VARIABLES:
    process.env.TWILIO_CONTENT_VARIABLES || '{"1":"12/1","2":"3pm"}',
};
