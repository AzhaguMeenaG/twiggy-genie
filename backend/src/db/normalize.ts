// Tolerant normalizer: maps whatever field names the Twiggy dataset uses onto our schema.
export type NRestaurant = { id: string; name: string; cuisines: string[]; city: string; area: string; lat: number | null; lng: number | null; rating: number; isOpen: boolean; description: string };
export type NDish = { id: string; restaurantId: string; name: string; description: string; price: number; diet: "veg" | "egg" | "nonveg"; jain: boolean; spice: number; allergens: string[]; prepMin: number; rating: number; available: boolean; category: string };

const pick = (o: any, keys: string[]) => { for (const k of keys) if (o?.[k] !== undefined && o[k] !== null && o[k] !== "") return o[k]; return undefined; };
const toList = (v: any): string[] =>
  (Array.isArray(v) ? v.map(String) : typeof v === "string" ? v.split(/[,|;]/) : []).map((s) => s.trim().toLowerCase().replace(/[_-]+/g, " ")).filter((s) => s && !/^(none|nil|na|n\/a|-)$/i.test(s));
const toBool = (v: any, def: boolean) => typeof v === "boolean" ? v : typeof v === "number" ? v !== 0 : typeof v === "string" ? /^(true|yes|y|1|open|available)$/i.test(v.trim()) : def;
const toNum = (v: any, def: number) => { const n = typeof v === "string" ? parseFloat(v.replace(/[^\d.\-]/g, "")) : Number(v); return Number.isFinite(n) ? n : def; };

export function parseDiet(v: any): "veg" | "egg" | "nonveg" | undefined {
  if (typeof v === "boolean") return v ? "veg" : "nonveg";
  if (typeof v !== "string") return undefined;
  const s = v.toLowerCase().replace(/[\s_-]/g, "");
  if (/^(nonveg|nonvegetarian|meat|nv)/.test(s)) return "nonveg";
  if (/^(egg|eggetarian|containsegg)/.test(s)) return "egg";
  if (/^(veg|vegetarian|v|pureveg)/.test(s)) return "veg";
  return undefined;
}
const SPICE_WORDS: Record<string, number> = { none: 0, "not spicy": 0, mild: 1, low: 1, medium: 2, moderate: 2, spicy: 3, hot: 3, high: 3, "very spicy": 4, "extra hot": 4, "extra spicy": 4, fiery: 4 };
export function parseSpice(v: any): number {
  if (typeof v === "number") return Math.max(0, Math.min(5, Math.round(v)));
  if (typeof v === "string") { const t = v.trim().toLowerCase(); if (t in SPICE_WORDS) return SPICE_WORDS[t]; const n = parseFloat(t); if (Number.isFinite(n)) return Math.max(0, Math.min(5, Math.round(n))); }
  return 0;
}

export function unwrap(raw: any, key: string): any[] {
  if (Array.isArray(raw)) return raw;
  if (raw && Array.isArray(raw[key])) return raw[key];
  if (raw && typeof raw === "object") { const arr = Object.values(raw).find(Array.isArray); if (arr) return arr as any[]; }
  return [];
}

export function normalizeRestaurant(r: any, i: number): NRestaurant {
  const loc = r.location ?? r.coordinates ?? {};
  const lat = pick(r, ["lat", "latitude"]) ?? pick(loc, ["lat", "latitude"]) ?? (Array.isArray(loc) ? loc[0] : undefined);
  const lng = pick(r, ["lng", "lon", "long", "longitude"]) ?? pick(loc, ["lng", "lon", "long", "longitude"]) ?? (Array.isArray(loc) ? loc[1] : undefined);
  const status = pick(r, ["status"]);
  const open = pick(r, ["is_open", "isOpen", "open", "currently_open", "open_now"]);
  return {
    id: String(pick(r, ["id", "restaurant_id", "_id"]) ?? `R${i + 1}`),
    name: String(pick(r, ["name", "restaurant_name", "title"]) ?? `Restaurant ${i + 1}`),
    cuisines: toList(pick(r, ["cuisines", "cuisine", "cuisine_type", "cuisine_types"])),
    city: String(pick(r, ["city"]) ?? (typeof loc === "object" ? pick(loc, ["city"]) : "") ?? ""),
    area: String(pick(r, ["area", "locality", "neighbourhood", "neighborhood"]) ?? (typeof loc === "object" ? pick(loc, ["area", "locality"]) : "") ?? ""),
    lat: lat !== undefined ? toNum(lat, NaN) : null, lng: lng !== undefined ? toNum(lng, NaN) : null,
    rating: toNum(pick(r, ["rating", "avg_rating", "stars"]), 4),
    isOpen: open !== undefined ? toBool(open, true) : status !== undefined ? /open/i.test(String(status)) && !/closed/i.test(String(status)) : true,
    description: String(pick(r, ["description", "about", "desc", "bio", "tagline"]) ?? ""),
  };
}

export function normalizeDish(d: any, i: number, restaurantId?: string): NDish {
  const name = String(pick(d, ["name", "dish_name", "title", "item_name"]) ?? `Dish ${i + 1}`);
  const allergens = toList(pick(d, ["allergens", "allergen", "contains_allergens"]));
  let diet = parseDiet(pick(d, ["veg_type", "diet", "diet_type", "food_type", "veg_nonveg", "veg_or_nonveg", "type"]))
    ?? parseDiet(pick(d, ["is_veg", "veg", "vegetarian", "isVeg"])) ?? "veg";
  const eggFlag = pick(d, ["contains_egg", "has_egg", "egg"]);
  if (diet === "veg" && (toBool(eggFlag, false) || allergens.some((a) => /^eggs?$/i.test(a)))) diet = "egg";
  const jainRaw = pick(d, ["jain_friendly", "jain", "is_jain", "isJain", "jainFriendly"]);
  return {
    id: String(pick(d, ["id", "dish_id", "item_id", "_id"]) ?? `D${i + 1}`),
    restaurantId: String(restaurantId ?? pick(d, ["restaurant_id", "restaurantId", "rid", "restaurant"])),
    name, description: String(pick(d, ["description", "desc", "about"]) ?? ""),
    price: toNum(pick(d, ["price", "price_inr", "cost", "mrp"]), 0),
    diet, jain: diet === "veg" && toBool(jainRaw, false),
    spice: parseSpice(pick(d, ["spice_level", "spice", "spiciness", "spice_rating"])),
    allergens, prepMin: Math.max(1, Math.round(toNum(pick(d, ["prep_time_min", "prep_time", "prep_minutes", "preparation_time", "prep_time_minutes"]), 15))),
    rating: toNum(pick(d, ["rating", "avg_rating", "stars"]), 4),
    available: toBool(pick(d, ["available", "is_available", "in_stock", "inStock"]), true),
    category: String(pick(d, ["category", "course", "section"]) ?? ""),
  };
}
