import path from "node:path";
import express from "express";
import cors from "cors";
import { api, errorHandler } from "./api/routes.js";
import { chat } from "./agent/chat.routes.js";
import { mcpHandler, mcpMethodNotAllowed } from "./mcp/http.js";
import { initNotificationListeners } from "./domain/notifications.js";

export function createApp() {
  initNotificationListeners();
  const app = express();
  app.set("trust proxy", 1);
  app.use(cors({ origin: true, exposedHeaders: ["Mcp-Session-Id"] }));
  app.use(express.json({ limit: "1mb" }));
  app.get("/health", (_q, r) => { r.json({ ok: true }); });
  const hits = new Map<string, number[]>();
  app.use("/api/eval/token", (req, res, next) => { // the token endpoint is intentionally unauthenticated: cap it per IP
    const now = Date.now(), h = (hits.get(req.ip ?? "?") ?? []).filter((t) => now - t < 60_000); h.push(now); hits.set(req.ip ?? "?", h);
    if (h.length > 300) { res.status(429).json({ error: { code: "RATE_LIMITED", message: "Too many token requests" } }); return; } next(); });
  app.use("/api", api);
  app.use("/api", chat);
  app.post("/mcp", mcpHandler);
  app.get("/mcp", mcpMethodNotAllowed);
  app.delete("/mcp", mcpMethodNotAllowed);
  app.use(express.static(path.resolve(import.meta.dirname, "../../web"))); // Genie web UI (single static page)
  app.use(errorHandler);
  return app;
}
