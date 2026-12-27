// Provider-agnostic LLM client for any OpenAI-compatible chat-completions endpoint
// (Gemini: https://generativelanguage.googleapis.com/v1beta/openai, Groq: https://api.groq.com/openai/v1, OpenRouter: https://openrouter.ai/api/v1).
import fs from "node:fs";
import { DEFAULT_ENV_FILE_PATH, envValueSource } from "../env.js";

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string }; extra_content?: unknown };
export type Msg = { role: "system" | "user" | "assistant" | "tool"; content?: string | null; tool_calls?: ToolCall[]; tool_call_id?: string };
export type ToolDef = { type: "function"; function: { name: string; description?: string; parameters: unknown } };
export type LLMResult = { text: string; toolCalls: ToolCall[]; usage: { input: number; output: number } };
export interface LLM { name: string; complete(messages: Msg[], tools: ToolDef[], onText: (delta: string) => void): Promise<LLMResult>; }

const PROVIDER_KEYS = [
  ["LLM_API_KEY", "Gemini"],
  ["GEMINI_API_KEY", "Gemini"],
  ["GOOGLE_API_KEY", "Gemini"],
  ["GROQ_API_KEY", "Groq"],
  ["OPENROUTER_API_KEY", "OpenRouter"],
] as const;
const PROVIDER_DEFAULTS: Record<string, { baseUrl: string; model: string }> = {
  Gemini: { baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-2.5-flash" },
  Groq: { baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile" },
  OpenRouter: { baseUrl: "https://openrouter.ai/api/v1", model: "" },
};

export type LLMConfiguration = {
  configured: boolean;
  provider: string | null;
  model: string | null;
  baseUrl: string | null;
  key: string | null;
  keyHint: string | null;
  source: string | null;
  envFilePath: string;
  envFileFound: boolean;
  hint: string;
  errorCode?: string;
};

export function maskKey(key: string): string {
  if (key.length <= 6) return "*".repeat(key.length);
  return `${key.slice(0, 4)}...${key.slice(-2)}`;
}

export function llmConfiguration(): LLMConfiguration {
  const envFileFound = fs.existsSync(DEFAULT_ENV_FILE_PATH);
  const selected = PROVIDER_KEYS.find(([name]) => Boolean(process.env[name]?.trim()));
  if (!selected) {
    return {
      configured: false, provider: null, model: null, baseUrl: null, key: null, keyHint: null, source: null,
      envFilePath: DEFAULT_ENV_FILE_PATH, envFileFound,
      hint: `Create ${DEFAULT_ENV_FILE_PATH}, add LLM_API_KEY=your-provider-key, then restart the server.`,
      errorCode: "LLM_NOT_CONFIGURED",
    };
  }

  const [keyName, selectedProvider] = selected;
  const key = process.env[keyName]!.trim();
  const customBase = process.env.LLM_BASE_URL?.trim();
  const provider = keyName === "LLM_API_KEY" && customBase
    ? /openrouter/i.test(customBase) ? "OpenRouter" : /groq/i.test(customBase) ? "Groq" : /generativelanguage|google/i.test(customBase) ? "Gemini" : "OpenAI-compatible"
    : selectedProvider;
  const defaults = PROVIDER_DEFAULTS[provider] ?? PROVIDER_DEFAULTS.Gemini;
  const model = process.env.LLM_MODEL?.trim() || defaults.model;
  const baseUrl = customBase || defaults.baseUrl;
  if (provider === "OpenRouter" && !model) {
    return {
      configured: false, provider, model: null, baseUrl, key, keyHint: maskKey(key), source: envValueSource(keyName),
      envFilePath: DEFAULT_ENV_FILE_PATH, envFileFound,
      hint: "OpenRouter requires LLM_MODEL. Add a model name to backend/.env and restart the server.",
      errorCode: "LLM_NOT_CONFIGURED",
    };
  }
  return {
    configured: true, provider, model, baseUrl, key, keyHint: maskKey(key), source: envValueSource(keyName),
    envFilePath: DEFAULT_ENV_FILE_PATH, envFileFound,
    hint: "LLM connection is configured.",
  };
}

export function llmFromEnv(): LLM | null {
  const config = llmConfiguration();
  if (!config.configured || !config.key || !config.baseUrl || !config.model) return null;
  return openAICompatLLM({ baseUrl: config.baseUrl, apiKey: config.key, model: config.model });
}

export function llmStartupDiagnostic(): string {
  const config = llmConfiguration();
  if (!config.configured) {
    if (config.provider === "OpenRouter" && config.key) {
      return `LLM: NOT configured. ${config.hint} (looked in ${config.envFilePath}, file exists: ${config.envFileFound ? "yes" : "no"})`;
    }
    return `LLM: NOT configured. Create backend/.env with LLM_API_KEY=... (looked in ${config.envFilePath}, file exists: ${config.envFileFound ? "yes" : "no"})`;
  }
  return `LLM: configured -> ${config.provider} / ${config.model} (key ${config.keyHint}, from ${config.source})`;
}

export class LLMRequestError extends Error {
  constructor(readonly code: string, message: string, readonly status?: number) {
    super(message);
    this.name = "LLMRequestError";
  }
}

export function llmErrorDetails(error: unknown): { code: string; message: string } {
  if (error instanceof LLMRequestError) return { code: error.code, message: error.message };
  const status = typeof error === "object" && error !== null && "status" in error ? Number(error.status) : undefined;
  if (status === 401 || status === 403) return { code: "LLM_AUTH_FAILED", message: "The provider rejected the API key. Check the key and restart the server." };
  if (status === 404) return { code: "LLM_MODEL_NOT_FOUND", message: "The selected model was not found. Check LLM_MODEL for your provider." };
  if (status === 429) return { code: "LLM_RATE_LIMITED", message: "The provider is rate limiting requests. Wait a moment and try again." };
  if (error instanceof TypeError || (error instanceof Error && /fetch|network|socket|connect|timeout/i.test(error.message))) {
    return { code: "LLM_NETWORK", message: "Could not reach the LLM provider. Check your network and provider endpoint." };
  }
  return { code: "LLM_NETWORK", message: "The LLM request failed. Check the provider connection and try again." };
}

export async function testLLMConnection(): Promise<{ ok: true; latency_ms: number }> {
  const config = llmConfiguration();
  if (!config.configured || !config.key || !config.baseUrl || !config.model) {
    throw new LLMRequestError("LLM_NOT_CONFIGURED", config.hint);
  }
  const startedAt = Date.now();
  let response: Response;
  try {
    response = await fetch(`${config.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${config.key}` },
      body: JSON.stringify({ model: config.model, messages: [{ role: "user", content: "Reply OK." }], max_tokens: 1, stream: false }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (error) {
    throw new LLMRequestError("LLM_NETWORK", llmErrorDetails(error).message);
  }
  if (!response.ok) {
  const errorBody = await response.text();

  console.error("Gemini API Error:", {
    status: response.status,
    response: errorBody.slice(0, 1500)
  });

  const details = llmErrorDetails({ status: response.status });

  throw new LLMRequestError(
    details.code,
    `${details.message} Provider response: ${errorBody.slice(0, 1000)}`,
    response.status
  );
}
  return { ok: true, latency_ms: Date.now() - startedAt };
}

export function openAICompatLLM(cfg: { baseUrl: string; apiKey: string; model: string }): LLM {
  return {
    name: cfg.model,
    async complete(messages, tools, onText) {
      let res: Response | undefined;
      for (let attempt = 0; attempt < 4; attempt++) {
        
try {
  res = await fetch(`${cfg.baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${cfg.apiKey}`,
    },
    body: JSON.stringify({
      model: cfg.model,
      messages,
      tools: tools.length ? tools : undefined,
      tool_choice: tools.length ? "auto" : undefined,
      stream: true,
      temperature: 0.2,
    }),
    signal: AbortSignal.timeout(60000),
  });
} catch (error) {
  const err = error as Error & {
    cause?: { code?: string; message?: string };
  };

  console.error("LLM provider connection failed:", {
    name: err.name,
    message: err.message,
    cause: err.cause,
  });

  throw new LLMRequestError(
    "LLM_NETWORK",
    `Provider connection failed: ${err.message}`
  );
}

        if (res.status === 429 || res.status >= 500) { await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt)); continue; } // free tiers rate-limit
        break;
      }
      if (!res || !res.ok || !res.body) {
        const details = llmErrorDetails({ status: res?.status });
        throw new LLMRequestError(details.code, details.message, res?.status);
      }
      let text = ""; const calls: Record<number, ToolCall> = {}; let usage = { input: 0, output: 0 };
      const reader = res.body.getReader(), dec = new TextDecoder(); let buf = "";
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
          if (!line.startsWith("data:")) continue; const data = line.slice(5).trim(); if (!data || data === "[DONE]") continue;
          let j: any; try { j = JSON.parse(data); } catch { continue; }
          if (j.usage) usage = { input: j.usage.prompt_tokens ?? 0, output: j.usage.completion_tokens ?? 0 };
          const delta = j.choices?.[0]?.delta; if (!delta) continue;
          if (delta.content) { text += delta.content; onText(delta.content); }
          for (const tc of delta.tool_calls ?? []) {
            const i = tc.index ?? 0; const c = (calls[i] ??= { id: tc.id || `call_${Math.random().toString(36).slice(2, 10)}`, type: "function", function: { name: "", arguments: "" } });
            if (tc.id) c.id = tc.id; if (tc.function?.name) c.function.name += tc.function.name; if (tc.function?.arguments) c.function.arguments += tc.function.arguments;
            if (tc.extra_content !== undefined) c.extra_content = mergeExtra(c.extra_content, tc.extra_content);
          }
        }
      }
      if (!usage.input) usage = { input: Math.ceil(JSON.stringify(messages).length / 4), output: Math.ceil((text.length + JSON.stringify(Object.values(calls)).length) / 4) }; // estimate when the provider omits usage
      return { text, toolCalls: Object.values(calls).filter((c) => c.function.name), usage };
    },
  };
}

/** Keep provider fields such as Gemini's extra_content.google.thought_signature across streamed deltas. */
function mergeExtra(prev: unknown, next: unknown): unknown {
  if (prev === undefined) return next;
  if (typeof prev !== "object" || prev === null || typeof next !== "object" || next === null || Array.isArray(prev) || Array.isArray(next)) return next;
  const out: Record<string, unknown> = { ...(prev as Record<string, unknown>) };
  for (const [k, v] of Object.entries(next as Record<string, unknown>)) out[k] = k in out ? mergeExtra(out[k], v) : v;
  return out;
}
