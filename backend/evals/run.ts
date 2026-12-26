// Usage: npm run eval -- [--agent=llm|baseline] [--limit=50] [--ids=1,2,3] [--delay=ms]
import path from "node:path";
import { loadEnvFile } from "../src/env.js";
const envFilePath = path.resolve(import.meta.dirname, "../.env");
const envFileResult = loadEnvFile(envFilePath);
if (envFileResult.envTxtFound && envFileResult.envTxtPath) {
  console.warn(`LLM setup warning: found "${envFileResult.envTxtPath}" instead of ".env". Rename it with: Rename-Item -LiteralPath "${envFileResult.envTxtPath}" -NewName ".env"`);
}
process.env.DB_PATH ??= ":memory:"; process.env.DATA_DIR ??= "../data";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
const arg = (k: string, d?: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1] ?? d;

const { createApp } = await import("../src/app.js");
const { seedFromFiles } = await import("../src/db/seed.js");
const { runGenie, newConversation } = await import("../src/agent/genie.js");
const { llmFromEnv } = await import("../src/agent/llm.js");
const { judge } = await import("./judge.js");
const { baseline } = await import("./baseline.js");

const hasProviderKey = ["LLM_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "GROQ_API_KEY", "OPENROUTER_API_KEY"].some((name) => Boolean(process.env[name]?.trim()));
const agent = arg("agent", hasProviderKey ? "llm" : "baseline")!;
const llm = agent === "baseline" ? baseline : llmFromEnv();
if (!llm) { console.error("No LLM key set. Set LLM_API_KEY (+ LLM_BASE_URL, LLM_MODEL) or run with --agent=baseline"); process.exit(1); }
seedFromFiles();
const server = createApp().listen(0); const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
let intents: any[] = JSON.parse(fs.readFileSync(path.resolve(process.env.DATA_DIR!, "intents.json"), "utf8"));
const ids = arg("ids"); if (ids) intents = intents.filter((i) => ids.split(",").map(Number).includes(i.id));
intents = intents.slice(0, Number(arg("limit", "40")));
const priceIn = Number(process.env.LLM_PRICE_IN_PER_M ?? 0), priceOut = Number(process.env.LLM_PRICE_OUT_PER_M ?? 0);
const J = async (url: string, token: string, init: RequestInit = {}) => (await fetch(base + url, { ...init, headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...(init.headers ?? {}) } })).json() as Promise<any>;

const rows: any[] = [];
for (const intent of intents) {
  const { token } = (await (await fetch(`${base}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...intent.profile }) })).json()) as { token: string };
  const calls: any[] = []; const t0 = Date.now(); const conv = newConversation(); let text = ""; let usage = { input: 0, output: 0 }, steps = 0, error: string | undefined;
  try {
    const turns: string[] = intent.turns ?? [intent.text];
    for (const [turn, message] of turns.entries()) {
      const pending = new Map<string, any>();
      const r = await runGenie({ mcpUrl: `${base}/mcp`, token, llm, conv, message, emit: (e) => {
        if (e.type === "text") text += e.delta;
        if (e.type === "tool_call") pending.set(e.id, { name: e.name, args: e.args, turn });
        if (e.type === "tool_result") calls.push({ ...pending.get(e.id), ok: e.ok, result: e.result });
      } });
      usage.input += r.usage.input; usage.output += r.usage.output; steps += r.steps;
    }
  } catch (e) { error = String((e as Error).message).slice(0, 200); }
  const ms = Date.now() - t0;
  const cart = await J("/api/cart", token); const orders = (await J("/api/orders", token)).orders ?? [];
  const verdict = judge(intent, { calls, text, cart, orders });
  rows.push({ id: intent.id, text: intent.text, profile: intent.profile, ...verdict, error, toolCalls: calls.length, steps, ms, usage, finalText: text.trim().slice(0, 240) });
  console.log(`${verdict.success ? "PASS" : "FAIL"} #${intent.id} ${intent.text.slice(0, 50)} | tools=${calls.length} ${ms}ms ${verdict.failed.concat(verdict.violations).join("; ")}${error ? " ERROR " + error : ""}`);
  await new Promise((r) => setTimeout(r, Number(arg("delay", agent === "llm" ? "1500" : "0"))));
}
const n = rows.length, ok = rows.filter((r) => r.success).length, viol = rows.reduce((s, r) => s + r.violations.length, 0);
const avg = (f: (r: any) => number) => rows.reduce((s, r) => s + f(r), 0) / n;
const tin = rows.reduce((s, r) => s + r.usage.input, 0), tout = rows.reduce((s, r) => s + r.usage.output, 0);
const summary = { agent: llm.name, intents_run: n, task_success: `${ok}/${n} (${((100 * ok) / n).toFixed(1)}%)`, constraint_violations: viol, runs_with_violation: rows.filter((r) => r.violations.length).length,
  avg_tool_calls: +avg((r) => r.toolCalls).toFixed(2), avg_latency_s: +(avg((r) => r.ms) / 1000).toFixed(2), tokens_in: tin, tokens_out: tout, est_cost_usd: +((tin * priceIn + tout * priceOut) / 1e6).toFixed(4), cost_note: priceIn || priceOut ? "from LLM_PRICE_*" : "free tier / unpriced (set LLM_PRICE_IN_PER_M, LLM_PRICE_OUT_PER_M)" };
console.log("\n" + JSON.stringify(summary, null, 2));
const md = `# Eval results (${new Date().toISOString().slice(0, 10)})\n\n| metric | value |\n|---|---|\n${Object.entries(summary).map(([k, v]) => `| ${k} | ${v} |`).join("\n")}\n\n## Per intent\n| # | request | result | tool calls | latency | issues |\n|---|---|---|---|---|---|\n${rows.map((r) => `| ${r.id} | ${r.text.replace(/\|/g, "/")} | ${r.success ? "PASS" : "FAIL"} | ${r.toolCalls} | ${(r.ms / 1000).toFixed(1)}s | ${[...r.failed, ...r.violations, r.error ?? ""].filter(Boolean).join("; ")} |`).join("\n")}\n`;
fs.mkdirSync("evals/results", { recursive: true });
fs.writeFileSync(`evals/results/${agent}.md`, md); fs.writeFileSync(`evals/results/${agent}.json`, JSON.stringify({ summary, rows }, null, 1));
server.close(); process.exit(0);
