import { test } from "node:test";
import assert from "node:assert/strict";
import { itemFromFrontmatter } from "../src/items.ts";
import { addDays, deadlineText, reminderTask, upcoming } from "../src/deadlines.ts";

const item = (name: string, fm: Record<string, unknown>) => itemFromFrontmatter(`Inv/${name}.md`, name, { tags: ["Inventory"], quantity: 1, active: true, ...fm }, "Inventory");
const ITEMS = [
  item("Kettle", { "return by": "2026-12-10", "warranty until": "2028-12-01" }),
  item("Headphones", { "warranty until": "2027-01-02" }),
  item("Old Lamp", { "return by": "2026-12-08", active: false }),
  item("Toaster", { "return by": "2026-12-01" }),
];

test("what's coming up, soonest first, owned only", () => {
  const up = upcoming(ITEMS, "2026-12-06", 60);
  assert.deepEqual(up.map((d) => [d.item.name, d.kind, d.days]), [["Kettle", "return", 4], ["Headphones", "warranty", 27]]);
  assert.equal(deadlineText(up[0]), "Return Kettle within 4 days");
  assert.equal(deadlineText({ ...up[1], days: 1 }), "Warranty on Headphones ends tomorrow");
});

test("reminder tasks: a few days ahead, never in the past", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.deepEqual(reminderTask("Kettle", "return", "2026-12-20", "2026-12-06"), {
    title: "Return Kettle by 2026-12-20, or keep it",
    scheduled: "2026-12-17",
    due: "2026-12-20",
    body: "From [[Kettle]] in Brewin Inventory.",
  });
  assert.equal(reminderTask("Kettle", "warranty", "2026-12-20", "2026-12-06").scheduled, "2026-12-06");
});
