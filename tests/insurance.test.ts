import { test } from "node:test";
import assert from "node:assert/strict";
import { itemFromFrontmatter } from "../src/items.ts";
import { byName } from "../src/places.ts";
import { insuranceCsv, insuranceNote, insuranceRooms } from "../src/insurance.ts";

const item = (name: string, fm: Record<string, unknown>) => itemFromFrontmatter(`Inv/${name}.md`, name, { tags: ["Inventory/Tech"], quantity: 1, active: true, ...fm }, "Inventory");
const ITEMS = [
  item("Laptop", { "bought price": 900, place: "Office/Desk", serial: "SN-1", photo: "[[l.jpg]]" }),
  item("Cable, USB-C", { "bought price": 5, quantity: 3, place: "[[Laptop Bag]]" }),
  item("Laptop Bag", { "bought price": 60, place: "Office" }),
  item("TV", { "bought price": 400, place: "Lounge" }),
  item("Rug", { place: "Lounge" }),
  item("Old Phone", { "bought price": 300, place: "Office", active: false }),
  item("Box 01", { tags: ["Inventory/Moving/Box"], place: "Hall" }),
  item("Mystery", {}),
];
const idx = byName(ITEMS);

test("value by room, owned only, boxes left out", () => {
  const rooms = insuranceRooms(ITEMS, idx);
  assert.deepEqual(rooms.map((r) => [r.room, r.items.length, r.value, r.unpriced]), [
    ["Office", 3, 975, 0],
    ["Lounge", 2, 400, 1],
    ["No place", 1, 0, 1],
  ]);
  const note = insuranceNote(rooms, idx, "£", "2026-12-06");
  assert.ok(note.includes("**£1,375** across 6 things in 3 places; 2 have no price"));
  assert.ok(note.includes("| [[Laptop]] | Desk | Tech |  | 1 | £900 | SN-1 | photo |"));
  assert.ok(note.includes("| [[Cable, USB-C]] | Laptop Bag |"));
  const csv = insuranceCsv(rooms, idx).split("\n");
  assert.equal(csv[1], "Office,Desk,Laptop,Tech,,,SN-1,,1,900,900,[[l.jpg]],");
  assert.equal(csv[3], 'Office,Laptop Bag,"Cable, USB-C",Tech,,,,,3,5,15,,');
});
