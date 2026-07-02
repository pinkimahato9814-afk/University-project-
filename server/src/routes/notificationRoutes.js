const express = require("express");
const {
  sendMessageController,
} = require("../controllers/messageController");
const {
  sendWhatsappMessageController,
} = require("../controllers/whatsappController");
const {
  sendEmailMessageController,
} = require("../controllers/emailController");
const {
  notificationStatsController,
} = require("../controllers/statsController");

const router = express.Router();

router.post("/watsapmessage", sendWhatsappMessageController);
router.post("/watsappmessage", sendWhatsappMessageController);
router.post("/whatsappmessage", sendWhatsappMessageController);
router.post("/emailmessage", sendEmailMessageController);
router.post("/api/watsapmessage", sendWhatsappMessageController);
router.post("/api/watsappmessage", sendWhatsappMessageController);
router.post("/api/whatsappmessage", sendWhatsappMessageController);
router.post("/api/emailmessage", sendEmailMessageController);
router.post("/api/send-message", sendMessageController);
router.get("/notification-stats", notificationStatsController);
router.get("/api/notification-stats", notificationStatsController);

module.exports = router;
