import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createApp } from "../src/app.js";
import { seedFromFiles } from "../src/db/seed.js";

const parse = (t = "{}") => { try { return JSON.parse(t); } catch { return { error: { code: "SCHEMA", message: t } }; } }; // input-schema rejections are plain text
export async function boot() {
  seedFromFiles();
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, close: () => server.close() };
}
export async function newUser(base: string, profile: Record<string, unknown> = {}) {
  const r = await fetch(`${base}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500, ...profile }) });
  return ((await r.json()) as { token: string }).token;
}
export async function mcpClient(base: string, token: string) {
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  await c.listTools(); // makes the SDK validate every structuredContent against the declared outputSchema, like real clients do
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r: any = await c.callTool({ name, arguments: args });
    return { isError: !!r.isError, data: (r.structuredContent ?? parse(r.content?.[0]?.text)) as any, raw: r };
  };
  return { c, call };
}
