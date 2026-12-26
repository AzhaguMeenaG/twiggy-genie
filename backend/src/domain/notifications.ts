import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { all, get, run } from "../db/client.js";
import { orderEvents } from "./orders.js";
import { cartEvents } from "./cart.js";

export type NotificationCategory = "login" | "order" | "delivery" | "cart";

export type NotificationRecord = {
  id: string;
  user_id: string;
  category: NotificationCategory;
  title: string;
  message: string;
  metadata: Record<string, unknown>;
  is_read: boolean;
  created_at: string;
};

export const notificationEvents = new EventEmitter();

function toView(row: any): NotificationRecord {
  let metadata: Record<string, unknown> = {};
  try {
    metadata = row.metadata ? JSON.parse(row.metadata) : {};
  } catch {
    metadata = {};
  }
  return {
    id: row.id,
    user_id: row.user_id,
    category: row.category as NotificationCategory,
    title: row.title,
    message: row.message,
    metadata,
    is_read: Boolean(row.is_read),
    created_at: new Date(row.created_at).toISOString(),
  };
}

export function unreadCountFor(userId: string): number {
  const row = get("SELECT COUNT(*) AS count FROM notifications WHERE user_id=? AND is_read=0", userId);
  return Number(row?.count ?? 0);
}

export function createNotification(
  userId: string,
  input: {
    category: NotificationCategory;
    title: string;
    message: string;
    eventKey?: string | null;
    metadata?: Record<string, unknown>;
    createdAt?: number;
  }
): NotificationRecord | null {
  const id = "ntf_" + crypto.randomBytes(8).toString("hex");
  const createdAt = input.createdAt ?? Date.now();
  const eventKey = input.eventKey ?? null;
  const metadataJson = JSON.stringify(input.metadata ?? {});
  const result = run(
    "INSERT OR IGNORE INTO notifications(id,user_id,category,title,message,event_key,metadata,is_read,created_at) VALUES (?,?,?,?,?,?,?,0,?)",
    id,
    userId,
    input.category,
    input.title,
    input.message,
    eventKey,
    metadataJson,
    createdAt
  );
  if (!result.changes) return null;
  const row = get("SELECT * FROM notifications WHERE id=?", id);
  if (!row) return null;
  const view = toView(row);
  notificationEvents.emit("created", { userId, notification: view, unread_count: unreadCountFor(userId) });
  return view;
}

export function listNotifications(userId: string, limit = 100) {
  const safeLimit = Math.min(Math.max(Math.trunc(limit) || 50, 1), 200);
  const rows = all(
    "SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC, rowid DESC LIMIT ?",
    userId,
    safeLimit
  );
  return {
    notifications: rows.map(toView),
    unread_count: unreadCountFor(userId),
  };
}

export function markNotificationRead(userId: string, id: string) {
  const row = get("SELECT * FROM notifications WHERE id=? AND user_id=?", id, userId);
  if (!row) return null;
  if (!row.is_read) {
    run("UPDATE notifications SET is_read=1 WHERE id=? AND user_id=?", id, userId);
  }
  const updated = get("SELECT * FROM notifications WHERE id=? AND user_id=?", id, userId);
  return {
    notification: toView(updated),
    unread_count: unreadCountFor(userId),
  };
}

export function markAllNotificationsRead(userId: string) {
  run("UPDATE notifications SET is_read=1 WHERE user_id=? AND is_read=0", userId);
  return { unread_count: 0 };
}

export function deleteNotification(userId: string, id: string) {
  const result = run("DELETE FROM notifications WHERE id=? AND user_id=?", id, userId);
  return {
    deleted: Number(result.changes ?? 0) > 0,
    unread_count: unreadCountFor(userId),
  };
}

export function clearNotifications(userId: string) {
  run("DELETE FROM notifications WHERE user_id=?", userId);
  return { unread_count: 0 };
}

function summarizeOrderItems(order: any): string {
  const items = Array.isArray(order?.items) ? order.items : [];
  if (!items.length) return "";
  const shown = items.slice(0, 3).map((item: any) => `${item.name} × ${item.quantity}`);
  const extra = items.length > 3 ? ` +${items.length - 3} more` : "";
  return shown.join(", ") + extra;
}

function handleOrderEvent({ userId, order }: { userId: string; order: any }) {
  if (!userId || !order?.order_id || !order?.status) return;
  const orderId = String(order.order_id);
  const status = String(order.status);
  const restName = String(order.restaurant?.name ?? "Restaurant");
  const total = Number(order.total ?? 0);
  const summary = summarizeOrderItems(order);
  const eta = Number(order.eta_minutes_remaining ?? 0);
  const eventKey = `order:${orderId}:${status}`;

  if (status === "PLACED") {
    createNotification(userId, {
      category: "order",
      title: "Order placed successfully",
      message: `Your order has been placed successfully! Order ${orderId} from ${restName}${summary ? ` (${summary})` : ""} · Total ₹${Math.round(total).toLocaleString("en-IN")}.`,
      eventKey,
      metadata: { order_id: orderId, status, restaurant_name: restName, total, item_summary: summary },
    });
    return;
  }

  if (status === "ACCEPTED") {
    createNotification(userId, {
      category: "delivery",
      title: "Order accepted",
      message: `${restName} accepted your order ${orderId}.${eta > 0 ? ` Estimated delivery in ${eta} min.` : ""}`,
      eventKey,
      metadata: { order_id: orderId, status, restaurant_name: restName, eta_minutes_remaining: eta },
    });
    return;
  }

  if (status === "PREPARING") {
    createNotification(userId, {
      category: "delivery",
      title: "Food preparation started",
      message: `${restName} has started preparing your order ${orderId}.${eta > 0 ? ` About ${eta} min remaining.` : ""}`,
      eventKey,
      metadata: { order_id: orderId, status, restaurant_name: restName, eta_minutes_remaining: eta },
    });
    return;
  }

  if (status === "OUT_FOR_DELIVERY") {
    createNotification(userId, {
      category: "delivery",
      title: "Out for delivery",
      message: `Your order ${orderId} from ${restName} is out for delivery!${eta > 0 ? ` Arriving in about ${eta} min.` : ""}`,
      eventKey,
      metadata: { order_id: orderId, status, restaurant_name: restName, eta_minutes_remaining: eta },
    });
    return;
  }

  if (status === "DELIVERED") {
    createNotification(userId, {
      category: "delivery",
      title: "Order delivered",
      message: `Your order ${orderId} from ${restName} has been delivered. Enjoy your meal!`,
      eventKey,
      metadata: { order_id: orderId, status, restaurant_name: restName },
    });
    return;
  }

  if (status === "CANCELLED") {
    createNotification(userId, {
      category: "delivery",
      title: "Order cancelled",
      message: `Your order ${orderId} from ${restName} has been cancelled.`,
      eventKey,
      metadata: { order_id: orderId, status, restaurant_name: restName },
    });
  }
}

function handleCartEvent(event: {
  userId: string;
  action: "added" | "updated" | "removed" | "cleared";
  dishName?: string;
  dishId?: string;
  restaurantName?: string;
  oldQty?: number;
  newQty?: number;
  item_count: number;
  total: number;
}) {
  if (!event.userId) return;
  if (event.action === "added") {
    createNotification(event.userId, {
      category: "cart",
      title: "Added to cart",
      message: `${event.dishName} × ${event.newQty} added to your cart${event.restaurantName ? ` from ${event.restaurantName}` : ""}.`,
      metadata: { action: "added", dish_id: event.dishId, dish_name: event.dishName, quantity: event.newQty, item_count: event.item_count, total: event.total },
    });
  } else if (event.action === "removed") {
    createNotification(event.userId, {
      category: "cart",
      title: "Removed from cart",
      message: `${event.dishName} was removed from your cart.`,
      metadata: { action: "removed", dish_id: event.dishId, dish_name: event.dishName, item_count: event.item_count, total: event.total },
    });
  } else if (event.action === "updated") {
    createNotification(event.userId, {
      category: "cart",
      title: "Cart updated",
      message: `Updated ${event.dishName} quantity from ${event.oldQty} to ${event.newQty}.`,
      metadata: { action: "updated", dish_id: event.dishId, dish_name: event.dishName, old_quantity: event.oldQty, quantity: event.newQty, item_count: event.item_count, total: event.total },
    });
  } else if (event.action === "cleared") {
    createNotification(event.userId, {
      category: "cart",
      title: "Cart cleared",
      message: "All items were removed from your cart.",
      metadata: { action: "cleared", item_count: 0, total: 0 },
    });
  }
}

let listenerRegistered = false;
export function initNotificationListeners() {
  if (listenerRegistered) return;
  listenerRegistered = true;
  orderEvents.on("update", handleOrderEvent);
  cartEvents.on("change", handleCartEvent);
}
