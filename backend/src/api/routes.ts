import crypto from "node:crypto";
import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { get, run } from "../db/client.js";
import { hashPassword, issueToken, requireAuth, verifyPassword } from "../auth/auth.js";
import { DomainError } from "../domain/errors.js";
import { getMenu, getUser, searchRestaurants } from "../domain/search.js";
import { addToCart, clearCart, viewCartForUi } from "../domain/cart.js";
import { alternativesForUser, matchDishes } from "../domain/dishes.js";
import { cancelOrder, listOrders, orderEvents, placeOrder, previewOrder, trackOrder } from "../domain/orders.js";
import { normCity } from "../domain/catalog.js";
import { deleteStatedPreference, statedPreferences, suggestionsFor } from "../agent/memory.js";
import { llmConfiguration, llmErrorDetails, testLLMConnection } from "../agent/llm.js";
import {
  clearNotifications,
  createNotification,
  deleteNotification,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  notificationEvents,
} from "../domain/notifications.js";

const Diet = z.enum(["veg", "jain", "eggetarian", "nonveg"]);
const Profile = z.object({ name: z.string().max(80).optional(), phone: z.string().max(30).optional(), address: z.string().max(300).optional(), city: z.string().max(60).optional(), lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional(),
  diet: Diet.optional(), allergens: z.array(z.string().max(40)).max(20).optional(), budget: z.number().int().min(50).max(100000).optional() });

const h = (fn: (req: Request, res: Response) => unknown) => async (req: Request, res: Response, next: NextFunction) => { try { res.json(await fn(req, res)); } catch (e) { next(e); } };
const publicUser = (id: string) => { const u = getUser(id); const row = get("SELECT email,phone FROM users WHERE id=?", id); return { id, email: row.email, name: u.name, phone: row.phone, address: u.address, city: u.city, lat: u.lat, lng: u.lng, diet: u.diet, allergens: u.allergens, budget: u.budget }; };
function createUser(email: string, password: string, p: z.infer<typeof Profile>) {
  const id = "usr_" + crypto.randomBytes(8).toString("hex");
  run("INSERT INTO users(id,email,pass_hash,name,phone,address,city,lat,lng,diet,allergens,budget,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
    id, email.toLowerCase(), hashPassword(password), p.name ?? null, p.phone ?? null, p.address ?? null, p.city ?? null, p.lat ?? null, p.lng ?? null, p.diet ?? "nonveg", JSON.stringify((p.allergens ?? []).map((a) => a.trim().toLowerCase()).filter(Boolean)), p.budget ?? 500, Date.now());
  return id;
}

export const api = Router();

// ---------- LLM setup diagnostics ----------
api.get("/llm/status", (_req, res) => {
  const config = llmConfiguration();
  res.json({
    configured: config.configured,
    provider: config.provider,
    model: config.model,
    key_hint: config.keyHint,
    env_file_path: config.envFilePath,
    env_file_found: config.envFileFound,
    hint: config.hint,
  });
});

const llmTestRequests = new Map<string, number[]>();
api.post("/llm/test", requireAuth, async (req, res) => {
  const now = Date.now();
  const timestamps = (llmTestRequests.get(req.userId!) ?? []).filter((time) => now - time < 60_000);
  if (timestamps.length >= 5) {
    res.status(429).json({ ok: false, error_code: "LLM_TEST_RATE_LIMITED", message: "Connection tests are limited to five per minute. Please wait and try again." });
    return;
  }
  timestamps.push(now);
  llmTestRequests.set(req.userId!, timestamps);
  try {
    res.json(await testLLMConnection());
  } catch (error) {
    const details = llmErrorDetails(error);
    res.json({ ok: false, error_code: details.code, message: details.message });
  }
});

// ---------- auth / profile (M1) ----------
api.post("/auth/signup", h((req, res) => {
  const b = z.object({ email: z.string().email(), password: z.string().min(8).max(100) }).and(Profile).parse(req.body);
  if (get("SELECT 1 x FROM users WHERE email=?", b.email.toLowerCase())) throw new DomainError("EMAIL_TAKEN", "An account with this email already exists.");
  const id = createUser(b.email, b.password, b); res.status(201);
  const token = issueToken(id, "session");
  const key = crypto.createHash("sha256").update(token).digest("hex").slice(0, 16);
  const user = publicUser(id);
  createNotification(id, {
    category: "login",
    title: "Welcome to Twiggy Genie",
    message: `Welcome${user.name ? `, ${user.name}` : ""}! Your Twiggy Genie food assistant is ready.`,
    eventKey: `signup:${key}`,
    metadata: { event: "signup" },
  });
  return { token, user };
}));
api.post("/auth/login", h((req) => {
  const b = z.object({ email: z.string().email(), password: z.string() }).parse(req.body);
  const u = get("SELECT id, pass_hash FROM users WHERE email=?", b.email.toLowerCase());
  if (!u || !verifyPassword(b.password, u.pass_hash)) throw new DomainError("BAD_CREDENTIALS", "Invalid email or password.");
  const token = issueToken(u.id, "session");
  const key = crypto.createHash("sha256").update(token).digest("hex").slice(0, 16);
  const user = publicUser(u.id);
  createNotification(u.id, {
    category: "login",
    title: "Welcome back",
    message: "Welcome back! Your Twiggy Genie food assistant is ready.",
    eventKey: `login:${key}`,
    metadata: { event: "login" },
  });
  return { token, user };
}));
api.get("/me", requireAuth, h((req) => publicUser(req.userId!)));
api.put("/me", requireAuth, h((req) => {
  const p = Profile.parse(req.body); const cur = getUser(req.userId!);
  run("UPDATE users SET name=?,phone=?,address=?,city=?,lat=?,lng=?,diet=?,allergens=?,budget=? WHERE id=?", p.name ?? cur.name ?? null, p.phone ?? get("SELECT phone FROM users WHERE id=?", req.userId)?.phone ?? null, p.address ?? cur.address ?? null, p.city ?? cur.city, p.lat ?? cur.lat, p.lng ?? cur.lng,
    p.diet ?? cur.diet, JSON.stringify((p.allergens ?? cur.allergens).map((a) => a.trim().toLowerCase())), p.budget ?? cur.budget, req.userId);
  return publicUser(req.userId!);
}));
api.get("/preferences", requireAuth, h((req) => ({ preferences: statedPreferences(req.userId!) })));
api.delete("/preferences/:key", requireAuth, h((req) => {
  const key = z.enum(["spice_level", "budget_cap", "cuisine"]).parse(req.params.key);
  return { preferences: deleteStatedPreference(req.userId!, key) };
}));
/** Long-lived token for Claude Desktop / Cursor / MCP Inspector, scoped to the logged-in user. */
api.post("/auth/mcp-token", requireAuth, h((req) => ({ token: issueToken(req.userId!, "mcp"), mcp_url_path: "/mcp" })));

// Contract used by the organisers' automated tests: fresh user with the given profile -> bearer token usable on /mcp
api.post("/eval/token", h((req) => {
  const b = z.object({ diet: Diet.default("nonveg"), allergens: z.array(z.string()).default([]), city: z.string().optional(), budget: z.number().optional() }).parse(req.body ?? {});
  const id = createUser(`eval_${crypto.randomBytes(6).toString("hex")}@eval.twiggy.local`, crypto.randomBytes(16).toString("hex"), { diet: b.diet, allergens: b.allergens, city: b.city, budget: b.budget ? Math.max(50, Math.round(b.budget)) : 500 });
  void normCity;
  return { token: issueToken(id, "eval") };
}));

// ---------- commerce (M2) ----------
const num = z.coerce.number();
const bool = z.preprocess((v) => v === true || v === "true" || v === "1", z.boolean());
api.get("/restaurants", requireAuth, h((req) => {
  const q = z.object({ query: z.string().optional(), cuisine: z.string().optional(), veg_only: bool.optional(), max_price: num.optional(), min_rating: num.optional(), max_eta_min: num.optional(), min_spice: num.optional(), max_spice: num.optional(), open_only: z.preprocess((v) => v !== "false", z.boolean()).optional(), city: z.string().optional(), limit: num.optional() }).parse(req.query);
  return searchRestaurants(getUser(req.userId!), q);
}));
api.get("/restaurants/:id/menu", requireAuth, h((req) => getMenu(getUser(req.userId!), String(req.params.id))));
api.get("/dishes/match", requireAuth, h((req) => {
  const q = z.object({ q: z.string().min(1).max(160), restaurant_id: z.string().optional() }).parse(req.query);
  return matchDishes(getUser(req.userId!), q.q, q.restaurant_id);
}));
api.get("/dishes/:id/alternatives", requireAuth, h((req) => {
  const q = z.object({ spice: z.enum(["less", "more"]).optional() }).parse(req.query);
  return alternativesForUser(req.userId!, String(req.params.id), q.spice);
}));
api.get("/suggestions", requireAuth, h(async (req) => {
  const now = typeof req.query.now === "string" ? new Date(req.query.now) : new Date();
  if (Number.isNaN(now.getTime())) throw new DomainError("INVALID_INPUT", "now must be a valid date/time.");
  return suggestionsFor(req.userId!, now);
}));
api.get("/cart", requireAuth, h((req) => viewCartForUi(req.userId!)));
api.post("/cart/items", requireAuth, h((req) => { const b = z.object({ dish_id: z.coerce.string(), quantity: z.number().int().default(1), mode: z.enum(["add", "set"]).default("add"), replace_cart: z.boolean().default(false) }).parse(req.body); addToCart(req.userId!, b.dish_id, b.quantity, b.mode, b.replace_cart); return viewCartForUi(req.userId!); }));
api.delete("/cart", requireAuth, h((req) => { clearCart(req.userId!); return viewCartForUi(req.userId!); }));
api.post("/orders/preview", requireAuth, h((req) => previewOrder(req.userId!)));
api.post("/orders", requireAuth, h((req, res) => { const b = z.object({ confirmation_id: z.string().optional(), acknowledge_high_value: z.boolean().default(false) }).parse(req.body ?? {}); res.status(201); return placeOrder(req.userId!, b.confirmation_id, b.acknowledge_high_value); }));
api.get("/orders", requireAuth, h((req) => ({ orders: listOrders(req.userId!) })));
api.get("/orders/:id", requireAuth, h((req) => trackOrder(req.userId!, String(req.params.id))));
api.post("/orders/:id/cancel", requireAuth, h((req) => cancelOrder(req.userId!, String(req.params.id))));

// ---------- notifications ----------
api.get("/notifications", requireAuth, h((req) => {
  const limit = req.query.limit ? z.coerce.number().int().min(1).max(200).parse(req.query.limit) : 100;
  return listNotifications(req.userId!, limit);
}));
api.post("/notifications/read-all", requireAuth, h((req) => markAllNotificationsRead(req.userId!)));
api.post("/notifications/:id/read", requireAuth, h((req) => {
  const result = markNotificationRead(req.userId!, String(req.params.id));
  if (!result) throw new DomainError("NOTIFICATION_NOT_FOUND", "Notification not found.");
  return result;
}));
api.delete("/notifications/:id", requireAuth, h((req) => {
  const result = deleteNotification(req.userId!, String(req.params.id));
  if (!result.deleted) throw new DomainError("NOTIFICATION_NOT_FOUND", "Notification not found.");
  return { ok: true, unread_count: result.unread_count };
}));
api.delete("/notifications", requireAuth, h((req) => clearNotifications(req.userId!)));

// ---------- live tracking over SSE (G3) ----------
api.get("/orders/:id/events", requireAuth, (req, res) => {
  const uid = req.userId!, id = String(req.params.id);
  let first; try { first = trackOrder(uid, id); } catch (e) { res.status(404).json({ error: (e as DomainError).toJSON?.() }); return; }
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" }).flushHeaders();
  const send = (o: unknown) => res.write(`event: order\ndata: ${JSON.stringify(o)}\n\n`);
  send(first);
  const on = ({ userId, order: o }: any) => { if (o.order_id === id && userId === uid) { send(o); if (["DELIVERED", "CANCELLED"].includes(o.status)) res.end(); } };
  orderEvents.on("update", on);
  const ka = setInterval(() => res.write(": keepalive\n\n"), 20000);
  req.on("close", () => { orderEvents.off("update", on); clearInterval(ka); });
});

api.get("/events", requireAuth, (req, res) => {
  const userId = req.userId!;
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", "X-Accel-Buffering": "no" }).flushHeaders();
  const onUpdate = (event: { userId: string; order: unknown }) => {
    if (event.userId === userId && !res.writableEnded) res.write(`event: order\ndata: ${JSON.stringify(event.order)}\n\n`);
  };
  const heartbeat = setInterval(() => { if (!res.writableEnded) res.write(": heartbeat\n\n"); }, 20000);
  orderEvents.on("update", onUpdate);
  res.on("close", () => {
    orderEvents.off("update", onUpdate);
    clearInterval(heartbeat);
  });
});

api.get("/notifications/events", requireAuth, (req, res) => {
  const userId = req.userId!;
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", "X-Accel-Buffering": "no" }).flushHeaders();
  const onNotification = (event: { userId: string; notification: unknown; unread_count: number }) => {
    if (event.userId === userId && !res.writableEnded) {
      res.write(`event: notification\ndata: ${JSON.stringify({ notification: event.notification, unread_count: event.unread_count })}\n\n`);
    }
  };
  const heartbeat = setInterval(() => { if (!res.writableEnded) res.write(": heartbeat\n\n"); }, 20000);
  notificationEvents.on("created", onNotification);
  res.on("close", () => {
    notificationEvents.off("created", onNotification);
    clearInterval(heartbeat);
  });
});

export function errorHandler(err: any, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof DomainError) { const status = err.code === "UNAUTHENTICATED" ? 401 : /NOT_FOUND/.test(err.code) ? 404 : 409; res.status(status).json({ error: err.toJSON() }); return; }
  if (err instanceof z.ZodError) { res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Invalid input", details: err.issues } }); return; }
  console.error(err); res.status(500).json({ error: { code: "INTERNAL", message: "Internal error" } });
}
