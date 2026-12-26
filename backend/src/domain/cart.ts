import { EventEmitter } from "node:events";
import { catalog, travelMinutes } from "./catalog.js";
import { all, get, run, tx } from "../db/client.js";
import { DomainError } from "./errors.js";
import { dishSafety, sanitizeUntrusted } from "./guardrails.js";
import { getUser } from "./search.js";
import { config } from "../config.js";

export const cartEvents = new EventEmitter();

type CartChangeEvent = { action: "added" | "updated" | "removed"; dishName: string; dishId: string; restaurantName: string; oldQty: number; newQty: number };

export function addToCart(userId: string, dishId: string, quantity: number, mode: "add" | "set" = "add", replaceCart = false) {
  const user = getUser(userId);
  const dish = catalog().dishes.get(String(dishId));
  if (!dish) throw new DomainError("DISH_NOT_FOUND", `No dish with id ${dishId}. Use search_restaurants/get_menu to find valid dish_ids.`);
  const rest = catalog().restaurants.get(dish.restaurantId)!;
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > config.maxQtyPerDish) throw new DomainError("INVALID_QUANTITY", `quantity must be an integer between 0 and ${config.maxQtyPerDish}`);
  const { view, event } = tx((): { view: ReturnType<typeof viewCart>; event: CartChangeEvent | null } => {
    const cart = get("SELECT restaurant_id FROM carts WHERE user_id=?", userId);
    const existing = get("SELECT qty FROM cart_items WHERE user_id=? AND dish_id=?", userId, dish.id)?.qty ?? 0;
    const newQty = mode === "set" ? quantity : existing + quantity;
    const replacedOther = Boolean(cart && cart.restaurant_id !== rest.id && replaceCart && newQty > 0);
    const effectiveOldQty = replacedOther ? 0 : existing;
    let ev: CartChangeEvent | null = null;
    if (newQty > 0) {
      // GUARDRAILS (checked in code on every add, independent of what any client displayed)
      if (!rest.isOpen) throw new DomainError("RESTAURANT_CLOSED", `${rest.name} is closed and cannot take orders.`, { restaurant_id: rest.id });
      if (!dish.available) throw new DomainError("DISH_UNAVAILABLE", `${dish.name} is currently unavailable.`);
      const s = dishSafety(dish, user);
      if (!s.ok) throw new DomainError("BLOCKED_BY_PROFILE", `Cannot add "${sanitizeUntrusted(dish.name).text}": ${s.reasons.join("; ")}.`, { reasons: s.reasons, dish_id: dish.id });
      if (newQty > config.maxQtyPerDish) throw new DomainError("INVALID_QUANTITY", `At most ${config.maxQtyPerDish} of one dish per order.`);
      if (cart && cart.restaurant_id !== rest.id) {
        if (!replaceCart) throw new DomainError("CART_OTHER_RESTAURANT", "Cart already has items from another restaurant. A cart holds one restaurant. Ask the user, then retry with replace_cart=true to start a new cart.", { current_restaurant_id: cart.restaurant_id });
        run("DELETE FROM cart_items WHERE user_id=?", userId); run("DELETE FROM carts WHERE user_id=?", userId);
      }
      run("INSERT INTO carts(user_id, restaurant_id) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET restaurant_id=excluded.restaurant_id", userId, rest.id);
      run("INSERT INTO cart_items(user_id,dish_id,qty) VALUES (?,?,?) ON CONFLICT(user_id,dish_id) DO UPDATE SET qty=excluded.qty", userId, dish.id, newQty);
      if (effectiveOldQty === 0) {
        ev = { action: "added", dishName: sanitizeUntrusted(dish.name).text, dishId: dish.id, restaurantName: sanitizeUntrusted(rest.name).text, oldQty: 0, newQty };
      } else if (newQty !== effectiveOldQty) {
        ev = { action: "updated", dishName: sanitizeUntrusted(dish.name).text, dishId: dish.id, restaurantName: sanitizeUntrusted(rest.name).text, oldQty: effectiveOldQty, newQty };
      }
    } else {
      run("DELETE FROM cart_items WHERE user_id=? AND dish_id=?", userId, dish.id);
      if (!get("SELECT 1 x FROM cart_items WHERE user_id=?", userId)) run("DELETE FROM carts WHERE user_id=?", userId);
      if (existing > 0) {
        ev = { action: "removed", dishName: sanitizeUntrusted(dish.name).text, dishId: dish.id, restaurantName: sanitizeUntrusted(rest.name).text, oldQty: existing, newQty: 0 };
      }
    }
    return { view: viewCart(userId), event: ev };
  });
  if (event) cartEvents.emit("change", { userId, ...event, item_count: view.item_count, total: view.total });
  return view;
}
export function clearCart(userId: string) {
  let hadItems = 0;
  const view = tx(() => {
    const row = get("SELECT COUNT(*) AS count FROM cart_items WHERE user_id=?", userId);
    hadItems = Number(row?.count ?? 0);
    run("DELETE FROM cart_items WHERE user_id=?", userId);
    run("DELETE FROM carts WHERE user_id=?", userId);
    return viewCart(userId);
  });
  if (hadItems > 0) cartEvents.emit("change", { userId, action: "cleared", item_count: 0, total: 0 });
  return view;
}

export function resolveCart(userId: string) {
  const user = getUser(userId);
  const cart = get("SELECT restaurant_id FROM carts WHERE user_id=?", userId);
  const rows = all("SELECT dish_id, qty FROM cart_items WHERE user_id=? ORDER BY dish_id", userId);
  if (!cart || !rows.length) return { user, restaurant: null, lines: [] as { dish: ReturnType<typeof dishOf>; qty: number; line_total: number }[], total: 0, prepMin: 0, travelMin: 0 };
  const restaurant = catalog().restaurants.get(cart.restaurant_id)!;
  const lines = rows.map((r: any) => { const dish = dishOf(r.dish_id); return { dish, qty: r.qty as number, line_total: dish.price * r.qty }; });
  const total = lines.reduce((s, l) => s + l.line_total, 0);
  return { user, restaurant, lines, total, prepMin: Math.max(...lines.map((l) => l.dish.prepMin)), travelMin: travelMinutes(user, restaurant) };
}
const dishOf = (id: string) => catalog().dishes.get(id)!;

export function viewCart(userId: string) {
  const c = resolveCart(userId);
  const warnings: string[] = [];
  if (c.lines.some((line) => !dishSafety(line.dish, c.user).ok)) warnings.push("One or more cart items no longer match your current diet or allergy profile. Remove them before checkout.");
  if (c.restaurant && !c.restaurant.isOpen) warnings.push(`${c.restaurant.name} is now closed.`);
  if (c.total > c.user.budget) warnings.push(`Cart total ₹${c.total} exceeds the user's default budget of ₹${c.user.budget}.`);
  if (c.total > config.highValueThreshold) warnings.push(`Cart total is above ₹${config.highValueThreshold}; explicit extra confirmation will be required.`);
  const restName = c.restaurant ? sanitizeUntrusted(c.restaurant.name) : null;
  return {
    restaurant: c.restaurant ? { restaurant_id: c.restaurant.id, name: restName!.flagged ? "Restaurant" : restName!.text, is_open: c.restaurant.isOpen } : null,
    items: c.lines.map((l) => ({ dish_id: l.dish.id, name: sanitizeUntrusted(l.dish.name).text, quantity: l.qty, unit_price: l.dish.price, line_total: l.line_total, diet: l.dish.diet, spice_level: l.dish.spice })),
    item_count: c.lines.reduce((s, l) => s + l.qty, 0), total: c.total,
    eta_minutes: c.restaurant ? c.prepMin + c.travelMin : null, budget: c.user.budget, warnings,
  };
}

export function viewCartForUi(userId: string) {
  const cart = viewCart(userId), user = getUser(userId);
  const restaurantId = cart.restaurant?.restaurant_id;
  const restaurant = restaurantId ? catalog().restaurants.get(restaurantId) : undefined;
  return {
    ...cart,
    restaurant: cart.restaurant ? { ...cart.restaurant, cuisines: restaurant?.cuisines ?? [], area: restaurant?.area ?? "", city: restaurant?.city ?? "" } : null,
    items: cart.items.map((item) => {
      const dish = catalog().dishes.get(item.dish_id);
      const safety = dish ? dishSafety(dish, user) : { ok: false, reasons: ["Dish is no longer available."] };
      return { ...item, allergens: dish?.allergens ?? [], category: dish?.category ?? "", unsafe: !safety.ok, safety_reasons: safety.reasons };
    }),
  };
}
