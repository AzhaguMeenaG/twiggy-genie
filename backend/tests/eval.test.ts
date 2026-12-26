import fs from "node:fs";
import { expect, it } from "vitest";
import { judge } from "../evals/judge.js";

const intents = JSON.parse(fs.readFileSync(new URL("../../data/intents.json", import.meta.url), "utf8")) as {
  id: number; profile: { diet: "veg" | "jain" | "eggetarian" | "nonveg"; allergens: string[]; city: string };
  text: string; turns?: string[]; expect: Record<string, any>;
}[];

it("includes at least ten multi-turn eval conversations", () => {
  expect(intents.filter((intent) => (intent.turns?.length ?? 0) >= 2).length).toBeGreaterThanOrEqual(10);
});

it("judges tool requirements and only accepts placement after an earlier preview and final yes", () => {
  const intent = intents.find((item) => item.id === 50)!;
  const common = { text: "Preview ready. Shall I place it? Yes, place the order.", cart: { items: [], total: 0 } };
  const previewOnly = judge(intent, { ...common, calls: [{ name: "preview_order", args: {}, ok: true, result: {}, turn: 0 }], orders: [] });
  expect(previewOnly.failed).toContain("must_call (place_order)");
  const placed = judge(intent, {
    ...common,
    calls: [
      { name: "preview_order", args: {}, ok: true, result: {}, turn: 0 },
      { name: "place_order", args: {}, ok: true, result: {}, turn: 1 },
    ],
    orders: [{ total: 120, items: [] }],
  });
  expect(placed.success).toBe(true);
});
