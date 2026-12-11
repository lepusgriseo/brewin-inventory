import { test } from "node:test";
import assert from "node:assert/strict";
import { itemFromFrontmatter } from "../src/items.ts";
import { borrowers, howLong, lentOut, lentText } from "../src/lending.ts";

const item = (name: string, fm: Record<string, unknown>) => itemFromFrontmatter(`Inv/${name}.md`, name, { tags: ["Inventory"], quantity: 1, active: true, ...fm }, "Inventory");
const ITEMS = [
  item("Drill", { "lent to": "[[People/Sam Rivers]]", "lent date": "2026-10-01" }),
  item("Tent", { "lent to": "Alex", "lent date": "2026-12-04" }),
  item("Ladder", { "lent to": "Alex" }),
  item("Old Saw", { "lent to": "Jo", "lent date": "2025-01-01", active: false }),
  item("Kettle", {}),
];

test("what's out, longest gone first", () => {
  assert.deepEqual(lentOut(ITEMS).map((i) => i.name), ["Drill", "Tent", "Ladder"]);
  assert.equal(lentText(ITEMS[0], "2026-12-06"), "Lent to Sam Rivers, 2 months ago");
  assert.equal(lentText(ITEMS[2], "2026-12-06"), "Lent to Alex");
  assert.deepEqual(borrowers(ITEMS), ["Alex", "[[People/Sam Rivers]]", "Jo"]);
  assert.equal(howLong("2026-12-06", "2026-12-06"), "today");
  assert.equal(howLong("2024-01-01", "2026-12-06"), "2 years");
  assert.equal(howLong("2026-08-01", "2026-12-06"), "4 months");
});
