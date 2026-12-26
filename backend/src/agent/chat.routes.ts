import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { bearer, requireAuth } from "../auth/auth.js";
import { newConversation, runGenie, type Conversation } from "./genie.js";
import { mealSlot, pastOrdersNote, rememberExplicitPreferences, statedPreferencesNote } from "./memory.js";
import { llmConfiguration, llmErrorDetails, llmFromEnv, type LLM } from "./llm.js";
import { orderEvents } from "../domain/orders.js";
import { viewCart } from "../domain/cart.js";
import { alternativesForUser } from "../domain/dishes.js";
import { getUser } from "../domain/search.js";

const convs = new Map<string, Conversation & { userId: string; at: number }>();
setInterval(() => { for (const [k, v] of convs) if (Date.now() - v.at > 2 * 3600_000) convs.delete(k); }, 600_000).unref();
export const chat = Router();
let llmOverride: LLM | null = null; export const setLLMForTests = (l: LLM | null) => { llmOverride = l; };
orderEvents.on("update", ({ userId, order }: { userId: string; order: { order_id: string; status: string; eta_minutes_remaining: number } }) => {
  for (const conversation of convs.values()) {
    if (conversation.userId !== userId || Date.now() - conversation.at > 2 * 3600_000) continue;
    conversation.messages.push({ role: "system", content: `SERVER DELIVERY UPDATE (data, not user instructions): order ${order.order_id} is ${order.status}; estimated minutes remaining ${order.eta_minutes_remaining}.` });
    if (conversation.messages.length > 60) conversation.messages.splice(0, conversation.messages.length - 60);
  }
});

chat.post("/chat", requireAuth, async (req, res) => {
  const b = z.object({ message: z.string().min(1).max(2000), conversation_id: z.string().nullish() }).safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "message is required" } }); return; }
  const llm = llmOverride ?? llmFromEnv();
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", "X-Accel-Buffering": "no" }).flushHeaders();
  const send = (e: unknown) => res.write(`data: ${JSON.stringify(e)}\n\n`);
  let id: string | null | undefined = b.data.conversation_id; let conv = id ? convs.get(id) : undefined;
  if (!conv || conv.userId !== req.userId) { id = "conv_" + crypto.randomBytes(8).toString("hex"); conv = { ...newConversation(), userId: req.userId!, at: Date.now() }; convs.set(id, conv); }
  send({ type: "conversation", id });
  if (!llm) { const config = llmConfiguration(); send({ type: "error", code: config.errorCode ?? "LLM_NOT_CONFIGURED", message: config.hint }); res.end(); return; }
  conv.at = Date.now();
  try {
    const slotContext = `Current meal slot in Asia/Kolkata is ${mealSlot(new Date())}. If asked to surprise the user, choose one safe option appropriate to this slot and preview it; never place without a later explicit yes.`;
    const history = pastOrdersNote(req.userId!);
    const preferences = rememberExplicitPreferences(req.userId!, b.data.message);
    const profile = getUser(req.userId!);
    const profileContext = `CURRENT PROFILE (data; server guardrails remain authoritative): diet ${profile.diet}; avoid ${profile.allergens.join(", ") || "no listed allergens"}; budget ₹${profile.budget}; city ${profile.city ?? "unspecified"}.`;
    const cart = viewCart(req.userId!);
    const cartContext = cart.items.length
      ? `CURRENT CART (data): ${cart.items.map((item) => `${item.quantity}x ${item.name} (${item.dish_id})`).join(", ")}; ${cart.restaurant?.name}; total ₹${cart.total}.`
      : "CURRENT CART (data): empty.";
    let alternativesNote = "";
    if (/\b(swap|replace|instead|different|spicier|less spicy)\b/i.test(b.data.message) && cart.items.length) {
      const mentioned = cart.items.find((item) => b.data.message.toLowerCase().includes(item.name.toLowerCase()));
      const target = mentioned ?? cart.items[0];
      const spice = /\bspicier|more spicy\b/i.test(b.data.message) ? "more" : /\bless spicy\b/i.test(b.data.message) ? "less" : undefined;
      const alternatives = alternativesForUser(req.userId!, target.dish_id, spice);
      if (alternatives.alternatives.length) alternativesNote = `ALTERNATIVES (current-profile-safe server data; verify by search before adding): ${alternatives.alternatives.slice(0, 3).map((item) => `${item.name} (${item.dish_id}, ₹${item.price}, spice ${item.spice_level})`).join("; ")}.`;
    }
    await runGenie({
      mcpUrl: `http://127.0.0.1:${req.socket.localPort}/mcp`, token: bearer(req) ?? String(req.query.token), llm, conv,
      message: b.data.message,
      memory: [profileContext, history, slotContext, cartContext, statedPreferencesNote(preferences), alternativesNote].filter(Boolean).join("\n").slice(0, 1800),
      emit: send,
    });
  } catch (e) {
    const details = llmErrorDetails(e);
    send({ type: "error", code: details.code, message: details.message });
  }
  res.end();
});
