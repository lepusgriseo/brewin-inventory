import { test } from "node:test";
import assert from "node:assert/strict";
import { formatRestock, lowState, parseRestock, refillsFor, restockPatch, restocksOf, stockText, stockValue, unitPrice, useOne } from "../src/consumables";
import { itemFromFrontmatter, missingFields, spentOn, statusOf } from "../src/items";
import { byYear, totals } from "../src/spending";
import { insuranceRooms } from "../src/insurance";
import { byName } from "../src/places";

const item = (name: string, fm: Record<string, unknown>) => itemFromFrontmatter(`Inventory/${name}.md`, name, { tags: ["Inventory/Stationery"], ...fm }, "Inventory");

test("consumables: restock lines read as people write them", () => {
  assert.deepEqual(parseRestock("2026-12-12 · 6 · 7.20"), { date: "2026-12-12", count: 6, paid: 7.2 });
  assert.deepEqual(parseRestock("2026-12-12, 6, £7.20"), { date: "2026-12-12", count: 6, paid: 7.2 });
  assert.deepEqual(parseRestock("3"), { date: null, count: 3, paid: null });
  assert.equal(parseRestock("2026-12-12 · lots"), null);
  assert.equal(formatRestock({ date: "2026-12-12", count: 6, paid: 7.2 }), "2026-12-12 · 6 · 7.20");
  assert.equal(formatRestock({ date: null, count: 2, paid: null }), "2");
});

test("consumables: what's left, running low, used up", () => {
  const g2 = item("G2 refill", { stock: 4, "low at": 2, unit: "refill", restocks: ["2026-01-10 · 6 · 7.20", "2026-06-02 · 6 · 9.00"] });
  assert.equal(lowState(g2), "ok");
  assert.equal(stockText(g2), "4 refills left");
  assert.equal(lowState({ ...g2, stock: 2 }), "low");
  assert.equal(lowState({ ...g2, stock: 0 }), "out");
  assert.equal(stockText({ ...g2, stock: 0 }), "used up");
  assert.equal(stockText({ stock: 1, unit: "box" }), "1 box left");
  assert.equal(stockText({ stock: 3, unit: "box" }), "3 boxes left");
  assert.deepEqual(useOne({ stock: 0 }), { stock: 0 });
  assert.equal(statusOf({ ...g2, stock: 0 }), "owned");
  assert.equal(lowState(item("Pen", {})), null);
});

test("consumables: money comes from restocks, not from what's left", () => {
  const g2 = item("G2 refill", { stock: 4, restocks: ["2026-01-10 · 6 · 7.20", "2026-06-02 · 6 · 9.00"] });
  assert.equal(spentOn(g2), 16.2);
  assert.equal(spentOn({ ...g2, stock: 0 }), 16.2);
  assert.equal(unitPrice(g2), 1.5);
  assert.equal(stockValue(g2), 6);
  // No restocks: the bought fields stand in as the first.
  const old = item("Ink", { stock: 3, "bought price": 2, quantity: 5, "bought date": "2025-03-01" });
  assert.deepEqual(restocksOf(old), [{ date: "2025-03-01", count: 5, paid: 10 }]);
  assert.equal(spentOn(old), 10);
  const p = restockPatch(old, { date: "2026-12-12", count: 5, paid: 11 });
  assert.deepEqual(p, { stock: 8, restocks: ["2025-03-01 · 5 · 10.00", "2026-12-12 · 5 · 11.00"], quantity: 10 });
  // Needs no place, and its price/date can come from its restocks.
  assert.deepEqual(missingFields(g2), []);
});

test("consumables: spending by month, totals and insurance", () => {
  const g2 = item("G2 refill", { stock: 4, place: "Office", restocks: ["2026-01-10 · 6 · 7.20", "2026-06-02 · 6 · 9.00"] });
  const pen = item("Parker IM", { "bought price": 40, "bought date": "2025-11-01", place: "Office" });
  const years = byYear([g2, pen]);
  const y26 = years.find((b) => b.key === "2026")!;
  assert.equal(y26.value, 16.2);
  assert.deepEqual(y26.children?.map((c) => [c.key, c.value]), [["2026-01", 7.2], ["2026-06", 9]]);
  assert.equal(years.find((b) => b.key === "2025")!.value, 40);
  const t = totals([g2, pen]);
  assert.equal(t.spent, 56.2);
  assert.equal(t.owned, 2);
  const rooms = insuranceRooms([g2, pen], byName([g2, pen]));
  assert.equal(rooms[0].value, 46);
});

test("consumables: refills are found from their pen", () => {
  const ink = item("Quink cartridges", { stock: 5, for: "[[Parker IM]]" });
  const ink2 = item("Other ink", { stock: 1, for: ["[[Stationery/Parker IM|my pen]]"] });
  const pen = item("Parker IM", {});
  assert.deepEqual(ink.forItems, ["Parker IM"]);
  assert.deepEqual(refillsFor([ink, ink2, pen], "Inventory/Stationery/Parker IM.md").map((i) => i.name), ["Quink cartridges", "Other ink"]);
});
