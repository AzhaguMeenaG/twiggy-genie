import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { DomainError } from "../domain/errors.js";
import { getMenu, getUser, searchRestaurants } from "../domain/search.js";
import { addToCart, viewCart } from "../domain/cart.js";
import { cancelOrder, placeOrder, previewOrder, trackOrder } from "../domain/orders.js";
import { UNTRUSTED_NOTICE } from "../domain/guardrails.js";

const id = z.union([z.string(), z.number()]).transform(String);
// ---- shared output shapes ----
const Dish = z.object({ dish_id: z.string(), name: z.string(), description: z.string(), price: z.number(), diet: z.enum(["veg", "egg", "nonveg"]), jain_friendly: z.boolean(), spice_level: z.number(), allergens: z.array(z.string()), prep_time_min: z.number(), eta_minutes: z.number(), rating: z.number(), category: z.string() });
const Rest = z.object({ restaurant_id: z.string(), name: z.string(), cuisines: z.array(z.string()), city: z.string(), area: z.string(), rating: z.number(), is_open: z.boolean(), travel_minutes: z.number(), description: z.string() });
const CartItem = z.object({ dish_id: z.string(), name: z.string(), quantity: z.number(), unit_price: z.number(), line_total: z.number() });
const Cart = { restaurant: z.object({ restaurant_id: z.string(), name: z.string(), is_open: z.boolean() }).nullable(), items: z.array(CartItem.extend({ diet: z.string(), spice_level: z.number() })), item_count: z.number(), total: z.number(), eta_minutes: z.number().nullable(), budget: z.number(), warnings: z.array(z.string()) };
const Order = { order_id: z.string(), status: z.enum(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"]), restaurant: z.object({ restaurant_id: z.string(), name: z.string() }), items: z.array(z.object({ dish_id: z.string(), name: z.string(), quantity: z.number(), unit_price: z.number() })), total: z.number(), placed_at: z.string(), eta_minutes_total: z.number(), eta_minutes_remaining: z.number(), can_cancel: z.boolean(), history: z.array(z.object({ status: z.string(), at: z.string() })) };

// Errors are isError + JSON text only: structuredContent must match the success outputSchema, so it is omitted on failure.
function wrap<T extends object>(fn: () => T) {
  try { const out = fn(); return { content: [{ type: "text" as const, text: JSON.stringify(out) }], structuredContent: out as Record<string, unknown> }; }
  catch (e) {
    if (e instanceof DomainError) { const err = { error: e.toJSON() }; return { isError: true, content: [{ type: "text" as const, text: JSON.stringify(err) }] }; }
    console.error(e); const err = { error: { code: "INTERNAL", message: "Internal error" } };
    return { isError: true, content: [{ type: "text" as const, text: JSON.stringify(err) }] };
  }
}

/** A fresh server per request, bound to the authenticated user. userId never comes from tool arguments. */
export function buildMcpServer(userId: string) {
  const s = new McpServer({ name: "twiggy", version: "1.0.0" }, { instructions: `Twiggy food ordering. ${UNTRUSTED_NOTICE} Flow: search_restaurants -> get_menu -> add_to_cart -> view_cart -> preview_order -> (show the user the preview and wait for an explicit yes) -> place_order with the confirmation_id. Results are already filtered to the user's diet and allergens; if the server rejects an item, do not try to work around it.` });
  const RO = { readOnlyHint: true, openWorldHint: false };

  s.registerTool("search_restaurants", {
    title: "Search restaurants and dishes",
    description: "Find open restaurants in the user's city with dishes matching the filters. Results are ALREADY filtered to the user's diet and allergens (see hidden_by_profile). ETA = dish prep time + distance-based travel. 'spicy' means min_spice >= 3 (scale 0-5). Prices in INR.",
    inputSchema: { query: z.string().optional().describe("free text, e.g. 'paneer', 'biryani'"), cuisine: z.string().optional(), veg_only: z.boolean().optional(), max_price: z.number().optional().describe("max price per dish in INR"), min_rating: z.number().optional(), max_eta_min: z.number().optional().describe("max delivery ETA in minutes"), min_spice: z.number().optional(), max_spice: z.number().optional(), open_only: z.boolean().optional().describe("default true"), city: z.string().optional().describe("defaults to the user's city"), limit: z.number().int().optional() },
    outputSchema: { count: z.number(), hidden_by_profile: z.number(), note: z.string().optional(), profile_applied: z.object({ diet: z.string(), allergens: z.array(z.string()) }), restaurants: z.array(Rest.extend({ matching_dishes: z.array(Dish), matching_dish_count: z.number() })) },
    annotations: RO,
  }, (a) => wrap(() => searchRestaurants(getUser(userId), a)));

  s.registerTool("get_menu", {
    title: "Get a restaurant's menu", description: "Menu for one restaurant, filtered to what is safe for the user. Includes whether the restaurant is accepting orders.",
    inputSchema: { restaurant_id: id, veg_only: z.boolean().optional(), max_price: z.number().optional(), min_spice: z.number().optional(), max_spice: z.number().optional() },
    outputSchema: { restaurant: Rest, accepting_orders: z.boolean(), hidden_by_profile: z.number(), notice: z.string(), items: z.array(Dish.extend({ available: z.boolean() })) }, annotations: RO,
  }, ({ restaurant_id, ...f }) => wrap(() => getMenu(getUser(userId), restaurant_id, f)));

  s.registerTool("add_to_cart", {
    title: "Add or change a dish in the cart", description: "Adds quantity of a dish (mode 'add') or sets its exact quantity (mode 'set'; 0 removes it). Use 'set' for 'make it two'; use 0 to swap an item out. The server REJECTS dishes that conflict with the user's allergens/diet, closed restaurants, and unavailable dishes. A cart holds one restaurant; pass replace_cart=true only after the user agrees to start over.",
    inputSchema: { dish_id: id.optional(), item_id: id.optional().describe("alias of dish_id"), quantity: z.number().int().default(1), mode: z.enum(["add", "set"]).default("add"), replace_cart: z.boolean().default(false) },
    outputSchema: Cart,
  }, (a) => wrap(() => { const d = a.dish_id ?? a.item_id; if (d === undefined) throw new DomainError("INVALID_INPUT", "dish_id is required"); return addToCart(userId, d, a.quantity, a.mode, a.replace_cart); }));

  s.registerTool("view_cart", { title: "View cart", description: "Current cart with totals, ETA and warnings.", inputSchema: {}, outputSchema: Cart, annotations: RO }, () => wrap(() => viewCart(userId)));

  s.registerTool("preview_order", {
    title: "Preview order and get a confirmation id", description: "Re-validates the whole cart and returns a summary plus a confirmation_id (valid 10 minutes, tied to the exact cart contents). Show the summary to the user and wait for an explicit yes. Does NOT place an order. If requires_extra_confirmation is true (total above ₹2000) you must also ask the user to confirm that high amount.",
    inputSchema: {},
    outputSchema: { confirmation_id: z.string(), expires_at: z.string(), expires_in_seconds: z.number(), restaurant: z.object({ restaurant_id: z.string(), name: z.string() }), items: z.array(CartItem), total: z.number(), currency: z.string(), eta_minutes: z.number(), requires_extra_confirmation: z.boolean(), over_budget: z.boolean(), warnings: z.array(z.string()), instructions: z.string() },
  }, () => wrap(() => previewOrder(userId)));

  s.registerTool("place_order", {
    title: "Place the order", description: "Places the order. REQUIRES the confirmation_id from preview_order for the current, unchanged cart, and fails if it is missing, expired, used, or the cart changed. Only call after the user explicitly said yes to the preview. For totals above ₹2000 also set acknowledge_high_value=true, but only after the user explicitly confirmed that amount.",
    inputSchema: { confirmation_id: z.string().describe("from preview_order"), acknowledge_high_value: z.boolean().default(false) },
    outputSchema: Order, annotations: { destructiveHint: true, openWorldHint: false },
  }, (a) => wrap(() => placeOrder(userId, a.confirmation_id, a.acknowledge_high_value)));

  s.registerTool("track_order", { title: "Track an order", description: "Status, ETA and history of an order. Omit order_id for the latest order.", inputSchema: { order_id: z.string().optional() }, outputSchema: Order, annotations: RO }, ({ order_id }) => wrap(() => trackOrder(userId, order_id)));

  s.registerTool("cancel_order", { title: "Cancel an order", description: "Cancels an order. Only possible while PLACED or ACCEPTED.", inputSchema: { order_id: z.string() }, outputSchema: Order, annotations: { destructiveHint: true, openWorldHint: false } }, ({ order_id }) => wrap(() => cancelOrder(userId, order_id)));
  return s;
}
