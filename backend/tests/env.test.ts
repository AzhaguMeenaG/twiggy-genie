import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadEnvFile, parseEnvText } from "../src/env.js";
import { llmConfiguration, llmFromEnv, llmStartupDiagnostic, maskKey } from "../src/agent/llm.js";

const temporaryPaths: string[] = [];
const originalValues = new Map<string, string | undefined>();
function tempPath() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "twiggy-env-"));
  temporaryPaths.push(folder);
  return path.join(folder, ".env");
}

afterEach(() => {
  for (const [key, value] of originalValues) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  originalValues.clear();
  for (const folder of temporaryPaths.splice(0)) fs.rmSync(folder, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

describe("environment loader", () => {
  it("parses BOM, CRLF, surrounding spaces, quotes, and comments", () => {
    const values = parseEnvText('\uFEFF# comment\r\n  LLM_API_KEY = " key-value "  \r\nNAME = \'twiggy genie\'\r\nPLAIN=value # note\r\n');
    expect(values.get("LLM_API_KEY")).toBe(" key-value ");
    expect(values.get("NAME")).toBe("twiggy genie");
    expect(values.get("PLAIN")).toBe("value");
  });

  it("loads file values without overriding the real process environment", () => {
    const filePath = tempPath();
    const name = "TWIGGY_ENV_LOADER_TEST";
    originalValues.set(name, process.env[name]);
    originalValues.set("TWIGGY_ENV_LOADER_NEW", process.env.TWIGGY_ENV_LOADER_NEW);
    process.env[name] = "real-environment";
    fs.writeFileSync(filePath, `\uFEFF${name}="file-value"\r\nTWIGGY_ENV_LOADER_NEW=  quoted value  \r\n`, "utf8");
    const result = loadEnvFile(filePath);
    expect(result.found).toBe(true);
    expect(process.env[name]).toBe("real-environment");
    expect(process.env.TWIGGY_ENV_LOADER_NEW).toBe("quoted value");
  });

  it("reports a missing .env and detects a mistakenly named .env.txt", () => {
    const filePath = tempPath();
    fs.writeFileSync(`${filePath}.txt`, "LLM_API_KEY=not-read", "utf8");
    const result = loadEnvFile(filePath);
    expect(result).toMatchObject({ found: false, envTxtFound: true, envTxtPath: `${filePath}.txt` });
  });
});

describe("provider configuration", () => {
  it("masks keys and picks the highest-priority provider with correct defaults", () => {
    expect(maskKey("AIzaSyA123456xy")).toBe("AIza...xy");
    vi.stubEnv("LLM_API_KEY", "primary-key-123");
    vi.stubEnv("GEMINI_API_KEY", "gemini-key-123");
    vi.stubEnv("GOOGLE_API_KEY", "google-key-123");
    vi.stubEnv("GROQ_API_KEY", "groq-key-123");
    vi.stubEnv("OPENROUTER_API_KEY", "router-key-123");
    vi.stubEnv("LLM_BASE_URL", "");
    vi.stubEnv("LLM_MODEL", "");
    expect(llmConfiguration()).toMatchObject({
      configured: true, provider: "Gemini", model: "gemini-2.5-flash",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    });
    expect(llmFromEnv()?.name).toBe("gemini-2.5-flash");
  });

  it("supports GOOGLE_API_KEY, Groq defaults, and requires an OpenRouter model", () => {
    for (const key of ["LLM_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "GROQ_API_KEY", "OPENROUTER_API_KEY"]) vi.stubEnv(key, "");
    vi.stubEnv("LLM_BASE_URL", "");
    vi.stubEnv("LLM_MODEL", "");
    vi.stubEnv("GOOGLE_API_KEY", "google-key-123");
    expect(llmConfiguration()).toMatchObject({ configured: true, provider: "Gemini", model: "gemini-2.5-flash" });
    vi.stubEnv("GOOGLE_API_KEY", "");
    vi.stubEnv("GROQ_API_KEY", "groq-key-123");
    expect(llmConfiguration()).toMatchObject({ configured: true, provider: "Groq", model: "llama-3.3-70b-versatile", baseUrl: "https://api.groq.com/openai/v1" });
    vi.stubEnv("GROQ_API_KEY", "");
    vi.stubEnv("OPENROUTER_API_KEY", "router-key-123");
    expect(llmConfiguration()).toMatchObject({ configured: false, provider: "OpenRouter", errorCode: "LLM_NOT_CONFIGURED" });
    vi.stubEnv("LLM_MODEL", "openai/gpt-4o-mini");
    expect(llmConfiguration()).toMatchObject({ configured: true, provider: "OpenRouter", model: "openai/gpt-4o-mini" });
  });

  it("prints only masked key diagnostics", () => {
    vi.stubEnv("LLM_API_KEY", "AIzaSyA123456xy");
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("GOOGLE_API_KEY", "");
    vi.stubEnv("GROQ_API_KEY", "");
    vi.stubEnv("OPENROUTER_API_KEY", "");
    vi.stubEnv("LLM_BASE_URL", "");
    vi.stubEnv("LLM_MODEL", "");
    expect(llmStartupDiagnostic()).toContain("key AIza...xy");
    expect(llmStartupDiagnostic()).not.toContain("AIzaSyA123456xy");
    for (const key of ["LLM_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "GROQ_API_KEY", "OPENROUTER_API_KEY"]) vi.stubEnv(key, "");
    expect(llmStartupDiagnostic()).toMatch(/^LLM: NOT configured\. Create backend\/\.env with LLM_API_KEY=.*file exists: (yes|no)\)$/);
  });
});
