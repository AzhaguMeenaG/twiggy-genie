import { all, get, run } from "../db/client.js";
import { catalog, normCity, travelMinutes } from "../domain/catalog.js";
import { dishSafety } from "../domain/guardrails.js";
import { getUser, searchRestaurants } from "../domain/search.js";

export type MealSlot = "breakfast" | "lunch" | "snacks" | "dinner" | "late night";
export type StatedPreferences = { spice_level?: number; budget_cap?: number; cuisine?: string };
export type Suggestion = {
  kind: "memory" | "time";
  title: string;
  reason: string;
  dish_id: string;
  restaurant_id: string;
  price: number;
  eta_minutes: number;
  prompt: string;
};

export function mealSlot(date: Date, timezone = "Asia/Kolkata"): MealSlot {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", hourCycle: "h23" }).format(date));
  if (hour >= 6 && hour < 11) return "breakfast";
  if (hour >= 11 && hour < 16) return "lunch";
  if (hour >= 16 && hour < 19) return "snacks";
  if (hour >= 19 && hour < 23) return "dinner";
  return "late night";
}

type PastItem = { dish_id: string; name: string; restaurant_id: string; restaurant_name: string; count: number; recent: number; spice: number };
type Preferences = { restaurants: { id: string; name: string; count: number; recent: number }[]; dishes: PastItem[]; typicalSpice: number | null; typicalHour: number | null; averageSpend: number | null };

export function pastPreferences(userId: string): Preferences {
  const user = getUser(userId), cat = catalog();
  const rows = all<{ restaurant_id: string; items: string; created_at: number }>(
    "SELECT restaurant_id, items, created_at FROM orders WHERE user_id=? AND status!='CANCELLED' ORDER BY created_at DESC LIMIT 100", userId,
  );
  const restaurants = new Map<string, { count: number; recent: number }>();
  const dishes = new Map<string, PastItem>();
  const safeOrders: { hour: number; spend: number; spice: number[] }[] = [];
  const now = Date.now();
  for (const row of rows) {
    const recent = 1 / (1 + Math.max(0, now - row.created_at) / (30 * 86400000));
    const items = JSON.parse(row.items) as { dish_id?: string; name?: string; quantity?: number }[];
    let safeCount = 0;
    const spices: number[] = [];
    for (const item of items) {
      const dish = item.dish_id ? cat.dishes.get(item.dish_id) : undefined;
      const rest = dish ? cat.restaurants.get(dish.restaurantId) : undefined;
      if (!dish || !rest || !dish.available || !rest.isOpen || !dishSafety(dish, user).ok) continue;
      const quantity = Math.max(1, Number(item.quantity) || 1);
      const existing = dishes.get(dish.id) ?? { dish_id: dish.id, name: dish.name, restaurant_id: rest.id, restaurant_name: rest.name, count: 0, recent: 0, spice: dish.spice };
      existing.count++;
      existing.recent += recent;
      dishes.set(dish.id, existing);
      safeCount += quantity;
      spices.push(dish.spice);
    }
    if (safeCount) {
      const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23" }).format(new Date(row.created_at)));
      const safeTotal = items.reduce((sum, item) => {
        const dish = item.dish_id ? cat.dishes.get(item.dish_id) : undefined;
        return dish && dish.available && cat.restaurants.get(dish.restaurantId)?.isOpen && dishSafety(dish, user).ok
          ? sum + dish.price * Math.max(1, Number(item.quantity) || 1) : sum;
      }, 0);
      safeOrders.push({ hour, spend: safeTotal, spice: spices });
      const old = restaurants.get(row.restaurant_id) ?? { count: 0, recent: 0 };
      old.count++;
      old.recent += recent;
      restaurants.set(row.restaurant_id, old);
    }
  }
  const recentSort = <T extends { count: number; recent: number }>(a: T, b: T) => b.count - a.count || b.recent - a.recent;
  const restaurantList = [...restaurants.entries()].map(([id, v]) => ({ id, name: cat.restaurants.get(id)?.name ?? id, ...v })).sort(recentSort);
  const dishList = [...dishes.values()].sort(recentSort);
  const spices = safeOrders.flatMap((order) => order.spice);
  const typicalHour = safeOrders.length
    ? Math.round(safeOrders.reduce((sum, order) => sum + order.hour, 0) / safeOrders.length)
    : null;
  return {
    restaurants: restaurantList,
    dishes: dishList,
    typicalSpice: spices.length ? Math.round(spices.reduce((sum, value) => sum + value, 0) / spices.length * 10) / 10 : null,
    typicalHour,
    averageSpend: safeOrders.length ? Math.round(safeOrders.reduce((sum, order) => sum + order.spend, 0) / safeOrders.length) : null,
  };
}

/** G2: preference memory is revalidated against the current profile every time it is read. */
export function pastOrdersNote(userId: string): string {
  if (!get("SELECT 1 found FROM users WHERE id=?", userId)) return "";
  const prefs = pastPreferences(userId);
  if (!prefs.dishes.length) return "";
  const time = prefs.typicalHour == null ? "" : ` Usual order time is around ${prefs.typicalHour}:00 India time.`;
  const spice = prefs.typicalSpice == null ? "" : ` Typical spice level is ${prefs.typicalSpice}/5.`;
  const spend = prefs.averageSpend == null ? "" : ` Average safe order spend is ₹${prefs.averageSpend}.`;
  return `USER HISTORY (current-profile-safe past orders): most ordered from ${prefs.restaurants[0]?.name ?? "their usual restaurant"} (${prefs.restaurants[0]?.count ?? 0} order(s)); usual dishes: ${prefs.dishes.slice(0, 3).map((d) => `${d.name} x${d.count}`).join(", ")}.${spice}${time}${spend} If the user asks for "my usual", "the usual" or "same as last time", select exactly ONE concrete currently-safe dish from this history, use search_restaurants to verify it is currently available/open, add it to the cart and preview it. Never place it without the user's later explicit yes.`;
}

export function statedPreferences(userId: string): StatedPreferences {
  const row = get<{ preferences: string }>("SELECT preferences FROM user_preferences WHERE user_id=?", userId);
  return row ? JSON.parse(row.preferences) as StatedPreferences : {};
}

export function rememberExplicitPreferences(userId: string, message: string): StatedPreferences {
  const explicit = /\b(i (?:prefer|like|usually|normally)|my (?:usual|preferred|budget)|remember that|from now on)\b/i.test(message);
  if (!explicit || /\b(i don't|i do not|i hate|i dislike)\b/i.test(message)) return statedPreferences(userId);
  const preferences = statedPreferences(userId);
  if (/\b(spicy|hot|mild|less spicy|medium spice)\b/i.test(message)) {
    preferences.spice_level = /\b(mild|less spicy)\b/i.test(message) ? 1 : /\bmedium spice\b/i.test(message) ? 3 : 4;
  }
  if (/\b(?:budget|spend|spending|price)\b/i.test(message)) {
    const amount = /(?:₹|rs\.?\s*)([\d,]+)/i.exec(message)?.[1] ??
      /(?:under|up to|upto|budget(?: cap)?(?: of)?|spend(?:ing)?(?: up to)?)\s+(?:₹|rs\.?\s*)?([\d,]+)/i.exec(message)?.[1];
    if (amount) preferences.budget_cap = Math.max(50, Math.min(100000, Math.round(Number(amount))));
  }
  const cuisines = ["south indian", "north indian", "chinese", "italian", "thai", "mexican", "continental"];
  const cuisine = cuisines.find((name) => message.toLowerCase().includes(name));
  if (cuisine) preferences.cuisine = cuisine;
  run("INSERT INTO user_preferences(user_id,preferences) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET preferences=excluded.preferences", userId, JSON.stringify(preferences));
  return preferences;
}

export function deleteStatedPreference(userId: string, key: keyof StatedPreferences) {
  const preferences = statedPreferences(userId);
  delete preferences[key];
  run("INSERT INTO user_preferences(user_id,preferences) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET preferences=excluded.preferences", userId, JSON.stringify(preferences));
  return preferences;
}

export function statedPreferencesNote(preferences: StatedPreferences) {
  const values = [
    preferences.spice_level == null ? "" : `spice ${preferences.spice_level}/5`,
    preferences.budget_cap == null ? "" : `usual budget cap ₹${preferences.budget_cap}`,
    preferences.cuisine ? `${preferences.cuisine} cuisine` : "",
  ].filter(Boolean);
  return values.length ? `Explicitly stated preferences: ${values.join(", ")}.` : "";
}

const SLOT_QUERIES: Record<MealSlot, string[]> = {
  breakfast: ["dosa", "idli", "upma"],
  lunch: ["biryani", "thali", "rice"],
  snacks: ["chaat", "samosa", "snack"],
  dinner: ["curry", "biryani", "thali"],
  "late night": ["dessert", "ice", "sweet"],
};
const weatherCache = new Map<string, { until: number; type: "rain" | "cold" | "hot" | null }>();
export const clearWeatherCache = () => weatherCache.clear();
const cityPoint = (city: string) => {
  const restaurants = [...catalog().restaurants.values()].filter((r) => normCity(r.city) === normCity(city) && r.lat != null && r.lng != null);
  if (!restaurants.length) return null;
  return { lat: restaurants.reduce((sum, r) => sum + r.lat!, 0) / restaurants.length, lng: restaurants.reduce((sum, r) => sum + r.lng!, 0) / restaurants.length };
};
async function weatherFor(city: string): Promise<"rain" | "cold" | "hot" | null> {
  const key = normCity(city), cached = weatherCache.get(key);
  if (cached && cached.until > Date.now()) return cached.type;
  try {
    const point = cityPoint(city);
    if (!point) return null;
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${point.lat}&longitude=${point.lng}&current=temperature_2m,precipitation,rain,weather_code`;
    const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
    if (!response.ok) return null;
    const payload = await response.json() as { current?: { temperature_2m?: number; precipitation?: number; rain?: number; weather_code?: number } };
    const current = payload.current;
    const type = !current ? null : (Number(current.precipitation ?? 0) > 0 || Number(current.rain ?? 0) > 0 || [51, 53, 55, 61, 63, 65, 80, 81, 82].includes(Number(current.weather_code)))
      ? "rain" : Number(current.temperature_2m) < 18 ? "cold" : Number(current.temperature_2m) > 30 ? "hot" : null;
    weatherCache.set(key, { until: Date.now() + 30 * 60_000, type });
    return type;
  } catch {
    return null;
  }
}

export async function suggestionsFor(userId: string, date = new Date()) {
  const user = getUser(userId), slot = mealSlot(date), prefs = pastPreferences(userId);
  const memory: Suggestion[] = prefs.dishes.filter((d) => {
    const dish = catalog().dishes.get(d.dish_id), rest = catalog().restaurants.get(d.restaurant_id);
    return !!dish && !!rest && rest.isOpen && dish.available && dish.price <= user.budget && dishSafety(dish, user).ok;
  }).slice(0, 2).map((past) => {
    const dish = catalog().dishes.get(past.dish_id)!, rest = catalog().restaurants.get(past.restaurant_id)!;
    return { kind: "memory", title: past.name, reason: `You ordered this ${past.count} ${past.count === 1 ? "time" : "times"}`, dish_id: dish.id, restaurant_id: rest.id, price: dish.price, eta_minutes: dish.prepMin + travelMinutes(user, rest), prompt: `Add ${dish.name} (${dish.id}) from ${rest.name} (${rest.id}) as my usual. Show me the cart preview and wait for my confirmation; do not place the order.` };
  });
  const weather = user.city ? await weatherFor(user.city) : null;
  const result = new Map<string, Suggestion>();
  const searches = SLOT_QUERIES[slot].map((query) => searchRestaurants(user, { query, limit: 20 }));
  const preferenceDishes = new Set(prefs.dishes.map((d) => d.dish_id));
  const preferenceRestaurants = new Set(prefs.restaurants.map((r) => r.id));
  type SearchResult = ReturnType<typeof searchRestaurants>;
  const candidates: { dish: SearchResult["restaurants"][number]["matching_dishes"][number]; rest: SearchResult["restaurants"][number] }[] = [];
  for (const search of searches) for (const rest of search.restaurants) {
    for (const dish of rest.matching_dishes) {
      if (!rest.is_open || dish.price > user.budget) continue;
      candidates.push({ dish, rest });
    }
  }
  candidates.sort((a, b) =>
    Number(preferenceDishes.has(b.dish.dish_id)) - Number(preferenceDishes.has(a.dish.dish_id)) ||
    Number(preferenceRestaurants.has(b.rest.restaurant_id)) - Number(preferenceRestaurants.has(a.rest.restaurant_id)) ||
    b.dish.rating - a.dish.rating || a.dish.eta_minutes - b.dish.eta_minutes);
  let timeCandidates = candidates;
  if (weather === "rain" || weather === "cold") {
    const hot = candidates.filter(({ dish }) => /soup|biryani|curry|hot|rasam/i.test(`${dish.name} ${dish.category}`));
    if (hot.length) timeCandidates = hot.concat(candidates.filter((c) => !hot.includes(c)));
  } else if (weather === "hot") {
    const cool = candidates.filter(({ dish }) => /dessert|ice cream|kulfi|lassi|juice|cold/i.test(`${dish.name} ${dish.category}`));
    if (cool.length) timeCandidates = cool.concat(candidates.filter((c) => !cool.includes(c)));
  }
  for (const { dish, rest } of timeCandidates) {
    if (memory.some((card) => card.dish_id === dish.dish_id) || result.has(dish.dish_id)) continue;
    const title = dish.name;
    const weatherText = weather ? ` · ${weather === "rain" ? "Rainy" : weather === "cold" ? "Cool" : "Warm"} weather pick` : "";
    result.set(dish.dish_id, {
      kind: "time", title, reason: `${slot[0].toUpperCase()}${slot.slice(1)} time${user.city ? ` in ${user.city}` : ""}${weatherText}`,
      dish_id: dish.dish_id, restaurant_id: rest.restaurant_id, price: dish.price, eta_minutes: dish.eta_minutes,
      prompt: `I'm hungry, surprise me with ${dish.name} (${dish.dish_id}) from ${rest.name} (${rest.restaurant_id}) for ${slot}. Add it and show me the cart preview; do not place the order.`,
    });
    if (result.size >= 3 - memory.length) break;
  }
  return { slot, suggestions: [...memory, ...result.values()].slice(0, 3) };
}
