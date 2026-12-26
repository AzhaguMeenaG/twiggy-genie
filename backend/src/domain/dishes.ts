import { catalog } from "./catalog.js";
import { dishSafety } from "./guardrails.js";
import { getUser, publicDish, publicRestaurant, type UserCtx } from "./search.js";
import { DomainError } from "./errors.js";

const IGNORED = new Set(["a", "an", "and", "do", "ek", "for", "me", "one", "the", "two", "this", "that", "to", "want"]);
const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const tokens = (value: string) => normalize(value).split(/\s+/).filter((token) => token && !IGNORED.has(token) && !/^\d+$/.test(token));

export function editDistance(left: string, right: string): number {
  const a = normalize(left), b = normalize(right);
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length];
}

function tokenMatches(query: string, candidate: string) {
  if (query === candidate || query.replace(/s$/, "") === candidate.replace(/s$/, "")) return true;
  return Math.min(query.length, candidate.length) >= 4 && editDistance(query, candidate) <= 2;
}

export function matchDishes(user: UserCtx, query: string, restaurantId?: string) {
  const wanted = tokens(query);
  if (!wanted.length) throw new DomainError("INVALID_INPUT", "Enter a dish name to search.");
  const cat = catalog();
  if (restaurantId && !cat.restaurants.has(restaurantId)) throw new DomainError("RESTAURANT_NOT_FOUND", `No restaurant with id ${restaurantId}.`);
  const results: { score: number; dish: (typeof cat.dishes extends Map<string, infer D> ? D : never); restaurant: NonNullable<ReturnType<typeof cat.restaurants.get>> }[] = [];
  for (const dish of cat.dishes.values()) {
    const restaurant = cat.restaurants.get(dish.restaurantId);
    if (!restaurant || restaurantId && restaurant.id !== restaurantId || !restaurant.isOpen || !dish.available || dish.price > user.budget || !dishSafety(dish, user).ok) continue;
    const candidate = tokens(`${dish.name} ${dish.category}`);
    const matches = wanted.filter((token) => candidate.some((word) => tokenMatches(token, word)));
    if (!matches.length || matches.length / wanted.length < 0.5) continue;
    results.push({ score: matches.length / wanted.length, dish, restaurant });
  }
  results.sort((a, b) => b.score - a.score || b.dish.rating - a.dish.rating || a.dish.price - b.dish.price);
  return {
    query,
    matches: results.slice(0, 10).map(({ score, dish, restaurant }) => ({
      ...publicDish(dish, restaurant, user),
      restaurant: publicRestaurant(restaurant, user),
      match_score: Math.round(score * 100) / 100,
    })),
  };
}

export function safeAlternatives(user: UserCtx, dishId: string, spice?: "less" | "more") {
  const cat = catalog(), original = cat.dishes.get(dishId);
  if (!original) throw new DomainError("DISH_NOT_FOUND", `No dish with id ${dishId}.`);
  const restaurant = cat.restaurants.get(original.restaurantId);
  if (!restaurant || !restaurant.isOpen) return { dish_id: dishId, alternatives: [] };
  const maxPriceDelta = Math.max(100, original.price * 0.65);
  const alternatives = (cat.byRestaurant.get(restaurant.id) ?? []).filter((dish) =>
    dish.id !== original.id && dish.available && dish.diet === original.diet &&
    Math.abs(dish.price - original.price) <= maxPriceDelta && dishSafety(dish, user).ok &&
    (spice !== "less" || dish.spice < original.spice) &&
    (spice !== "more" || dish.spice > original.spice))
    .sort((a, b) => Math.abs(a.price - original.price) - Math.abs(b.price - original.price) || b.rating - a.rating)
    .slice(0, 5)
    .map((dish) => ({ ...publicDish(dish, restaurant, user), restaurant: publicRestaurant(restaurant, user) }));
  return { dish_id: original.id, alternatives };
}

export function alternativesForUser(userId: string, dishId: string, spice?: "less" | "more") {
  return safeAlternatives(getUser(userId), dishId, spice);
}
