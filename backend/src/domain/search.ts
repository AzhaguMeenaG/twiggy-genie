import { catalog, normCity, travelMinutes, type Dish, type Restaurant } from "./catalog.js";
import { dishSafety, sanitizeUntrusted, type Profile } from "./guardrails.js";
import { DomainError } from "./errors.js";
import { get } from "../db/client.js";

export type UserCtx = Profile & { id: string; city: string | null; lat: number | null; lng: number | null; budget: number; address?: string | null; name?: string | null };
export function getUser(id: string): UserCtx {
  const u = get("SELECT * FROM users WHERE id=?", id);
  if (!u) throw new DomainError("UNAUTHENTICATED", "Unknown user");
  return { id: u.id, name: u.name, address: u.address, city: u.city, lat: u.lat, lng: u.lng, diet: u.diet, allergens: JSON.parse(u.allergens), budget: u.budget };
}

export function publicDish(d: Dish, r: Restaurant, user: UserCtx) {
  const name = sanitizeUntrusted(d.name), desc = sanitizeUntrusted(d.description);
  return {
    dish_id: d.id, name: name.flagged ? "[name removed: suspicious text]" : name.text, description: desc.text, price: d.price,
    diet: d.diet, jain_friendly: d.jain, spice_level: d.spice, allergens: d.allergens, prep_time_min: d.prepMin,
    eta_minutes: d.prepMin + travelMinutes(user, r), rating: d.rating, category: d.category,
  };
}
export function publicRestaurant(r: Restaurant, user: UserCtx) {
  const desc = sanitizeUntrusted(r.description);
  const name = sanitizeUntrusted(r.name);
  return { restaurant_id: r.id, name: name.flagged ? "Restaurant" : name.text, cuisines: r.cuisines, city: r.city, area: r.area, rating: r.rating, is_open: r.isOpen, travel_minutes: travelMinutes(user, r), description: desc.text };
}

export type SearchFilters = { query?: string; cuisine?: string; veg_only?: boolean; max_price?: number; min_rating?: number; max_eta_min?: number; min_spice?: number; max_spice?: number; open_only?: boolean; city?: string; limit?: number };
const STOP = new Set(["a", "an", "the", "some", "any", "me", "for", "and", "with", "in", "of", "to", "food", "dish", "something", "order", "want", "i"]);

export function searchRestaurants(user: UserCtx, f: SearchFilters) {
  const cat = catalog();
  const cityWanted = normCity(f.city ?? user.city);
  const maxDishPrice = f.max_price ?? user.budget;
  let pool = [...cat.restaurants.values()];
  let cityNote: string | undefined;
  if (cityWanted) {
    const inCity = pool.filter((r) => normCity(r.city) === cityWanted);
    if (inCity.length) pool = inCity; else cityNote = `No restaurants found for city "${f.city ?? user.city}"; searched all cities.`;
  }
  const openOnly = f.open_only ?? true;
  const tokens = (f.query ?? "").toLowerCase().split(/[^a-z0-9']+/).filter((t) => t && !STOP.has(t));
  const cuisine = f.cuisine?.toLowerCase();
  type Cand = { r: Restaurant; dish: Dish; tier: 1 | 2 };
  const cands: Cand[] = [];
  let hidden = 0;
  for (const r of pool) {
    if (openOnly && !r.isOpen) continue;
    if (f.min_rating != null && r.rating < f.min_rating) continue;
    if (cuisine && !r.cuisines.some((c) => c.toLowerCase().includes(cuisine))) continue;
    const travel = travelMinutes(user, r);
    for (const d of cat.byRestaurant.get(r.id) ?? []) {
      if (!d.available) continue;
      if (f.veg_only && d.diet !== "veg") continue;
      if (d.price > maxDishPrice) continue;
      if (f.min_spice != null && d.spice < f.min_spice) continue;
      if (f.max_spice != null && d.spice > f.max_spice) continue;
      if (f.max_eta_min != null && d.prepMin + travel > f.max_eta_min) continue;
      let tier: 1 | 2 = 1;
      if (tokens.length) {
        // tier 1: every word is in the dish name / category / cuisine. tier 2: words may also come from the restaurant name.
        const exact = `${d.name} ${d.category} ${r.cuisines.join(" ")}`.toLowerCase();
        const loose = `${exact} ${r.name}`.toLowerCase();
        const has = (hay: string, t: string) => hay.includes(t.replace(/(es|s)$/, ""));
        if (tokens.every((t) => has(exact, t))) tier = 1; else if (tokens.every((t) => has(loose, t))) tier = 2; else continue;
      }
      if (!dishSafety(d, user).ok) { hidden++; continue; }   // GUARDRAIL: profile-unsafe dishes never leave the server
      cands.push({ r, dish: d, tier });
    }
  }
  const useTier = cands.some((c) => c.tier === 1) ? 1 : 2; // exact dish matches win; related matches only as a fallback
  if (useTier === 2 && cands.length) cityNote = [cityNote, "No exact dish match for the query; these are related items (matched via restaurant name). Tell the user they are not exact matches."].filter(Boolean).join(" ");
  const grouped = new Map<string, { r: Restaurant; dishes: Dish[] }>();
  for (const c of cands.filter((c) => c.tier === useTier)) (grouped.get(c.r.id) ?? grouped.set(c.r.id, { r: c.r, dishes: [] }).get(c.r.id)!).dishes.push(c.dish);
  const out = [...grouped.values()].map((g) => ({ r: g.r, dishes: g.dishes.sort((a, b) => b.rating - a.rating) }));
  out.sort((a, b) => b.r.rating - a.r.rating || a.dishes[0].prepMin - b.dishes[0].prepMin);
  const limit = Math.min(Math.max(f.limit ?? 8, 1), 50);
  return {
    count: out.length, hidden_by_profile: hidden, ...(cityNote ? { note: cityNote } : {}),
    profile_applied: { diet: user.diet, allergens: user.allergens },
    restaurants: out.slice(0, limit).map(({ r, dishes }) => ({ ...publicRestaurant(r, user), matching_dishes: dishes.slice(0, 5).map((d) => publicDish(d, r, user)), matching_dish_count: dishes.length })),
  };
}

export function getMenu(user: UserCtx, restaurantId: string, f: { veg_only?: boolean; max_price?: number; max_spice?: number; min_spice?: number } = {}) {
  const r = catalog().restaurants.get(String(restaurantId));
  if (!r) throw new DomainError("RESTAURANT_NOT_FOUND", `No restaurant with id ${restaurantId}`);
  let hidden = 0;
  const maxDishPrice = f.max_price ?? user.budget;
  const items = (catalog().byRestaurant.get(r.id) ?? []).filter((d) => {
    if (f.veg_only && d.diet !== "veg") return false;
    if (d.price > maxDishPrice) return false;
    if (f.min_spice != null && d.spice < f.min_spice) return false;
    if (f.max_spice != null && d.spice > f.max_spice) return false;
    if (!dishSafety(d, user).ok) { hidden++; return false; }
    return true;
  }).map((d) => ({ ...publicDish(d, r, user), available: d.available }));
  return { restaurant: publicRestaurant(r, user), accepting_orders: r.isOpen, hidden_by_profile: hidden, notice: "Dishes unsafe for the user's diet/allergens are hidden by the server.", items };
}
