import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { boot, newUser } from "./helpers.js";
import { run } from "../src/db/client.js";
import { catalog } from "../src/domain/catalog.js";
import { dishSafety } from "../src/domain/guardrails.js";
import { getUser } from "../src/domain/search.js";
import { pastOrdersNote, pastPreferences, mealSlot, suggestionsFor, clearWeatherCache } from "../src/agent/memory.js";

let base: string, close: () => void;
beforeAll(async () => { ({ base, close } = await boot()); });
afterAll(() => close());

async function userId(token: string) {
  return (await (await fetch(`${base}/api/me`, { headers: { authorization: `Bearer ${token}` } })).json() as { id: string }).id;
}
function insertOrder(userId: string, id: string, dishId: string, at: number, status = "DELIVERED") {
  const dish = catalog().dishes.get(dishId)!;
  run("INSERT INTO orders(id,user_id,restaurant_id,items,total,status,created_at,prep_min,travel_min,history) VALUES (?,?,?,?,?,?,?,?,?,?)",
    id, userId, dish.restaurantId, JSON.stringify([{ dish_id: dishId, name: dish.name, quantity: 1, unit_price: dish.price }]), dish.price,
    status, at, dish.prepMin, 10, JSON.stringify([{ status, at }]));
}

describe("recommendations and memory", () => {
  it("computes counts, recency, spice, typical order time and safe average spend", async () => {
    const token = await newUser(base, { city: "Bengaluru" }), id = await userId(token), now = Date.now();
    insertOrder(id, `mem_${id}_old`, "D0001", now - 10 * 86400000);
    insertOrder(id, `mem_${id}_new`, "D0001", now - 3600000);
    insertOrder(id, `mem_${id}_cancelled`, "D0001", now, "CANCELLED");
    const prefs = pastPreferences(id);
    expect(prefs.dishes[0]).toMatchObject({ dish_id: "D0001", count: 2 });
    expect(prefs.dishes[0].recent).toBeGreaterThan(1.5);
    expect(prefs.typicalSpice).toBe(4);
    expect(prefs.typicalHour).not.toBeNull();
    expect(prefs.averageSpend).toBe(343);
    expect(pastOrdersNote(id)).toMatch(/Mysore Masala Dosa x2/);
  });

  it("does not suggest previously ordered dishes after a profile change makes them unsafe", async () => {
    const unsafe = [...catalog().dishes.values()].find((d) => d.allergens.includes("peanut") && d.available && catalog().restaurants.get(d.restaurantId)?.isOpen)!;
    const token = await newUser(base, { city: catalog().restaurants.get(unsafe.restaurantId)!.city }), id = await userId(token);
    insertOrder(id, `unsafe_${id}`, unsafe.id, Date.now() - 1000);
    await fetch(`${base}/api/me`, { method: "PUT", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ allergens: ["peanut"] }) });
    clearWeatherCache();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    const response = await suggestionsFor(id);
    expect(response.suggestions.filter((s) => s.kind === "memory").map((s) => s.dish_id)).not.toContain(unsafe.id);
    vi.unstubAllGlobals();
  });

  it("keeps users' memory isolated and gives new users time cards only", async () => {
    const a = await newUser(base), b = await newUser(base), idA = await userId(a);
    insertOrder(idA, `private_${idA}`, "D0001", Date.now());
    const idB = await userId(b);
    expect(pastOrdersNote(idB)).toBe("");
    clearWeatherCache();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    const suggestions = await suggestionsFor(idB, new Date("2026-12-23T07:00:00+05:30"));
    expect(suggestions.suggestions.length).toBeGreaterThan(0);
    expect(suggestions.suggestions.every((s) => s.kind === "time")).toBe(true);
    vi.unstubAllGlobals();
  });

  it("serves deterministic, currently profile-safe cards from GET /api/suggestions", async () => {
    const token = await newUser(base, { city: "Chennai", diet: "jain", allergens: ["peanut"] });
    const id = await userId(token), nativeFetch = globalThis.fetch;
    vi.stubGlobal("fetch", ((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).startsWith("https://api.open-meteo.com/")) {
        return Promise.resolve(new Response(JSON.stringify({ current: { temperature_2m: 24, precipitation: 0, rain: 0, weather_code: 0 } }), { status: 200 }));
      }
      return nativeFetch(input, init);
    }) satisfies typeof fetch);
    const response = await nativeFetch(`${base}/api/suggestions?now=${encodeURIComponent("2026-12-23T00:30:00Z")}`, { headers: { authorization: `Bearer ${token}` } });
    const payload = await response.json() as { slot: string; suggestions: { dish_id: string; restaurant_id: string }[] };
    expect(payload.slot).toBe("breakfast");
    expect(payload.suggestions.length).toBeLessThanOrEqual(3);
    for (const card of payload.suggestions) {
      const dish = catalog().dishes.get(card.dish_id)!;
      expect(dishSafety(dish, getUser(id)).ok).toBe(true);
      expect(catalog().restaurants.get(card.restaurant_id)?.isOpen).toBe(true);
    }
    vi.unstubAllGlobals();
  });
});

describe("meal slots and weather", () => {
  it("handles every India meal-slot boundary", () => {
    expect(mealSlot(new Date("2026-12-23T00:29:00Z"))).toBe("late night");
    expect(mealSlot(new Date("2026-12-23T00:30:00Z"))).toBe("breakfast");
    expect(mealSlot(new Date("2026-12-23T05:30:00Z"))).toBe("lunch");
    expect(mealSlot(new Date("2026-12-23T10:30:00Z"))).toBe("snacks");
    expect(mealSlot(new Date("2026-12-23T13:30:00Z"))).toBe("dinner");
    expect(mealSlot(new Date("2026-12-23T17:30:00Z"))).toBe("late night");
  });

  it("uses a mocked weather observation only to adjust suggestion wording", async () => {
    clearWeatherCache();
    const token = await newUser(base, { city: "Bengaluru" }), id = await userId(token);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ current: { temperature_2m: 22, precipitation: 1, rain: 1, weather_code: 61 } }), { status: 200 })));
    const result = await suggestionsFor(id, new Date("2026-12-23T07:00:00+05:30"));
    expect(result.suggestions.length).toBeGreaterThan(0);
    expect(result.suggestions.filter((s) => s.kind === "time").every((s) => /Rainy weather pick/.test(s.reason))).toBe(true);
    vi.unstubAllGlobals();
  });

  it("falls back to time-slot suggestions when weather fails", async () => {
    clearWeatherCache();
    const token = await newUser(base, { city: "Chennai" }), id = await userId(token);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("weather unavailable"); }));
    const result = await suggestionsFor(id, new Date("2026-12-23T07:00:00+05:30"));
    expect(result.slot).toBe("breakfast");
    expect(result.suggestions.every((s) => !/weather pick/.test(s.reason))).toBe(true);
    vi.unstubAllGlobals();
  });
});
