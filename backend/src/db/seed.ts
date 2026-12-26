import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "../config.js";
import { db, get, run, tx } from "./client.js";
import { normalizeDish, normalizeRestaurant, unwrap, type NDish } from "./normalize.js";
import { resetCatalog } from "../domain/catalog.js";

export function seedFromFiles(dir = config.dataDir) {
  const rf = path.join(dir, "restaurants.json"), df = path.join(dir, "dishes.json");
  if (!fs.existsSync(rf)) throw new Error(`Missing ${rf}. Put the dataset's restaurants.json/dishes.json there, or run: npm run gen-data`);
  const rawR = unwrap(JSON.parse(fs.readFileSync(rf, "utf8")), "restaurants");
  const rests = rawR.map(normalizeRestaurant);
  let dishes: NDish[] = [];
  if (fs.existsSync(df)) {
    dishes = unwrap(JSON.parse(fs.readFileSync(df, "utf8")), "dishes").map((d, i) => normalizeDish(d, i));
  }
  // menus nested inside restaurant objects
  rawR.forEach((r, i) => {
    const nested = r.menu ?? r.dishes ?? r.items;
    if (Array.isArray(nested)) nested.forEach((d: any, j: number) => dishes.push(normalizeDish(d, dishes.length + j, rests[i].id)));
  });
  const ids = new Set(rests.map((r) => r.id));
  const orphan = dishes.filter((d) => !ids.has(d.restaurantId));
  dishes = dishes.filter((d) => ids.has(d.restaurantId));
  tx(() => {
    run("DELETE FROM dishes"); run("DELETE FROM restaurants");
    for (const r of rests) run("INSERT INTO restaurants VALUES (?,?,?,?,?,?,?,?,?,?)", r.id, r.name, JSON.stringify(r.cuisines), r.city, r.area, r.lat, r.lng, r.rating, r.isOpen ? 1 : 0, r.description);
    for (const d of dishes) run("INSERT OR REPLACE INTO dishes VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", d.id, d.restaurantId, d.name, d.description, d.price, d.diet, d.jain ? 1 : 0, d.spice, JSON.stringify(d.allergens), d.prepMin, d.rating, d.available ? 1 : 0, d.category);
  });
  resetCatalog();
  return { restaurants: rests.length, dishes: dishes.length, orphanDishes: orphan.length };
}
export function seedIfEmpty() {
  if ((get<{ n: number }>("SELECT COUNT(*) n FROM restaurants")?.n ?? 0) > 0) return null;
  return seedFromFiles();
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const r = seedFromFiles();
  console.log(r);
  const cities = db.prepare("SELECT city, COUNT(*) n FROM restaurants GROUP BY city").all();
  console.log("restaurants per city:", cities);
  console.log("diet split:", db.prepare("SELECT diet, COUNT(*) n FROM dishes GROUP BY diet").all());
  console.log("sample dish:", db.prepare("SELECT * FROM dishes LIMIT 1").get());
}
