import { afterAll, beforeAll, expect, it } from "vitest";
import { boot, newUser } from "./helpers.js";
import { get, run } from "../src/db/client.js";
import { addToCart } from "../src/domain/cart.js";
import { placeOrder, previewOrder, trackOrder } from "../src/domain/orders.js";
import { config } from "../src/config.js";

let base: string, close: () => void;
beforeAll(async () => { ({ base, close } = await boot()); });
afterAll(() => close());

async function readThrough(reader: ReadableStreamDefaultReader<Uint8Array>, status: string) {
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    if (text.includes(`"status":"${status}"`)) return text;
  }
  return text;
}

it("streams every delivery status to the owner and never exposes another user's order", async () => {
  const ownerToken = await newUser(base, { city: "Bengaluru" }), otherToken = await newUser(base, { city: "Bengaluru" });
  const owner = await (await fetch(`${base}/api/me`, { headers: { authorization: `Bearer ${ownerToken}` } })).json() as { id: string };
  const ownerEvents = await fetch(`${base}/api/events?token=${encodeURIComponent(ownerToken)}`);
  const otherEvents = await fetch(`${base}/api/events?token=${encodeURIComponent(otherToken)}`);
  const ownerReader = ownerEvents.body!.getReader(), otherReader = otherEvents.body!.getReader();
  const previousSpeed = config.simSecondsPerMin;
  try {
    addToCart(owner.id, "D0001", 1);
    const preview = previewOrder(owner.id);
    const order = placeOrder(owner.id, preview.confirmation_id);
    config.simSecondsPerMin = 0.001;
    const row = get("SELECT prep_min, travel_min FROM orders WHERE id=?", order.order_id)!;
    const elapsedMs = (row.prep_min + row.travel_min + 1) * config.simSecondsPerMin * 1000;
    run("UPDATE orders SET created_at=? WHERE id=?", Date.now() - elapsedMs, order.order_id);
    trackOrder(owner.id, order.order_id);
    const stream = await readThrough(ownerReader, "DELIVERED");
    const statuses = [...stream.matchAll(/data: (\{[^\n]+\})/g)].map((match) => JSON.parse(match[1]).status);
    expect(statuses).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
    const noLeak = await Promise.race([
      otherReader.read().then(({ value }) => value ? new TextDecoder().decode(value) : ""),
      new Promise<string>((resolve) => setTimeout(() => resolve(""), 100)),
    ]);
    expect(noLeak).not.toContain(order.order_id);
  } finally {
    config.simSecondsPerMin = previousSpeed;
    await ownerReader.cancel().catch(() => {});
    await otherReader.cancel().catch(() => {});
  }
});
