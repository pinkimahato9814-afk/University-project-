const nodemailer = require("nodemailer");

function assertEmailConfig() {
  if (!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD) {
    const error = new Error(
      "Missing GMAIL_USER or GMAIL_APP_PASSWORD environment variable",
    );
    error.publicError = error.message;
    error.statusCode = 500;
    throw error;
  }
}

async function sendEmail({ htmlMessage, message, subject, to }) {
  assertEmailConfig();

  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: {
      user: process.env.GMAIL_USER,
      pass: process.env.GMAIL_APP_PASSWORD,
    },
  });

  return transporter.sendMail({
    from: process.env.GMAIL_USER,
    to,
    subject,
    text: message,
    html: htmlMessage || undefined,
  });
}

module.exports = { assertEmailConfig, sendEmail };
