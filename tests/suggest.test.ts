import { test } from "node:test";
import assert from "node:assert/strict";
import { itemFromFrontmatter } from "../src/items.ts";
import { categorySuggester, words } from "../src/suggest.ts";

const item = (name: string, tag: string, brand?: string) =>
  itemFromFrontmatter(`Inv/${name}.md`, name, { tags: [tag], quantity: 1, active: true, ...(brand ? { brand } : {}) }, "Inventory");
const ITEMS = [
  item("Road Bike Helmet", "Inventory/Bicycle", "Kask"),
  item("Bike Pump", "Inventory/Bicycle"),
  item("Road Shoes", "Inventory/Bicycle/Clothing"),
  item("Wool Jumper", "Inventory/Clothing/Knitwear"),
  item("Merino Wool Socks", "Inventory/Clothing/Socks"),
  item("USB-C Cable", "Inventory/Tech/Cable", "Anker"),
  item("Power Bank", "Inventory/Tech/Device", "Anker"),
  item("Unfiled thing", "Inventory"),
];

test("words: lowercase, accents gone, short words, numbers and fillers out", () => {
  assert.deepEqual(words("Café Pro 2 USB-C Cable, Black"), ["cafe", "usb", "cable"]);
});

test("guesses from the vault's own categories", () => {
  const s = categorySuggester(ITEMS);
  assert.deepEqual(s("Bike Lights"), ["Bicycle"]);
  assert.deepEqual(s("Wool Scarf"), ["Clothing/Knitwear", "Clothing/Socks"]);
  assert.deepEqual(s("Wool Jumper, Navy"), ["Clothing/Knitwear"]);
  // The brand outweighs the words; Anker's two categories come out level.
  assert.deepEqual(s("Charger", "Anker"), ["Tech/Cable", "Tech/Device"]);
  assert.deepEqual(s("Lightning Cable"), ["Tech/Cable"]);
  assert.deepEqual(s("Toaster"), []);
});
