import { afterAll, beforeAll, expect, it } from "vitest";
import { boot, newUser } from "./helpers.js";
import { catalog } from "../src/domain/catalog.js";
import { dishSafety } from "../src/domain/guardrails.js";
import { getUser } from "../src/domain/search.js";
import { matchDishes, safeAlternatives } from "../src/domain/dishes.js";

let base: string, close: () => void;
beforeAll(async () => { ({ base, close } = await boot()); });
afterAll(() => close());

async function profile(diet = "nonveg", allergens: string[] = []) {
  const token = await newUser(base, { diet, allergens, budget: 100000 });
  const user = await (await fetch(`${base}/api/me`, { headers: { authorization: `Bearer ${token}` } })).json() as { id: string };
  return { token, user: getUser(user.id) };
}

it("matches fuzzy dish names, typos, Hinglish quantities, and filler words", async () => {
  const { user } = await profile();
  const paneer = matchDishes(user, "the paneer one").matches;
  expect(paneer.length).toBeGreaterThan(0);
  expect(paneer.some((dish) => /paneer/i.test(dish.name))).toBe(true);
  const butterChicken = matchDishes(user, "butter chikn").matches;
  expect(butterChicken.some((dish) => /butter chicken/i.test(dish.name))).toBe(true);
  const dosas = matchDishes(user, "2 dosas").matches;
  expect(dosas.some((dish) => /dosa/i.test(dish.name))).toBe(true);
});

it("REST dish matching honors profile safety and restaurant scope", async () => {
  const { token, user } = await profile("veg", ["peanut"]);
  const unsafe = [...catalog().dishes.values()].find((dish) => dish.allergens.includes("peanut"))!;
  const response = await fetch(`${base}/api/dishes/match?q=${encodeURIComponent(unsafe.name)}&restaurant_id=${unsafe.restaurantId}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const result = await response.json() as { matches: { dish_id: string }[] };
  expect(result.matches.some((dish) => dish.dish_id === unsafe.id)).toBe(false);
  expect(matchDishes(user, "paneer", unsafe.restaurantId).matches.every((dish) => dish.restaurant.restaurant_id === unsafe.restaurantId)).toBe(true);
});

it("alternatives stay in the same restaurant and never violate the current profile", async () => {
  const { user } = await profile("veg", ["peanut"]);
  const candidates = [...catalog().dishes.values()].filter((dish) =>
    dish.available && catalog().restaurants.get(dish.restaurantId)?.isOpen && dish.diet === "veg" && !dish.allergens.includes("peanut") &&
    [...catalog().byRestaurant.get(dish.restaurantId)!].some((other) => other.id !== dish.id && other.diet === dish.diet && Math.abs(other.price - dish.price) <= Math.max(100, dish.price * 0.65)));
  const original = candidates[0];
  const result = safeAlternatives(user, original.id);
  expect(result.alternatives.length).toBeGreaterThan(0);
  for (const alternative of result.alternatives) {
    expect(alternative.restaurant.restaurant_id).toBe(original.restaurantId);
    expect(dishSafety(catalog().dishes.get(alternative.dish_id)!, user).ok).toBe(true);
  }
});
