import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { boot, newUser } from "./helpers.js";

let base: string, close: () => void;
beforeAll(async () => { ({ base, close } = await boot()); });
afterAll(() => close());
afterEach(() => vi.unstubAllEnvs());

it("exposes setup status without ever returning the full provider key", async () => {
  vi.stubEnv("LLM_API_KEY", "secret_llm_key_123456");
  for (const name of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "GROQ_API_KEY", "OPENROUTER_API_KEY", "LLM_BASE_URL", "LLM_MODEL"]) vi.stubEnv(name, "");
  const response = await fetch(`${base}/api/llm/status`);
  expect(response.status).toBe(200);
  const body = await response.json() as Record<string, unknown>;
  expect(body).toMatchObject({ configured: true, provider: "Gemini", model: "gemini-2.5-flash", key_hint: "secr...56" });
  expect(JSON.stringify(body)).not.toContain("secret_llm_key_123456");
});

it("requires auth and limits connection tests to five per minute per user", async () => {
  for (const name of ["LLM_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "GROQ_API_KEY", "OPENROUTER_API_KEY", "LLM_BASE_URL", "LLM_MODEL"]) vi.stubEnv(name, "");
  const unauthenticated = await fetch(`${base}/api/llm/test`, { method: "POST" });
  expect(unauthenticated.status).toBe(401);
  const token = await newUser(base);
  const headers = { authorization: `Bearer ${token}` };
  for (let index = 0; index < 5; index++) {
    const response = await fetch(`${base}/api/llm/test`, { method: "POST", headers });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: false, error_code: "LLM_NOT_CONFIGURED" });
  }
  const limited = await fetch(`${base}/api/llm/test`, { method: "POST", headers });
  expect(limited.status).toBe(429);
  expect(await limited.json()).toMatchObject({ ok: false, error_code: "LLM_TEST_RATE_LIMITED" });
});
