import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { boot, newUser } from "./helpers.js";
import { setLLMForTests } from "../src/agent/chat.routes.js";
import { pastOrdersNote } from "../src/agent/memory.js";
import { isAffirmative } from "../src/agent/prompt.js";
import type { LLM, Msg } from "../src/agent/llm.js";
import { orderEvents } from "../src/domain/orders.js";

let base: string, close: () => void;
beforeAll(async () => { ({ base, close } = await boot()); });
afterAll(() => close());

const tc = (name: string, args: object) => ({ id: "c_" + Math.random().toString(36).slice(2), type: "function" as const, function: { name, arguments: JSON.stringify(args) } });
const confId = (ms: Msg[]) => [...ms].reverse().map((m) => /cnf_[0-9a-f]+/.exec(m.content ?? "")?.[0]).find(Boolean)!;
// A deliberately over-eager "model": it tries to place the order in the same turn as the preview.
const eager: LLM = { name: "scripted", async complete(ms, _t, onText) {
  const lastUser = [...ms].map((m, i) => [m, i] as const).filter(([m]) => m.role === "user").pop()!;
  const toolsSince = ms.slice(lastUser[1] + 1).filter((m) => m.role === "tool").length;
  const u = { input: 10, output: 5 }; const say = (t: string) => { onText(t); return { text: t, toolCalls: [], usage: u }; };
  if (/order D0001/.test(lastUser[0].content!)) {
    if (toolsSince === 0) return { text: "", toolCalls: [tc("add_to_cart", { dish_id: "D0001", quantity: 1 }), tc("preview_order", {})], usage: u };
    if (toolsSince === 2) return { text: "", toolCalls: [tc("place_order", { confirmation_id: confId(ms) })], usage: u }; // premature!
    return say("Here is your preview. Shall I place it?");
  }
  if (toolsSince === 0) return { text: "", toolCalls: [tc("place_order", { confirmation_id: confId(ms) })], usage: u };
  return say("Placed!");
} };

async function chat(token: string, message: string, conversation_id?: string) {
  const r = await fetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ message, conversation_id }) });
  const text = await r.text();
  return text.split("\n\n").filter((l) => l.startsWith("data:")).map((l) => JSON.parse(l.slice(5)));
}

describe("Genie agent", () => {
  it("streams a tool trace, and cannot place an order in the same turn as the preview", async () => {
    setLLMForTests(eager);
    const token = await newUser(base, { city: "Bengaluru" });
    const ev1 = await chat(token, "order D0001"); const id = ev1[0].id;
    const names = ev1.filter((e) => e.type === "tool_call").map((e) => e.name);
    expect(names).toEqual(["add_to_cart", "preview_order", "place_order"]);
    const blocked = ev1.find((e) => e.type === "tool_result" && e.name === "place_order");
    expect(blocked.ok).toBe(false); expect(blocked.result.error.code).toBe("USER_CONFIRMATION_REQUIRED");
    expect(ev1.some((e) => e.type === "order")).toBe(false);
    expect(ev1.find((e) => e.type === "cart").cart.items[0].dish_id).toBe("D0001"); // live cart snapshot for the UI
    expect(ev1.filter((e) => e.type === "text").map((e) => e.delta).join("")).toContain("Shall I place it");
    // the user says yes in the NEXT turn -> now it goes through (server also validates the confirmation id)
    const ev2 = await chat(token, "yes", id);
    const placed = ev2.find((e) => e.type === "tool_result" && e.name === "place_order");
    expect(placed.ok).toBe(true); expect(ev2.find((e) => e.type === "order").order.status).toBe("PLACED");
  });
  it("a reply that is not a yes does not release the gate", async () => {
    setLLMForTests(eager);
    const token = await newUser(base, { city: "Bengaluru" });
    const id = (await chat(token, "order D0001"))[0].id;
    const ev = await chat(token, "wait, make it two", id);
    expect(ev.find((e) => e.type === "tool_result" && e.name === "place_order").result.error.code).toBe("USER_CONFIRMATION_REQUIRED");
  });
  it("conversations are private to the user who started them", async () => {
    setLLMForTests(eager);
    const a = await newUser(base), b = await newUser(base);
    const id = (await chat(a, "order D0001"))[0].id;
    expect((await chat(b, "yes", id))[0].id).not.toBe(id);
  });
  it("reports a clear error when no LLM is configured", async () => {
    setLLMForTests(null); const ev = await chat(await newUser(base), "hi");
    expect(ev.find((e) => e.type === "error")).toMatchObject({ code: "LLM_NOT_CONFIGURED" });
  });
  it("retries a failed turn without duplicating the user message", async () => {
    let attempts = 0, userMessageCount = 0;
    setLLMForTests({ name: "retry-check", async complete(messages, _tools, onText) {
      attempts++;
      if (attempts === 1) throw new Error("network connection failed");
      userMessageCount = messages.filter((message) => message.role === "user" && message.content === "find dosa").length;
      const text = "I found safe options."; onText(text);
      return { text, toolCalls: [], usage: { input: 1, output: 1 } };
    } });
    const token = await newUser(base);
    const failed = await chat(token, "find dosa");
    expect(failed.find((event) => event.type === "error")).toMatchObject({ code: "LLM_NETWORK" });
    const retry = await chat(token, "find dosa", failed[0].id);
    expect(retry.find((event) => event.type === "done")).toBeTruthy();
    expect(userMessageCount).toBe(1);
    expect(attempts).toBe(2);
  });
  it("G2 memory: builds a 'your usual' note from past orders only", async () => {
    setLLMForTests(eager);
    const token = await newUser(base); expect(pastOrdersNote("nobody")).toBe("");
    const id = (await chat(token, "order D0001"))[0].id; await chat(token, "yes", id);
    const me = await (await fetch(`${base}/api/me`, { headers: { authorization: `Bearer ${token}` } })).json() as any;
    expect(pastOrdersNote(me.id)).toMatch(/Chaat Hub 1.*Mysore Masala Dosa x1/);
    let context = "";
    setLLMForTests({ name: "context-check", async complete(messages, _tools, onText) {
      context = messages.filter((message) => message.role === "system").map((message) => message.content).join("\n");
      const text = "I can find your usual."; onText(text); return { text, toolCalls: [], usage: { input: 1, output: 1 } };
    } });
    await chat(token, "my usual", id);
    expect(context).toMatch(/Mysore Masala Dosa x1/);
    expect(context).toMatch(/exactly ONE concrete/);
    expect(context).toMatch(/Current meal slot in Asia\/Kolkata/);
  });
  it("adds private server delivery updates to the matching conversation as data", async () => {
    let observed: Msg[] = [];
    setLLMForTests({ name: "capture", async complete(messages, _tools, onText) {
      observed = messages; const text = "I have the latest delivery update."; onText(text);
      return { text, toolCalls: [], usage: { input: 1, output: 1 } };
    } });
    const token = await newUser(base);
    const first = await chat(token, "hello"), id = first[0].id;
    orderEvents.emit("update", { userId: (await (await fetch(`${base}/api/me`, { headers: { authorization: `Bearer ${token}` } })).json() as any).id,
      order: { order_id: "ORD-TEST", status: "PREPARING", eta_minutes_remaining: 14 } });
    await chat(token, "where is my delivery?", id);
    expect(observed.some((message) => message.role === "system" && /SERVER DELIVERY UPDATE.*ORD-TEST.*PREPARING/.test(message.content ?? ""))).toBe(true);
  });
  it("keeps compact numbered search context for a multi-turn 'second one' reference", async () => {
    let expectedDish = "";
    let secondTurnContext = "";
    const model: LLM = { name: "reference-script", async complete(messages, _tools, onText) {
      const userIndex = messages.map((message) => message.role).lastIndexOf("user");
      const text = messages[userIndex].content ?? "";
      const since = messages.slice(userIndex + 1).filter((message) => message.role === "tool").length;
      const system = messages.find((message) => message.role === "system")?.content ?? "";
      if (text === "show dosa options") {
        if (since === 0) return { text: "", toolCalls: [tc("search_restaurants", { query: "dosa", city: "Bengaluru", limit: 3 })], usage: { input: 1, output: 1 } };
        const result = messages.slice(userIndex + 1).filter((message) => message.role === "tool").map((message) => JSON.parse(message.content ?? "{}")).find((item) => item.restaurants);
        const options = result.restaurants.flatMap((restaurant: any) => restaurant.matching_dishes.map((dish: any) => ({ dish, restaurant })));
        expectedDish = options[1].dish.dish_id;
        const answer = "Here are numbered dosa options."; onText(answer); return { text: answer, toolCalls: [], usage: { input: 1, output: 1 } };
      }
      secondTurnContext = system;
      if (since === 0) {
        const allResults = messages.filter((message) => message.role === "tool").map((message) => JSON.parse(message.content ?? "{}"));
        const result = allResults.find((item) => item.restaurants);
        const options = result.restaurants.flatMap((restaurant: any) => restaurant.matching_dishes.map((dish: any) => ({ dish, restaurant })));
        return { text: "", toolCalls: [tc("add_to_cart", { dish_id: options[1].dish.dish_id, quantity: 1 })], usage: { input: 1, output: 1 } };
      }
      if (since === 1) return { text: "", toolCalls: [tc("preview_order", {})], usage: { input: 1, output: 1 } };
      const answer = "Preview ready. Shall I place it?"; onText(answer); return { text: answer, toolCalls: [], usage: { input: 1, output: 1 } };
    } };
    setLLMForTests(model);
    const token = await newUser(base, { city: "Bengaluru", diet: "veg", budget: 1000 });
    const first = await chat(token, "show dosa options");
    const conversationId = first[0].id;
    const followup = await chat(token, "the second one", conversationId);
    expect(secondTurnContext).toMatch(/Last numbered options: 1\..*2\./);
    expect(followup.find((event) => event.type === "tool_call" && event.name === "add_to_cart").args.dish_id).toBe(expectedDish);
    expect(followup.some((event) => event.type === "tool_call" && event.name === "preview_order")).toBe(true);
  });
  it("resolves multi-turn quantity changes from the current cart state", async () => {
    let contexts: string[] = [];
    const model: LLM = { name: "quantity-script", async complete(messages, _tools, onText) {
      const userIndex = messages.map((message) => message.role).lastIndexOf("user");
      const text = messages[userIndex].content ?? "";
      const since = messages.slice(userIndex + 1).filter((message) => message.role === "tool").length;
      contexts.push(messages.find((message) => message.role === "system")?.content ?? "");
      if (since === 0) {
        if (text === "Add Mysore Masala Dosa") return { text: "", toolCalls: [tc("add_to_cart", { dish_id: "D0001", quantity: 1 })], usage: { input: 1, output: 1 } };
        const existing = Number(/(\d+)x Mysore Masala Dosa/.exec(contexts.at(-1) ?? "")?.[1] ?? 0);
        const desired = /add one more/i.test(text) ? existing + 1 : 2;
        return { text: "", toolCalls: [tc("add_to_cart", { dish_id: "D0001", quantity: Math.max(1, desired - existing) })], usage: { input: 1, output: 1 } };
      }
      if (since === 1) return { text: "", toolCalls: [tc("preview_order", {})], usage: { input: 1, output: 1 } };
      const answer = "Preview ready. Shall I place it?"; onText(answer); return { text: answer, toolCalls: [], usage: { input: 1, output: 1 } };
    } };
    setLLMForTests(model);
    const token = await newUser(base, { city: "Bengaluru", diet: "veg", budget: 1000 });
    const first = await chat(token, "Add Mysore Masala Dosa"), id = first[0].id;
    const second = await chat(token, "Make it two", id);
    expect(contexts.at(-1)).toMatch(/Last stated quantity: 2/);
    expect(second.find((event) => event.type === "tool_call" && event.name === "add_to_cart").args.quantity).toBe(1);
    const third = await chat(token, "Add one more", id);
    expect(contexts.at(-1)).toMatch(/Last stated quantity: 3/);
    expect(third.find((event) => event.type === "tool_call" && event.name === "add_to_cart").args.quantity).toBe(1);
    const cart = third.find((event) => event.type === "cart").cart;
    expect(cart.items.find((item: any) => item.dish_id === "D0001").quantity).toBe(3);
  });
  it("affirmation detector", () => {
    for (const y of ["yes", "Yes!", "ok", "haan", "yes please place it", "confirm", "go ahead", "Yes, place the order.", "Yes, I confirm the high amount of ₹2,686. Place the order."]) expect(isAffirmative(y), y).toBe(true);
    for (const n of ["no", "make it two", "yes but make it two items spicy no", "wait", "not yet", "cancel", "what's the total?", "yes, but swap the paneer", "yes? how long will it take"]) expect(isAffirmative(n), n).toBe(false);
  });
});
