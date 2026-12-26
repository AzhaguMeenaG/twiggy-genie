import { afterAll, beforeAll, expect, it } from "vitest";
import { boot } from "./helpers.js";
import { setLLMForTests } from "../src/agent/chat.routes.js";
import type { LLM } from "../src/agent/llm.js";

let base: string, close: () => void;
beforeAll(async () => { ({ base, close } = await boot()); });
afterAll(() => close());

it("persists phone on signup and profile updates", async () => {
  const signup = await fetch(`${base}/api/auth/signup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: `phone_${Date.now()}@test.dev`, password: "password123", phone: "+91 98765 43210" }),
  });
  expect(signup.status).toBe(201);
  const session = await signup.json() as { token: string; user: { phone: string } };
  expect(session.user.phone).toBe("+91 98765 43210");

  const updated = await fetch(`${base}/api/me`, {
    method: "PUT",
    headers: { "content-type": "application/json", authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ phone: "+91 90000 11111" }),
  });
  expect(updated.status).toBe(200);
  expect((await updated.json() as { phone: string }).phone).toBe("+91 90000 11111");
});

it("remembers only explicitly stated preferences and supports deleting them", async () => {
  const prefLlm: LLM = { name: "preference-capture", async complete(_messages, _tools, onText) {
    const text = "Got it."; onText(text); return { text, toolCalls: [], usage: { input: 1, output: 1 } };
  } };
  setLLMForTests(prefLlm);
  const signup = await fetch(`${base}/api/auth/signup`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: `pref_${Date.now()}@test.dev`, password: "password123" }),
  });
  const session = await signup.json() as { token: string };
  const send = (message: string) => fetch(`${base}/api/chat`, {
    method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ message }),
  });
  await send("I prefer spicy food and usually spend under ₹450");
  const headers = { authorization: `Bearer ${session.token}` };
  const initial = await (await fetch(`${base}/api/preferences`, { headers })).json() as { preferences: Record<string, number> };
  expect(initial.preferences).toMatchObject({ spice_level: 4, budget_cap: 450 });
  await send("I ordered spicy curry today");
  const unchanged = await (await fetch(`${base}/api/preferences`, { headers })).json() as { preferences: Record<string, number> };
  expect(unchanged.preferences).toEqual(initial.preferences);
  const deleted = await fetch(`${base}/api/preferences/spice_level`, { method: "DELETE", headers });
  expect((await deleted.json() as { preferences: Record<string, number> }).preferences).toEqual({ budget_cap: 450 });
  setLLMForTests(null);
});
