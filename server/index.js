require("dotenv").config();

const { app } = require("./src/app");
const {
  sendMessageController,
} = require("./src/controllers/messageController");
const {
  sendWhatsappMessageController,
} = require("./src/controllers/whatsappController");
const {
  sendEmailMessageController,
} = require("./src/controllers/emailController");
const {
  notificationStatsController,
} = require("./src/controllers/statsController");
const { PORT } = require("./src/config");

app.listen(PORT, () => {
  console.log(`Notification server running on port ${PORT}`);
});

module.exports = {
  app,
  sendMessageController,
  sendWhatsappMessageController,
  sendEmailMessageController,
  notificationStatsController,
};
