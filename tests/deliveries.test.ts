import { test } from "node:test";
import assert from "node:assert/strict";
import { deliveredPatch, orderedPatch } from "../src/deliveries";
import { itemFromFrontmatter, statusOf } from "../src/items";

test("deliveries: on its way isn't owned yet; delivered sets bought and return by once", () => {
  const it = itemFromFrontmatter("Inventory/Kettle.md", "Kettle", { tags: ["Inventory/Kitchen"], arriving: "2026-12-14", "bought price": 30 }, "Inventory");
  assert.equal(it.arriving, "2026-12-14");
  assert.equal(statusOf(it), "arriving");
  assert.equal(statusOf({ ...it, soldDate: "2026-12-20" }), "sold");
  assert.deepEqual(deliveredPatch({ bought: null, returnBy: null }, "2026-12-14", 14), { arriving: null, bought: "2026-12-14", returnBy: "2026-12-28" });
  assert.deepEqual(deliveredPatch({ bought: "2026-12-10", returnBy: "2027-01-05" }, "2026-12-14", 14), { arriving: null });
  assert.deepEqual(deliveredPatch({ bought: "2026-12-10", returnBy: null }, "2026-12-14", null), { arriving: null });
  assert.deepEqual(orderedPatch({ name: " Kettle ", category: "Kitchen / Small appliances", price: 29.99, arriving: "2026-12-14", ordered: "2026-12-12" }), {
    name: "Kettle", category: ["Kitchen", "Small appliances"], retailer: null, price: 29.99, bought: "2026-12-12", arriving: "2026-12-14",
  });
});
