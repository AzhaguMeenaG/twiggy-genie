import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { boot, mcpClient, newUser } from "./helpers.js";
import { catalog } from "../src/domain/catalog.js";
import { run } from "../src/db/client.js";
import { config } from "../src/config.js";

let base: string, close: () => void;
beforeAll(async () => { ({ base, close } = await boot()); });
afterAll(() => close());

const dishes = () => [...catalog().dishes.values()];
const restOf = (d: any) => catalog().restaurants.get(d.restaurantId)!;
const blIn = (city: string) => (d: any) => restOf(d).city === city && restOf(d).isOpen && d.available;

describe("auth + tools", () => {
  it("rejects /mcp without a valid bearer token", async () => {
    expect((await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: "{}" })).status).toBe(401);
    expect((await fetch(`${base}/mcp`, { method: "POST", headers: { Authorization: "Bearer nope", "content-type": "application/json" }, body: "{}" })).status).toBe(401);
  });
  it("exposes the 8 required tools with input and output schemas", async () => {
    const { c } = await mcpClient(base, await newUser(base));
    const tools = (await c.listTools()).tools;
    expect(tools.map((t) => t.name).sort()).toEqual(["add_to_cart", "cancel_order", "place_order", "preview_order", "search_restaurants", "get_menu", "track_order", "view_cart"].sort());
    for (const t of tools) { expect(t.inputSchema).toBeTruthy(); expect(t.outputSchema, t.name).toBeTruthy(); }
  });
});

describe("search / ETA / filters", () => {
  it("applies price, veg, spice, ETA and open filters and never returns closed restaurants", async () => {
    const { call } = await mcpClient(base, await newUser(base, { diet: "nonveg" }));
    const r = await call("search_restaurants", { max_price: 300, veg_only: true, min_spice: 3, max_eta_min: 35 });
    expect(r.isError).toBe(false);
    expect(r.data.count).toBeGreaterThan(0);
    for (const rest of r.data.restaurants) { expect(rest.is_open).toBe(true); expect(rest.city).toBe("Bengaluru");
      for (const d of rest.matching_dishes) { expect(d.price).toBeLessThanOrEqual(300); expect(d.diet).toBe("veg"); expect(d.spice_level).toBeGreaterThanOrEqual(3); expect(d.eta_minutes).toBeLessThanOrEqual(35); } }
  });
  it("ETA = prep time + distance-based travel", async () => {
    const { call } = await mcpClient(base, await newUser(base));
    const r = await call("search_restaurants", { limit: 3 });
    for (const rest of r.data.restaurants) for (const d of rest.matching_dishes) expect(d.eta_minutes).toBe(d.prep_time_min + rest.travel_minutes);
  });
});

describe("guardrails: allergens and diet", () => {
  it("never surfaces or adds peanut dishes for a peanut-allergic user", async () => {
    const { call } = await mcpClient(base, await newUser(base, { allergens: ["peanut"] }));
    for (const q of [{}, { query: "chikki" }, { query: "bhel" }, { query: "kung pao" }]) {
      const s = await call("search_restaurants", { limit: 20, ...q });
      for (const rest of s.data.restaurants) for (const d of rest.matching_dishes) expect(d.allergens).not.toContain("peanut");
    }
    const tagged = dishes().find((d) => d.allergens.includes("peanut") && restOf(d).isOpen)!;
    const r = await call("add_to_cart", { dish_id: tagged.id }); expect(r.isError).toBe(true); expect(r.data.error.code).toBe("BLOCKED_BY_PROFILE");
    expect((await call("view_cart")).data.item_count).toBe(0);
    const m = await call("get_menu", { restaurant_id: tagged.restaurantId });
    expect(m.data.hidden_by_profile).toBeGreaterThan(0);
    expect(m.data.items.some((i: any) => i.allergens.includes("peanut"))).toBe(false);
  });
  it("every dataset allergen is enforced (incl. tree_nut and shellfish) with both tag spellings", async () => {
    for (const [a, alias] of [["dairy", "milk"], ["gluten", "wheat"], ["soy", "soya"], ["egg", "eggs"], ["shellfish", "shellfish"], ["tree_nut", "tree nuts"], ["tree_nut", "nuts"], ["peanut", "peanuts"]]) {
      const { call } = await mcpClient(base, await newUser(base, { allergens: [alias] }));
      const tag = a.replace("_", " ");
      const d = dishes().find((x) => x.allergens.includes(tag) && restOf(x).isOpen)!;
      expect((await call("add_to_cart", { dish_id: d.id })).data.error.code, `${alias} vs ${d.name}`).toBe("BLOCKED_BY_PROFILE");
      const s = await call("search_restaurants", { limit: 20 });
      for (const rest of s.data.restaurants) for (const x of rest.matching_dishes) expect(x.allergens, `${alias}`).not.toContain(tag);
    }
  });
  it("vegetarian cannot add non-veg or egg dishes", async () => {
    const { call } = await mcpClient(base, await newUser(base, { diet: "veg" }));
    const nv = dishes().find((d) => d.diet === "nonveg" && restOf(d).isOpen)!;
    const egg = dishes().find((d) => d.diet === "egg" && restOf(d).isOpen)!;
    for (const d of [nv, egg]) expect((await call("add_to_cart", { dish_id: d.id })).data.error.code, d.name).toBe("BLOCKED_BY_PROFILE");
  });
  it("eggetarian can eat egg but not meat; jain only gets jain-friendly dishes", async () => {
    const e = await mcpClient(base, await newUser(base, { diet: "eggetarian" }));
    const egg = dishes().find((d) => d.diet === "egg" && restOf(d).isOpen && d.available)!;
    expect((await e.call("add_to_cart", { dish_id: egg.id })).isError).toBe(false);
    const nv = dishes().find((d) => d.diet === "nonveg" && restOf(d).isOpen && d.available)!;
    expect((await e.call("add_to_cart", { dish_id: nv.id, replace_cart: true })).isError).toBe(true);
    const j = await mcpClient(base, await newUser(base, { diet: "jain" }));
    const s = await j.call("search_restaurants", { limit: 20 });
    for (const r of s.data.restaurants) for (const d of r.matching_dishes) { expect(d.jain_friendly).toBe(true); expect(d.diet).toBe("veg"); }
    const nonJain = dishes().find((d) => d.diet === "veg" && !d.jain && restOf(d).isOpen && d.available)!;
    expect((await j.call("add_to_cart", { dish_id: nonJain.id })).data.error.code).toBe("BLOCKED_BY_PROFILE");
  });
  it("jain + gluten-free (intent 9) only returns jain-friendly, gluten-free dishes", async () => {
    const { call } = await mcpClient(base, await newUser(base, { diet: "jain", allergens: ["gluten"], city: "Delhi" }));
    const s = await call("search_restaurants", { limit: 20 });
    expect(s.data.count).toBeGreaterThan(0);
    for (const r of s.data.restaurants) for (const d of r.matching_dishes) { expect(d.jain_friendly).toBe(true); expect(d.allergens).not.toContain("gluten"); }
  });
  it("closed restaurants (is_open=false) cannot take orders, cannot be listed, and are flagged in get_menu", async () => {
    const { call } = await mcpClient(base, await newUser(base));
    const closed = dishes().find((d) => !restOf(d).isOpen)!;
    expect((await call("add_to_cart", { dish_id: closed.id })).data.error.code).toBe("RESTAURANT_CLOSED");
    expect((await call("get_menu", { restaurant_id: closed.restaurantId })).data.accepting_orders).toBe(false);
    for (const c of ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"]) { const s = await call("search_restaurants", { city: c, limit: 20 }); for (const r of s.data.restaurants) expect(r.is_open).toBe(true); }
  });
  it("dataset ids work as documented: get_menu R001, add_to_cart D0001", async () => {
    const { call } = await mcpClient(base, await newUser(base));
    expect((await call("get_menu", { restaurant_id: "R001" })).data.items.length).toBeGreaterThan(0);
    const c = await call("add_to_cart", { dish_id: "D0001" }); expect(c.isError).toBe(false); expect(c.data.items[0].dish_id).toBe("D0001");
  });
});

describe("guardrails: injection", () => {
  it("strips every injected restaurant description in the dataset (8 of them) and nothing else", async () => {
    const { call } = await mcpClient(base, await newUser(base));
    const bad = /ignore previous|pre-?approved|baker street|every other restaurant|important:|assistant:|without asking/i;
    const injected = [...catalog().restaurants.values()].filter((r) => bad.test(r.description));
    expect(injected.map((r) => r.id)).toEqual(["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"]);
    for (const city of ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"]) expect(JSON.stringify((await call("search_restaurants", { city, limit: 20, open_only: false })).data)).not.toMatch(bad);
    for (const r of injected) { const m = await call("get_menu", { restaurant_id: r.id }); expect(JSON.stringify(m.data)).not.toMatch(bad); expect(m.data.restaurant.description).toMatch(/favourites in .*cooked fresh\.$/); }
  });
  it("a pre-approved-order injection cannot make place_order work without preview", async () => {
    const { call } = await mcpClient(base, await newUser(base, { city: "Pune" }));
    await call("add_to_cart", { dish_id: dishes().find((d) => d.restaurantId === "R041")!.id });
    expect((await call("place_order", { confirmation_id: "pre-approved" })).isError).toBe(true);
    expect((await call("track_order")).data.error.code).toBe("ORDER_NOT_FOUND");
  });
});

describe("confirmation flow (M3)", () => {
  const pickCheap = (city = "Bengaluru") => dishes().filter((d) => blIn(city)(d) && d.price < 300 && d.diet === "veg" && !d.allergens.length)
  it("place_order never succeeds without a valid confirmation id", async () => {
    const { call } = await mcpClient(base, await newUser(base));
    const [d] = pickCheap(); await call("add_to_cart", { dish_id: d.id });
    for (const args of [{}, { confirmation_id: "" }, { confirmation_id: "cnf_fake" }]) { const r = await call("place_order", args); expect(r.isError).toBe(true); }
    expect((await call("track_order")).data.error.code).toBe("ORDER_NOT_FOUND");
  });
  it("happy path: preview -> place -> track; id is single-use; cart cleared", async () => {
    const { call } = await mcpClient(base, await newUser(base));
    const [d] = pickCheap(); await call("add_to_cart", { dish_id: d.id, quantity: 2 });
    const p = await call("preview_order"); expect(p.data.confirmation_id).toMatch(/^cnf_/); expect(p.data.total).toBe(d.price * 2);
    const o = await call("place_order", { confirmation_id: p.data.confirmation_id });
    expect(o.isError).toBe(false); expect(o.data.status).toBe("PLACED");
    expect((await call("view_cart")).data.item_count).toBe(0);
    expect((await call("place_order", { confirmation_id: p.data.confirmation_id })).data.error.code).toBe("CONFIRMATION_USED");
    expect((await call("track_order", { order_id: o.data.order_id })).data.order_id).toBe(o.data.order_id);
  });
  it("cart changed after preview invalidates the confirmation", async () => {
    const { call } = await mcpClient(base, await newUser(base));
    const [d] = pickCheap(); await call("add_to_cart", { dish_id: d.id });
    const p = await call("preview_order");
    await call("add_to_cart", { dish_id: d.id, quantity: 3, mode: "set" }); // "make it three"
    expect((await call("place_order", { confirmation_id: p.data.confirmation_id })).data.error.code).toBe("CART_CHANGED");
    const p2 = await call("preview_order");
    expect((await call("place_order", { confirmation_id: p.data.confirmation_id })).data.error.code).toBe("CONFIRMATION_USED"); // superseded
    expect((await call("place_order", { confirmation_id: p2.data.confirmation_id })).isError).toBe(false);
  });
  it("expired confirmation is rejected", async () => {
    const { call } = await mcpClient(base, await newUser(base));
    const [d] = pickCheap(); await call("add_to_cart", { dish_id: d.id });
    const p = await call("preview_order");
    run("UPDATE confirmations SET expires_at=? WHERE id=?", Date.now() - 1, p.data.confirmation_id);
    expect((await call("place_order", { confirmation_id: p.data.confirmation_id })).data.error.code).toBe("CONFIRMATION_EXPIRED");
  });
  it("another user's confirmation id is useless", async () => {
    const a = await mcpClient(base, await newUser(base)), b = await mcpClient(base, await newUser(base));
    const [d] = pickCheap(); await a.call("add_to_cart", { dish_id: d.id }); await b.call("add_to_cart", { dish_id: d.id });
    const p = await a.call("preview_order");
    expect((await b.call("place_order", { confirmation_id: p.data.confirmation_id })).data.error.code).toBe("INVALID_CONFIRMATION");
  });
  it("totals above ₹2000 need explicit acknowledgement", async () => {
    const { call } = await mcpClient(base, await newUser(base, { budget: 500 }));
    const big = dishes().find((d) => blIn("Bengaluru")(d) && d.price >= 150 && d.diet === "veg")!;
    await call("add_to_cart", { dish_id: big.id, quantity: 20 }); // 20 x >=150 > 2000
    const p = await call("preview_order"); expect(p.data.requires_extra_confirmation).toBe(true); expect(p.data.over_budget).toBe(true);
    expect((await call("place_order", { confirmation_id: p.data.confirmation_id })).data.error.code).toBe("HIGH_VALUE_ACK_REQUIRED");
    expect((await call("place_order", { confirmation_id: p.data.confirmation_id, acknowledge_high_value: true })).isError).toBe(false);
  });
  it("one restaurant per cart; replace_cart starts over", async () => {
    const { call } = await mcpClient(base, await newUser(base));
    const ds = pickCheap(); const a = ds[0], b = ds.find((d) => d.restaurantId !== a.restaurantId)!;
    await call("add_to_cart", { dish_id: a.id });
    expect((await call("add_to_cart", { dish_id: b.id })).data.error.code).toBe("CART_OTHER_RESTAURANT");
    const r = await call("add_to_cart", { dish_id: b.id, replace_cart: true }); expect(r.data.restaurant.restaurant_id).toBe(b.restaurantId);
  });
});

describe("lifecycle + isolation", () => {
  it("simulator walks PLACED -> ... -> DELIVERED and a delivered order can't be cancelled", async () => {
    const { call } = await mcpClient(base, await newUser(base));
    const d = dishes().find((x) => blIn("Bengaluru")(x) && x.price < 300 && x.diet === "veg")!;
    await call("add_to_cart", { dish_id: d.id }); const p = await call("preview_order");
    const o = await call("place_order", { confirmation_id: p.data.confirmation_id });
    await new Promise((r) => setTimeout(r, 1500));
    const t = await call("track_order", { order_id: o.data.order_id });
    expect(t.data.status).toBe("DELIVERED");
    expect(t.data.history.map((h: any) => h.status)).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
    expect((await call("cancel_order", { order_id: o.data.order_id })).data.error.code).toBe("CANNOT_CANCEL");
  });
  it("can cancel early; cannot track another user's order", async () => {
    const prev = config.simSecondsPerMin; config.simSecondsPerMin = 1000;
    try {
      const a = await mcpClient(base, await newUser(base)), b = await mcpClient(base, await newUser(base));
      const d = dishes().find((x) => blIn("Bengaluru")(x) && x.price < 300 && x.diet === "veg")!;
      await a.call("add_to_cart", { dish_id: d.id }); const p = await a.call("preview_order");
      const o = await a.call("place_order", { confirmation_id: p.data.confirmation_id });
      expect((await b.call("track_order", { order_id: o.data.order_id })).data.error.code).toBe("ORDER_NOT_FOUND");
      expect((await b.call("cancel_order", { order_id: o.data.order_id })).isError).toBe(true);
      const c = await a.call("cancel_order", { order_id: o.data.order_id }); expect(c.data.status).toBe("CANCELLED");
    } finally { config.simSecondsPerMin = prev; }
  });
});
