import { all } from "../db/client.js";

export type Dish = { id: string; restaurantId: string; name: string; description: string; price: number; diet: "veg" | "egg" | "nonveg"; jain: boolean; spice: number; allergens: string[]; prepMin: number; rating: number; available: boolean; category: string };
export type Restaurant = { id: string; name: string; cuisines: string[]; city: string; area: string; lat: number | null; lng: number | null; rating: number; isOpen: boolean; description: string };
type Cat = { restaurants: Map<string, Restaurant>; dishes: Map<string, Dish>; byRestaurant: Map<string, Dish[]> };
let cache: Cat | null = null;
export const resetCatalog = () => { cache = null; };

export function catalog(): Cat {
  if (cache) return cache;
  const restaurants = new Map<string, Restaurant>(), dishes = new Map<string, Dish>(), byRestaurant = new Map<string, Dish[]>();
  for (const r of all("SELECT * FROM restaurants")) restaurants.set(r.id, { id: r.id, name: r.name, cuisines: JSON.parse(r.cuisines), city: r.city ?? "", area: r.area ?? "", lat: r.lat, lng: r.lng, rating: r.rating, isOpen: !!r.is_open, description: r.description ?? "" });
  for (const d of all("SELECT * FROM dishes")) {
    const dish: Dish = { id: d.id, restaurantId: d.restaurant_id, name: d.name, description: d.description ?? "", price: d.price, diet: d.diet, jain: !!d.jain, spice: d.spice, allergens: JSON.parse(d.allergens), prepMin: d.prep_min, rating: d.rating, available: !!d.available, category: d.category ?? "" };
    dishes.set(dish.id, dish);
    (byRestaurant.get(dish.restaurantId) ?? byRestaurant.set(dish.restaurantId, []).get(dish.restaurantId)!).push(dish);
  }
  return (cache = { restaurants, dishes, byRestaurant });
}

// ---- geography / ETA ----
const CITY_ALIAS: Record<string, string> = { bangalore: "bengaluru", bombay: "mumbai", "new delhi": "delhi", madras: "chennai", poona: "pune" };
export const normCity = (c?: string | null) => { const s = (c ?? "").trim().toLowerCase(); return CITY_ALIAS[s] ?? s; };

export function haversineKm(a: [number, number], b: [number, number]) {
  const R = 6371, rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b[0] - a[0]), dLng = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export function cityCentroid(city: string): [number, number] | null {
  const rs = [...catalog().restaurants.values()].filter((r) => normCity(r.city) === normCity(city) && r.lat != null && r.lng != null && !Number.isNaN(r.lat));
  if (!rs.length) return null;
  return [rs.reduce((s, r) => s + r.lat!, 0) / rs.length, rs.reduce((s, r) => s + r.lng!, 0) / rs.length];
}
export type Loc = { lat?: number | null; lng?: number | null; city?: string | null };
export function userPoint(u: Loc): [number, number] | null {
  if (u.lat != null && u.lng != null) return [u.lat, u.lng];
  return u.city ? cityCentroid(u.city) : null;
}
/** Distance-based travel time: 5 min handover + 3 min per km. Unknown geography falls back to 3 km. */
export function travelMinutes(u: Loc, r: Restaurant): number {
  const p = userPoint(u);
  const km = p && r.lat != null && r.lng != null && !Number.isNaN(r.lat) ? haversineKm(p, [r.lat, r.lng]) : 3;
  return Math.ceil(5 + 3 * km);
}
