import { test } from "node:test";
import assert from "node:assert/strict";
import { Item, categoryOf, isItem, itemFromFrontmatter, matches, money, plain, spentOn, statusOf, toISO, toNumber } from "../src/items.ts";
import { byName, formatPlace, locate, locationLabel, movedPlace, parsePlace, placePaths, placeTree } from "../src/places.ts";
import { byCategory, byPlace, byYear, sales, totals } from "../src/spending.ts";

// An invented household.
const fm = (o: Record<string, unknown>) => ({ quantity: 1, active: true, ...o });
const ITEMS: Item[] = [
  ["Office/Hiking Rucksack", fm({ tags: ["Inventory/Bag"], "bought price": 120, "bought date": "2022-03-14", brand: "[[Alpenwise]]", place: "Office" })],
  ["Office/Charging Cable", fm({ tags: ["Inventory/Tech/Cable"], "bought price": "£9.99", quantity: 3, "bought date": "2024-01-05", place: "[[Hiking Rucksack]]" })],
  ["Tech/E-reader", fm({ tags: ["Inventory/Tech/Device"], "bought price": "89.00", "bought date": "2024-01-20", place: "Bedroom / Bedside drawer" })],
  ["Clothes/Wool Coat", fm({ tags: ["Inventory/Clothing/Coat"], "bought price": 210, "bought date": "2021-11-02", place: "Bedroom > Wardrobe" })],
  ["Clothes/Rain Jacket", fm({ tags: ["Inventory/Clothing/Jacket"], place: "Bedroom/Wardrobe" })],
  ["Bikes/Road Bike", fm({ tags: ["Inventory/Bicycle"], "bought price": 1400, "bought date": "2022-06-30", place: "Garage" })],
  ["Bikes/Old Helmet", fm({ tags: ["Inventory/Bicycle"], "bought price": 60, "bought date": "2021-04-01", "sold date": "2025-05-02", "sold price": 25, place: "Garage" })],
  ["Misc/Desk Fan", fm({ tags: ["Inventory"], active: false, "bought price": 35 })],
  ["Misc/Mystery Box", fm({ tags: ["Inventory"] })],
].map(([p, f]) => itemFromFrontmatter(`Inv/${p}.md`, (p as string).split("/").pop()!, f as Record<string, unknown>, "Inventory"));
const idx = byName(ITEMS);
const get = (n: string) => ITEMS.find((i) => i.name === n)!;

test("reading properties as people write them", () => {
  assert.equal(toNumber("£1,299.50"), 1299.5);
  assert.equal(toNumber("16.99"), 16.99);
  assert.equal(toNumber(165), 165);
  assert.equal(toNumber("about 20"), null);
  assert.equal(toISO("2021-12-01"), "2021-12-01");
  assert.equal(toISO(new Date("2024-02-03T00:00:00Z")), "2024-02-03");
  assert.equal(toISO("soon"), null);
  assert.equal(plain("[[Peak Design]]"), "Peak Design");
  assert.equal(plain("[[Brands/Peak Design|PD]]"), "PD");
  assert.deepEqual(categoryOf({ tags: ["Book", "#Inventory/Tech/Device"] }, "Inventory"), ["Tech", "Device"]);
  assert.deepEqual(categoryOf({ tags: "Inventory" }, "Inventory"), []);
  assert.ok(isItem({ tags: ["inventory/bag"] }, "Inventory"));
  assert.ok(isItem({ place: null }, "Inventory")); // an untagged note with item properties
  assert.ok(!isItem({ tags: ["MOC"], cssclasses: ["hub"] }, "Inventory"));
  const c = get("Charging Cable");
  assert.equal(c.quantity, 3);
  assert.equal(spentOn(c), 29.97);
  assert.equal(get("Hiking Rucksack").brand, "Alpenwise");
  assert.equal(money(8894.66, "£"), "£8,895");
  assert.equal(money(29.97, "£"), "£29.97");
  assert.equal(money(-35, "£"), "−£35");
});

test("status: sold beats gone; active:false without a sale is gone", () => {
  assert.equal(statusOf(get("Old Helmet")), "sold");
  assert.equal(statusOf(get("Desk Fan")), "gone");
  assert.equal(statusOf(get("Road Bike")), "owned");
});

test("places: paths in any separator, items inside items, and the rooms they end up in", () => {
  assert.deepEqual(parsePlace("Bedroom > Wardrobe"), { kind: "path", segments: ["Bedroom", "Wardrobe"] });
  assert.deepEqual(parsePlace("[[Hiking Rucksack]]"), { kind: "inside", item: "Hiking Rucksack" });
  assert.deepEqual(parsePlace(""), { kind: "none" });
  assert.equal(formatPlace(parsePlace("Bedroom / Wardrobe")), "Bedroom/Wardrobe");
  const loc = locate(get("Charging Cable"), idx);
  assert.deepEqual(loc, { places: ["Office"], containers: ["Hiking Rucksack"] });
  assert.equal(locationLabel(loc), "Office › Hiking Rucksack");
  // A link to something that isn't an item reads as a place; a loop stops.
  const odd = itemFromFrontmatter("x.md", "SD card", { place: "[[Phone]]" }, "Inventory");
  assert.deepEqual(locate(odd, idx), { places: ["Phone"], containers: [] });
  const a = itemFromFrontmatter("a.md", "Box A", { place: "[[Box B]]" }, "Inventory");
  const b = itemFromFrontmatter("b.md", "Box B", { place: "[[Box A]]" }, "Inventory");
  const loop = byName([a, b]);
  assert.doesNotThrow(() => locate(a, loop));
});

test("the places tree: rooms, places in them, containers, counts and values", () => {
  const owned = ITEMS.filter((i) => statusOf(i) === "owned");
  const { roots, nowhere } = placeTree(owned, idx);
  assert.deepEqual(roots.map((r) => r.name), ["Bedroom", "Garage", "Office"]);
  const bedroom = roots[0];
  assert.deepEqual(bedroom.children.map((c) => c.name), ["Bedside drawer", "Wardrobe"]);
  assert.equal(bedroom.count, 3);
  assert.equal(bedroom.value, 89 + 210);
  const office = roots[2];
  assert.equal(office.items[0].name, "Hiking Rucksack");
  assert.equal(office.children[0].name, "Hiking Rucksack");
  assert.equal(office.children[0].container?.name, "Hiking Rucksack");
  assert.equal(office.count, 2);
  assert.deepEqual(nowhere.map((i) => i.name), ["Mystery Box"]);
  assert.deepEqual(placePaths(ITEMS), ["Bedroom", "Bedroom/Bedside drawer", "Bedroom/Wardrobe", "Garage", "Office"]);
});

test("moving a place moves everything in it", () => {
  const moved = movedPlace(parsePlace("Wardrobe/Top shelf"), ["wardrobe"], ["Bedroom", "Wardrobe"]);
  assert.deepEqual(moved, { kind: "path", segments: ["Bedroom", "Wardrobe", "Top shelf"] });
  assert.equal(movedPlace(parsePlace("Garage"), ["Wardrobe"], ["Bedroom"]), null);
  assert.equal(movedPlace(parsePlace("[[Hiking Rucksack]]"), ["Office"], ["Study"]), null);
});

test("spending: totals, by category, by place, by year, and sales", () => {
  const t = totals(ITEMS);
  assert.equal(t.spent, 120 + 29.97 + 89 + 210 + 1400 + 60 + 35);
  assert.equal(t.gotBack, 25);
  assert.equal(Math.round(t.net * 100) / 100, Math.round((t.spent - 25) * 100) / 100);
  assert.deepEqual([t.owned, t.sold, t.gone], [7, 1, 1]);
  assert.deepEqual([t.noPrice, t.noPlace, t.noDate], [2, 1, 2]);

  const cats = byCategory(ITEMS);
  assert.equal(cats[0].label, "Bicycle");
  const clothing = cats.find((c) => c.label === "Clothing")!;
  assert.deepEqual(clothing.children?.map((c) => c.label).sort(), ["Coat", "Jacket"]);
  assert.equal(clothing.unpriced, 1);

  const places = byPlace(ITEMS, idx);
  assert.deepEqual(places.map((p) => [p.label, p.count]), [["Garage", 1], ["Bedroom", 3], ["Office", 2], ["No place", 1]]);

  const years = byYear(ITEMS);
  assert.deepEqual(years.map((y) => y.key), ["2024", "2022", "2021", "undated"]);
  assert.deepEqual(years[0].children?.map((m) => m.label), ["Jan"]);
  assert.deepEqual(years[1].children?.map((m) => m.label), ["Mar", "Jun"]);

  const s = sales(ITEMS);
  assert.equal(s.length, 1);
  assert.deepEqual([s[0].paid, s[0].gotBack, s[0].net], [60, 25, 35]);
});

test("search matches every word anywhere: name, brand, category, place", () => {
  const cable = get("Charging Cable");
  assert.ok(matches(cable, "cable office", "Office › Hiking Rucksack"));
  assert.ok(matches(cable, "TECH", ""));
  assert.ok(!matches(cable, "cable garage", "Office"));
  assert.ok(matches(get("Hiking Rucksack"), "alpen"));
});

test("a new note's properties are written the way the vault writes them", async () => {
  const { yaml } = await import("../src/yaml.ts");
  const out = yaml({
    up: "[[Gear]]",
    created: "2026-01-05",
    tags: ["Inventory/Outdoor/Lighting"],
    quantity: 2,
    "bought price": 24.5,
    "sold date": null,
    brand: "Acme Lights",
    model: "2000",
    place: "Garage/Shelf",
    active: true,
    comments: "yes",
    serial: "AB:12",
  });
  assert.equal(
    out,
    [
      'up: "[[Gear]]"',
      "created: 2026-01-05",
      "tags:",
      "  - Inventory/Outdoor/Lighting",
      "quantity: 2",
      "bought price: 24.5",
      "sold date:",
      "brand: Acme Lights",
      'model: "2000"',
      "place: Garage/Shelf",
      "active: true",
      'comments: "yes"',
      'serial: "AB:12"',
      "",
    ].join("\n"),
  );
  assert.equal(yaml({ tags: [] }), "tags:\n");
});

test("photo and receipt references", async () => {
  const { fileRef, refTarget, isImageRef } = await import("../src/items.ts");
  assert.equal(fileRef("![[Kettle.jpg]]"), "[[Kettle.jpg]]");
  assert.equal(fileRef(["[[a.png]]", "[[b.png]]"]), "[[a.png]]");
  assert.equal(fileRef(""), null);
  assert.deepEqual(refTarget("[[Receipts/Kettle receipt.pdf|receipt]]"), { kind: "link", path: "Receipts/Kettle receipt.pdf" });
  assert.deepEqual(refTarget("https://example.com/r.png?x=1"), { kind: "url", url: "https://example.com/r.png?x=1" });
  assert.ok(isImageRef("[[Kettle.JPG]]") && isImageRef("https://example.com/r.png?x=1"));
  assert.ok(!isImageRef("[[Kettle receipt.pdf]]"));
  const it = itemFromFrontmatter("Inv/K.md", "K", { tags: ["Inventory"], photo: "[[K.jpg]]", receipt: null }, "Inventory");
  assert.equal(it.photo, "[[K.jpg]]");
  assert.equal(it.receipt, null);
});

test("in the other folders only the tag makes an item", () => {
  assert.ok(isItem({ tags: ["Book", "Inventory/Books"], place: "Lounge" }, "Inventory", true));
  assert.ok(!isItem({ tags: ["Book"], place: "Lounge", "bought price": 9 }, "Inventory", true));
  assert.ok(isItem({ tags: ["Book"], place: "Lounge" }, "Inventory"));
});
