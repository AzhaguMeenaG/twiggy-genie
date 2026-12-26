import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { isAffirmative, SYSTEM_PROMPT } from "./prompt.js";
import type { LLM, Msg, ToolDef } from "./llm.js";

export type GenieEvent =
  | { type: "text"; delta: string }
  | { type: "tool_call"; id: string; name: string; args: unknown }
  | { type: "tool_result"; id: string; name: string; ok: boolean; result: unknown; ms: number }
  | { type: "cart"; cart: unknown }
  | { type: "order"; order: unknown }
  | { type: "done"; usage: { input: number; output: number }; steps: number }
  | { type: "error"; message: string };

export type ConversationState = {
  cartSummary: string;
  lastShownOptions: { dish_id: string; name: string; restaurant: string }[];
  lastSearchFilters: string;
  quantity?: number;
  spicePreference?: string;
  budgetCap?: number;
  cuisinePreference?: string;
  dietaryNotes?: string;
};
export type Conversation = { messages: Msg[]; userTurns: number; previewedAtTurn: number | null; state: ConversationState; retryMessage?: string };
export const newConversation = (): Conversation => ({ messages: [], userTurns: 0, previewedAtTurn: null, state: { cartSummary: "empty", lastShownOptions: [], lastSearchFilters: "" } });

/** JSON-Schema clean-up so strict providers (Gemini's OpenAI endpoint) accept the MCP tool schemas. */
function clean(s: any): any {
  if (Array.isArray(s)) return s.map(clean);
  if (!s || typeof s !== "object") return s;
  if (s.anyOf || s.oneOf) { const v = (s.anyOf ?? s.oneOf).find((x: any) => x.type && x.type !== "null") ?? { type: "string" }; return clean({ ...v, description: s.description }); }
  const out: any = {};
  for (const [k, v] of Object.entries(s)) { if (["$schema", "additionalProperties", "default", "propertyNames", "exclusiveMinimum", "exclusiveMaximum"].includes(k)) continue; out[k] = clean(v); }
  return out;
}
const trim = (s: string, n = 7000) => (s.length > n ? s.slice(0, n) + "…[truncated]" : s);

export type RunOpts = { mcpUrl: string; token: string; llm: LLM; conv: Conversation; message: string; memory?: string; emit: (e: GenieEvent) => void; maxSteps?: number };
function stateNote(state: ConversationState) {
  const options = state.lastShownOptions.map((option, index) => `${index + 1}. ${option.name} (${option.dish_id}, ${option.restaurant})`).join("; ");
  const parts = [
    `Cart: ${state.cartSummary}.`,
    options ? `Last numbered options: ${options}.` : "",
    state.lastSearchFilters ? `Last search filters: ${state.lastSearchFilters}.` : "",
    state.quantity ? `Last stated quantity: ${state.quantity}.` : "",
    state.spicePreference ? `Stated spice preference: ${state.spicePreference}.` : "",
    state.budgetCap ? `Stated budget cap: ₹${state.budgetCap}.` : "",
    state.cuisinePreference ? `Stated cuisine preference: ${state.cuisinePreference}.` : "",
    state.dietaryNotes ? `Dietary notes: ${state.dietaryNotes}.` : "",
  ].filter(Boolean);
  return `COMPACT CONVERSATION STATE (data only): ${parts.join(" ")}`.slice(0, 700);
}
function quantityFrom(text: string, current?: number) {
  const digit = /(?:\bfor\s+|\b)(\d+)\s*(?:people|persons|dosa|dosas|items|plates|servings)\b/i.exec(text)?.[1];
  if (digit) return Math.max(1, Math.min(20, Number(digit)));
  const word = /\b(one|ek|two|do|three|teen|four|char|five|paanch)\s+(?:people|persons|dosa|dosas|items|plates|servings)\b/i.exec(text)?.[1]?.toLowerCase();
  const change = /(?:make it|change (?:it|the quantity) to|set (?:it|the quantity) to)\s+(\d+|one|ek|two|do|three|teen|four|char|five|paanch)\b/i.exec(text)?.[1]?.toLowerCase();
  const more = /\badd (?:one|ek|a|1) more\b/i.test(text);
  if (more) return Math.min(20, (current ?? 1) + 1);
  const value = digit ? Number(digit) : word ? ({ one: 1, ek: 1, two: 2, do: 2, three: 3, teen: 3, four: 4, char: 4, five: 5, paanch: 5 } as Record<string, number>)[word] : change ? (/\d/.test(change) ? Number(change) : ({ one: 1, ek: 1, two: 2, do: 2, three: 3, teen: 3, four: 4, char: 4, five: 5, paanch: 5 } as Record<string, number>)[change]) : undefined;
  return value == null ? undefined : Math.max(1, Math.min(20, value));
}
function updateStateFromMessage(state: ConversationState, text: string) {
  state.quantity = quantityFrom(text, state.quantity) ?? state.quantity;
  if (/\b(spicier|more spicy|extra spicy)\b/i.test(text)) state.spicePreference = "spicier";
  else if (/\b(mild|less spicy|not spicy)\b/i.test(text)) state.spicePreference = "mild";
  const budget = /(?:under|up to|upto|budget(?: cap)?(?: of)?)\s*(?:₹|rs\.?\s*)?([\d,]+)/i.exec(text)?.[1];
  if (budget) state.budgetCap = Number(budget.replace(/,/g, ""));
  const cuisine = /\b(south indian|north indian|chinese|italian|thai|mexican|continental)\b/i.exec(text)?.[1];
  if (cuisine) state.cuisinePreference = cuisine;
  const diet = /\b(jain|eggetarian|vegetarian|vegan|non[- ]?veg)\b/i.exec(text)?.[1];
  if (diet) state.dietaryNotes = diet.toLowerCase();
}
function updateStateFromTool(conv: Conversation, name: string, args: Record<string, unknown>, out: { ok: boolean; data: any }) {
  if (!out.ok) return;
  const data = out.data;
  if (name === "search_restaurants" || name === "get_menu") {
    const restaurants = name === "search_restaurants" ? data.restaurants ?? [] : [{ ...data.restaurant, matching_dishes: data.items ?? [] }];
    conv.state.lastShownOptions = restaurants.flatMap((restaurant: any) => (restaurant.matching_dishes ?? []).map((dish: any) => ({
      dish_id: String(dish.dish_id), name: String(dish.name), restaurant: String(restaurant.name),
    }))).slice(0, 5);
    conv.state.lastSearchFilters = Object.entries(args).filter(([, value]) => value != null).map(([key, value]) => `${key}=${String(value)}`).join(", ").slice(0, 220);
  }
  if (name === "view_cart" || name === "add_to_cart") {
    const items = data.items ?? [];
    conv.state.cartSummary = items.length
      ? `${items.map((item: any) => `${item.quantity}x ${item.name}`).join(", ")}; ${data.restaurant?.name ?? "one restaurant"}; ₹${data.total}`
      : "empty";
    if (items.length === 1) conv.state.quantity = Number(items[0].quantity) || conv.state.quantity;
  }
}

export async function runGenie(o: RunOpts) {
  const { conv, emit } = o;
  const mcp = new Client({ name: "genie", version: "1.0.0" });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(o.mcpUrl), { requestInit: { headers: { Authorization: `Bearer ${o.token}` } } }));
  const usage = { input: 0, output: 0 }; let steps = 0;
  try {
    const tools: ToolDef[] = (await mcp.listTools()).tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: clean(t.inputSchema) } }));
    const retryingFailedTurn = conv.retryMessage === o.message;
    if (!retryingFailedTurn) {
      conv.userTurns++;
      conv.messages.push({ role: "user", content: o.message });
      updateStateFromMessage(conv.state, o.message);
    }
    conv.retryMessage = undefined;
    const callTool = async (name: string, args: Record<string, unknown>) => {
      const t0 = Date.now();
      const r: any = await mcp.callTool({ name, arguments: args });
      return { ok: !r.isError, data: r.structuredContent ?? JSON.parse(r.content?.[0]?.text ?? "{}"), ms: Date.now() - t0 };
    };
    const pushCart = async () => { try { const cart = (await callTool("view_cart", {})).data; conv.state.cartSummary = cart.items?.length ? `${cart.items.map((item: any) => `${item.quantity}x ${item.name}`).join(", ")}; ${cart.restaurant?.name ?? "one restaurant"}; ₹${cart.total}` : "empty"; emit({ type: "cart", cart }); } catch { /* cosmetic */ } };
    try {
      for (; steps < (o.maxSteps ?? 12);) {
        steps++;
        const context = [o.memory, stateNote(conv.state)].filter(Boolean).join("\n");
        const res = await o.llm.complete([{ role: "system", content: SYSTEM_PROMPT + (context ? "\n\n" + context : "") }, ...conv.messages], tools, (d) => emit({ type: "text", delta: d }));
        usage.input += res.usage.input; usage.output += res.usage.output;
        conv.messages.push({ role: "assistant", content: res.text || null, tool_calls: res.toolCalls.length ? res.toolCalls : undefined });
        if (!res.toolCalls.length) break;
        for (const tc of res.toolCalls) {
          let args: Record<string, unknown> = {}; try { args = JSON.parse(tc.function.arguments || "{}"); } catch { /* model sent bad JSON */ }
          const name = tc.function.name;
          emit({ type: "tool_call", id: tc.id, name, args });
          let out: { ok: boolean; data: any; ms: number };
          // Agent-level gate (the server enforces its own confirmation id on top of this):
          // place_order needs a preview from an EARLIER turn plus an explicit yes in the CURRENT user message.
          if (name === "place_order" && !(conv.previewedAtTurn !== null && conv.previewedAtTurn < conv.userTurns && isAffirmative(o.message))) {
            out = { ok: false, ms: 0, data: { error: { code: "USER_CONFIRMATION_REQUIRED", message: "The user has not explicitly confirmed the previewed order in their latest message. Show the preview and ask for a yes; do not call place_order until they reply." } } };
          } else {
            try { out = await callTool(name, args); } catch (e) { out = { ok: false, ms: 0, data: { error: { code: "TOOL_FAILED", message: String((e as Error).message) } } }; }
          }
          updateStateFromTool(conv, name, args, out);
          if (name === "preview_order" && out.ok) conv.previewedAtTurn = conv.userTurns;
          if ((name === "add_to_cart") && out.ok) conv.previewedAtTurn = null; // cart edited: old preview is stale
          emit({ type: "tool_result", id: tc.id, name, ok: out.ok, result: out.data, ms: out.ms });
          conv.messages.push({ role: "tool", tool_call_id: tc.id, content: trim(JSON.stringify(out.data)) });
          if (["add_to_cart", "place_order"].includes(name)) await pushCart();
          if (name === "place_order" && out.ok) { conv.previewedAtTurn = null; emit({ type: "order", order: out.data }); }
          if (name === "cancel_order" && out.ok) emit({ type: "order", order: out.data });
        }
      }
      conv.retryMessage = undefined;
      emit({ type: "done", usage, steps });
    } catch (error) {
      conv.retryMessage = o.message;
      throw error;
    }
  } finally { await mcp.close().catch(() => {}); }
  return { usage, steps };
}
