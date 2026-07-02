async function sendMessageController(req, res) {
  return res.status(400).json({
    success: false,
    error:
      "Use dedicated routes: POST /watsapmessage for WhatsApp, POST /emailmessage for Gmail",
  });
}

module.exports = { sendMessageController };
