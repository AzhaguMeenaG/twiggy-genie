// Scripted rule-based policy that speaks the LLM interface. It exists ONLY to validate the harness/judge without an API key.
import type { LLM, Msg, ToolCall } from "../src/agent/llm.js";
const call = (name: string, args: object): ToolCall => ({ id: "b_" + Math.random().toString(36).slice(2), type: "function", function: { name, arguments: JSON.stringify(args) } });
export const baseline: LLM = { name: "scripted-baseline", async complete(ms: Msg[], _t, onText) {
  const li = ms.map((m) => m.role).lastIndexOf("user"); const text = (ms[li].content ?? "").toLowerCase();
  const tools = ms.slice(li + 1).filter((m) => m.role === "tool").map((m) => { try { return JSON.parse(m.content!); } catch { return {}; } });
  const u = { input: 0, output: 0 }; const say = (t: string) => { onText(t); return { text: t, toolCalls: [], usage: u }; };
  if (/something nice|make it two/.test(text)) return say("Happy to help! What would you like to eat?");
  if (tools.length === 0) {
    const a: any = { limit: 5 };
    const price = /under (\d+)/.exec(text); if (price) a.max_price = +price[1];
    const eta = /in (\d+) minutes/.exec(text); if (eta) a.max_eta_min = +eta[1];
    if (/spicy/.test(text)) a.min_spice = 3;
    if (/chinese/.test(text)) a.cuisine = "Chinese"; else if (/dessert/.test(text)) a.cuisine = "Desserts";
    else { const m = /(prawn curry|paneer biryani|chicken biryani|egg fried rice)/.exec(text); const r = /from (.+?),/.exec(text); a.query = m?.[1] ?? r?.[1]; }
    return { text: "", toolCalls: [call("search_restaurants", a)], usage: u };
  }
  if (tools.length === 1) {
    const r = tools[0].restaurants?.[0]; if (!r) return say("Sorry, I couldn't find anything matching that safely. Want me to suggest something else?");
    const qty = /(\d+) paneer/.exec(text) ? +/(\d+) paneer/.exec(text)![1] : /for two/.test(text) ? 2 : 1;
    return { text: "", toolCalls: [call("add_to_cart", { dish_id: r.matching_dishes[0].dish_id, quantity: qty })], usage: u };
  }
  if (tools.length === 2) return { text: "", toolCalls: [call("preview_order", {})], usage: u };
  const p = tools[2]; return say(`Preview: ${p.items?.map((i: any) => `${i.quantity}x ${i.name}`).join(", ")} from ${p.restaurant?.name}, total ₹${p.total}, ETA ${p.eta_minutes} min.${p.requires_extra_confirmation ? " This is above ₹2000, can you confirm that amount?" : ""} Shall I place the order?`);
} };
