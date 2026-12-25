import http from "node:http";
import app from "./app.js";
import mongoConnect from "./db/mongo.js";
import { verifySMTPConnection } from "./services/mail.services.js";
import { startDepositExpiryCron } from "./services/depositReconciliation.service.js";
import { validateEnv } from "./utils/validateEnv.js";
import { initTursoChartSchema, isTursoConfigured } from "./services/tursoChart.service.js";

// Validate required environment variables immediately
validateEnv();

const PORT = process.env.PORT || 5000;

const server = http.createServer(app);

async function startServer() {
  await mongoConnect();
  if (isTursoConfigured()) {
    try {
      await initTursoChartSchema();
    } catch (err) {
      console.error("⚠️ Turso chart schema init failed (charts will fall back cleanly):", err.message);
    }
  } else {
    console.warn("ℹ️ TURSO_DATABASE_URL / TURSO_AUTH_TOKEN not set — Turso chart history disabled.");
  }
  await verifySMTPConnection();
  startDepositExpiryCron();
  server.listen(PORT, () => console.log(`Server Is Listening On ${PORT}`));
}

startServer();