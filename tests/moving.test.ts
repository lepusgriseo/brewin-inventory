import { test } from "node:test";
import assert from "node:assert/strict";
import { itemFromFrontmatter } from "../src/items.ts";
import { byName } from "../src/places.ts";
import { boxes, destinationChoices, isBox, labelsNote, nextBoxName, unpacked } from "../src/moving.ts";

const item = (name: string, fm: Record<string, unknown>) => itemFromFrontmatter(`Inv/${name}.md`, name, { quantity: 1, active: true, ...fm }, "Inventory");
const ITEMS = [
  item("Box 01", { tags: ["Inventory/Moving/Box"], destination: "Kitchen", place: "Hall" }),
  item("Box 02", { tags: ["Inventory/Moving/Box"] }),
  item("Box 9", { tags: ["Inventory/Moving/Box"], active: false, destination: "Office" }),
  item("Kettle", { tags: ["Inventory/Kitchen"], place: "[[Box 01]]" }),
  item("Mugs", { tags: ["Inventory/Kitchen"], quantity: 6, place: "[[Box 01]]" }),
  item("Lamp", { tags: ["Inventory/Furniture"], place: "Lounge" }),
  item("Charger", { tags: ["Inventory/Tech"], place: "[[Pouch]]" }),
  item("Pouch", { tags: ["Inventory/Bag"], place: "[[Box 02]]" }),
];

test("boxes, what's in them, and what's left to pack", () => {
  assert.ok(isBox(ITEMS[0]) && !isBox(ITEMS[3]));
  const rows = boxes(ITEMS);
  assert.deepEqual(rows.map((r) => [r.box.name, r.destination, r.contents.map((c) => c.name), r.open]), [
    ["Box 01", "Kitchen", ["Kettle", "Mugs"], true],
    ["Box 02", null, ["Pouch"], true],
    ["Box 9", "Office", [], false],
  ]);
  // The charger is in a pouch in a box: packed. The lamp isn't.
  assert.deepEqual(unpacked(ITEMS, byName(ITEMS)).map((i) => i.name), ["Lamp"]);
  assert.equal(nextBoxName(ITEMS), "Box 10");
  assert.deepEqual(destinationChoices(ITEMS), ["Kitchen", "Office", "Hall", "Lounge"]);
});

test("labels: a page per open box, room and contents", () => {
  const note = labelsNote(boxes(ITEMS));
  assert.ok(note.includes("# Box 01\n\n## → Kitchen"));
  assert.ok(note.includes("- Mugs ×6"));
  assert.ok(note.includes("## → Room not decided"));
  assert.ok(!note.includes("Box 9"));
  assert.equal((note.match(/page-break-after/g) ?? []).length, 1);
  assert.ok(!/Inventory/.test(note), "never tagged as an item");
});
