const express = require("express");
const corsMiddleware = require("./middleware/cors");
const requestLogger = require("./middleware/requestLogger");
const notificationRoutes = require("./routes/notificationRoutes");

const app = express();

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(corsMiddleware);
app.use(requestLogger);
app.use(notificationRoutes);

module.exports = { app };
