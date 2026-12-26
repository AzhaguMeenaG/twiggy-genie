import { afterEach, describe, expect, it, vi } from "vitest";
import { llmErrorDetails, openAICompatLLM, testLLMConnection, type Msg } from "../src/agent/llm.js";

const extra = { google: { thought_signature: "sig_gemini_thought_abc" } };

function sse(events: unknown[]) {
  const body = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("OpenAI-compatible LLM client", () => {
  it("round-trips Gemini thought_signature from streamed tool calls", async () => {
    const bodies: { messages: Msg[] }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      if (bodies.length === 1) {
        return sse([
          { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "search_restaurants", arguments: "" } }] } }] },
          { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: "{\"q\":\"biryani\"}" }, extra_content: { google: { thought_signature: extra.google.thought_signature } } }] } }] },
          { choices: [{ delta: {} }], usage: { prompt_tokens: 3, completion_tokens: 4 } },
        ]);
      }
      return sse([{ choices: [{ delta: { content: "ok" } }] }]);
    }));

    const llm = openAICompatLLM({ baseUrl: "http://llm.test/v1", apiKey: "k", model: "gemini-2.5-flash" });
    const first = await llm.complete([{ role: "user", content: "biryani" }], [], () => {});
    expect(first.toolCalls).toEqual([{
      id: "call_1",
      type: "function",
      function: { name: "search_restaurants", arguments: "{\"q\":\"biryani\"}" },
      extra_content: extra,
    }]);

    const replay: Msg[] = [
      { role: "user", content: "biryani" },
      { role: "assistant", content: first.text || null, tool_calls: first.toolCalls },
      { role: "tool", tool_call_id: "call_1", content: "{}" },
    ];
    await llm.complete(replay, [], () => {});
    const assistant = bodies[1].messages.find((m) => m.role === "assistant");
    expect(assistant?.tool_calls?.[0].extra_content).toEqual(extra);
  });

  it("tests the configured provider with a one-token non-streaming completion", async () => {
    for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "GROQ_API_KEY", "OPENROUTER_API_KEY"]) vi.stubEnv(key, "");
    vi.stubEnv("LLM_API_KEY", "test-provider-key");
    vi.stubEnv("LLM_BASE_URL", "https://provider.test/v1");
    vi.stubEnv("LLM_MODEL", "tiny-model");
    let requestBody: any;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      requestBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ choices: [{ message: { content: "O" } }] }), { status: 200 });
    }));
    const result = await testLLMConnection();
    expect(result.ok).toBe(true);
    expect(requestBody).toMatchObject({ model: "tiny-model", max_tokens: 1, stream: false });
  });

  it("maps provider authentication, missing model, and rate-limit responses", () => {
    expect(llmErrorDetails({ status: 401 }).code).toBe("LLM_AUTH_FAILED");
    expect(llmErrorDetails({ status: 403 }).code).toBe("LLM_AUTH_FAILED");
    expect(llmErrorDetails({ status: 404 }).code).toBe("LLM_MODEL_NOT_FOUND");
    expect(llmErrorDetails({ status: 429 }).code).toBe("LLM_RATE_LIMITED");
    expect(llmErrorDetails(new TypeError("fetch failed")).code).toBe("LLM_NETWORK");
  });
});
