import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { all, get, run, tx } from "../db/client.js";
import { config } from "../config.js";
import { DomainError } from "./errors.js";
import { dishSafety, sanitizeUntrusted } from "./guardrails.js";
import { resolveCart } from "./cart.js";
import { catalog } from "./catalog.js";

export const orderEvents = new EventEmitter();
export const STATUSES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;

/** Re-validates the live cart against the user's profile and the restaurant state. Used by preview AND place. */
function validatedCart(userId: string) {
  const c = resolveCart(userId);
  if (!c.restaurant || !c.lines.length) throw new DomainError("CART_EMPTY", "Cart is empty. Add items first.");
  if (!c.restaurant.isOpen) throw new DomainError("RESTAURANT_CLOSED", `${c.restaurant.name} is closed and cannot take orders.`);
  for (const l of c.lines) {
    if (!l.dish.available) throw new DomainError("DISH_UNAVAILABLE", `${l.dish.name} is no longer available. Remove it from the cart.`, { dish_id: l.dish.id });
    const s = dishSafety(l.dish, c.user);
    if (!s.ok) throw new DomainError("BLOCKED_BY_PROFILE", `Cart contains "${l.dish.name}" which is unsafe for this user: ${s.reasons.join("; ")}.`, { dish_id: l.dish.id, reasons: s.reasons });
  }
  return c;
}
const cartHash = (userId: string, c: ReturnType<typeof validatedCart>) =>
  crypto.createHash("sha256").update(JSON.stringify({ u: userId, r: c.restaurant!.id, i: c.lines.map((l) => [l.dish.id, l.qty, l.dish.price]), t: c.total })).digest("hex");

export function previewOrder(userId: string) {
  const c = validatedCart(userId);
  const needsAck = c.total > config.highValueThreshold;
  const id = "cnf_" + crypto.randomBytes(16).toString("hex");
  const expires = Date.now() + config.confirmTtlMs;
  tx(() => {
    run("UPDATE confirmations SET used=1 WHERE user_id=? AND used=0", userId); // only the latest preview is valid
    run("INSERT INTO confirmations(id,user_id,cart_hash,total,needs_ack,expires_at,used) VALUES (?,?,?,?,?,?,0)", id, userId, cartHash(userId, c), c.total, needsAck ? 1 : 0, expires);
  });
  const warnings: string[] = [];
  if (c.total > c.user.budget) warnings.push(`Total ₹${c.total} is above the user's budget of ₹${c.user.budget}.`);
  if (needsAck) warnings.push(`Total is above ₹${config.highValueThreshold}. Ask the user to explicitly confirm this high amount, then call place_order with acknowledge_high_value=true.`);
  return {
    confirmation_id: id, expires_at: new Date(expires).toISOString(), expires_in_seconds: Math.floor(config.confirmTtlMs / 1000),
    restaurant: { restaurant_id: c.restaurant!.id, name: c.restaurant!.name },
    items: c.lines.map((l) => ({ dish_id: l.dish.id, name: sanitizeUntrusted(l.dish.name).text, quantity: l.qty, unit_price: l.dish.price, line_total: l.line_total })),
    total: c.total, currency: "INR", eta_minutes: c.prepMin + c.travelMin,
    requires_extra_confirmation: needsAck, over_budget: c.total > c.user.budget, warnings,
    instructions: "Show this summary to the user and wait for an explicit yes before calling place_order with this confirmation_id. Any cart change invalidates it.",
  };
}

export function placeOrder(userId: string, confirmationId: string | undefined, acknowledgeHighValue = false) {
  if (!confirmationId) throw new DomainError("CONFIRMATION_REQUIRED", "place_order requires the confirmation_id returned by preview_order.");
  const result = tx(() => {
    const conf = get("SELECT * FROM confirmations WHERE id=?", confirmationId);
    // identical error for "unknown" and "someone else's" so ids can't be probed
    if (!conf || conf.user_id !== userId) throw new DomainError("INVALID_CONFIRMATION", "Unknown confirmation_id. Call preview_order to get a new one.");
    if (conf.used) throw new DomainError("CONFIRMATION_USED", "This confirmation_id was already used or superseded. Call preview_order again.");
    if (Date.now() > conf.expires_at) throw new DomainError("CONFIRMATION_EXPIRED", "This confirmation_id has expired. Call preview_order again and re-confirm with the user.");
    const c = validatedCart(userId);
    if (cartHash(userId, c) !== conf.cart_hash) throw new DomainError("CART_CHANGED", "The cart changed after the preview. Call preview_order again and get the user's confirmation for the new cart.");
    if (conf.needs_ack && !acknowledgeHighValue) throw new DomainError("HIGH_VALUE_ACK_REQUIRED", `Order total ₹${c.total} is above ₹${config.highValueThreshold}. Ask the user to explicitly confirm this amount, then call place_order again with acknowledge_high_value=true.`, { total: c.total });
    run("UPDATE confirmations SET used=1 WHERE id=?", confirmationId);
    const id = "ORD-" + crypto.randomBytes(4).toString("hex").toUpperCase(), now = Date.now();
    const items = c.lines.map((l) => ({ dish_id: l.dish.id, name: l.dish.name, quantity: l.qty, unit_price: l.dish.price }));
    run("INSERT INTO orders(id,user_id,restaurant_id,items,total,status,created_at,prep_min,travel_min,history) VALUES (?,?,?,?,?,?,?,?,?,?)",
      id, userId, c.restaurant!.id, JSON.stringify(items), c.total, "PLACED", now, c.prepMin, c.travelMin, JSON.stringify([{ status: "PLACED", at: now }]));
    run("DELETE FROM cart_items WHERE user_id=?", userId); run("DELETE FROM carts WHERE user_id=?", userId);
    return orderView(get("SELECT * FROM orders WHERE id=?", id));
  });
  orderEvents.emit("update", { userId, order: result });
  return result;
}

// ---- lifecycle simulator: status is a pure function of elapsed simulated minutes ----
const simMinutes = (since: number, now = Date.now()) => (now - since) / (config.simSecondsPerMin * 1000);
function statusAt(o: { prep_min: number; travel_min: number }, elapsed: number): (typeof STATUSES)[number] {
  if (elapsed >= o.prep_min + o.travel_min) return "DELIVERED";
  if (elapsed >= Math.max(o.prep_min, 2)) return "OUT_FOR_DELIVERY";
  if (elapsed >= 1) return "PREPARING";
  if (elapsed >= 0.5) return "ACCEPTED";
  return "PLACED";
}
export function refreshOrder(row: any) {
  if (!row || row.status === "CANCELLED" || row.status === "DELIVERED") return row;
  const next = statusAt(row, simMinutes(row.created_at));
  if (next !== row.status) {
    const history = JSON.parse(row.history); const idx = STATUSES.indexOf(next);
    // record every skipped stage too, so history is always the full path
    const start = STATUSES.indexOf(row.status) + 1;
    const updates: { userId: string; order: ReturnType<typeof orderView> }[] = [];
    for (let i = start; i <= idx; i++) {
      history.push({ status: STATUSES[i], at: Date.now() });
      updates.push({
        userId: row.user_id,
        order: orderView({ ...row, status: STATUSES[i], history: JSON.stringify(history) }),
      });
    }
    run("UPDATE orders SET status=?, history=? WHERE id=?", next, JSON.stringify(history), row.id);
    row = { ...row, status: next, history: JSON.stringify(history) };
    for (const update of updates) orderEvents.emit("update", update);
  }
  return row;
}
export function startSimulator() {
  const t = setInterval(() => { for (const o of all("SELECT * FROM orders WHERE status NOT IN ('DELIVERED','CANCELLED')")) refreshOrder(o); }, 1000);
  t.unref(); return t;
}

export function orderView(row: any) {
  const items = JSON.parse(row.items); const rest = catalog().restaurants.get(row.restaurant_id);
  const total_eta = row.prep_min + row.travel_min;
  const remaining = ["DELIVERED", "CANCELLED"].includes(row.status) ? 0 : Math.max(0, Math.ceil(total_eta - simMinutes(row.created_at)));
  return {
    order_id: row.id, status: row.status as string, restaurant: { restaurant_id: row.restaurant_id, name: rest?.name ?? row.restaurant_id },
    items: items.map((i: any) => ({ ...i, name: sanitizeUntrusted(i.name).text })), total: row.total, placed_at: new Date(row.created_at).toISOString(),
    eta_minutes_total: total_eta, eta_minutes_remaining: remaining, can_cancel: ["PLACED", "ACCEPTED"].includes(row.status),
    history: JSON.parse(row.history).map((h: any) => ({ status: h.status, at: new Date(h.at).toISOString() })),
  };
}
export function trackOrder(userId: string, orderId?: string) {
  const row = orderId ? get("SELECT * FROM orders WHERE id=? AND user_id=?", orderId, userId) : get("SELECT * FROM orders WHERE user_id=? ORDER BY created_at DESC LIMIT 1", userId);
  if (!row) throw new DomainError("ORDER_NOT_FOUND", orderId ? `No order ${orderId} for this user.` : "This user has no orders yet.");
  return orderView(refreshOrder(row));
}
export const listOrders = (userId: string) => all("SELECT * FROM orders WHERE user_id=? ORDER BY created_at DESC LIMIT 50", userId).map((r) => orderView(refreshOrder(r)));
export function cancelOrder(userId: string, orderId: string) {
  const v = tx(() => {
    const row = get("SELECT * FROM orders WHERE id=? AND user_id=?", orderId, userId);
    if (!row) throw new DomainError("ORDER_NOT_FOUND", `No order ${orderId} for this user.`);
    const cur = refreshOrder(row);
    if (cur.status === "CANCELLED") throw new DomainError("ALREADY_CANCELLED", "Order is already cancelled.");
    if (!["PLACED", "ACCEPTED"].includes(cur.status)) throw new DomainError("CANNOT_CANCEL", `Order is ${cur.status}; it can only be cancelled before preparation starts.`, { status: cur.status });
    const history = JSON.parse(cur.history); history.push({ status: "CANCELLED", at: Date.now() });
    run("UPDATE orders SET status='CANCELLED', history=? WHERE id=?", JSON.stringify(history), orderId);
    return orderView({ ...cur, status: "CANCELLED", history: JSON.stringify(history) });
  });
  orderEvents.emit("update", { userId, order: v });
  return v;
}
