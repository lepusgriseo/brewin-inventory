// What Brewin Planner's deliveries do to an item: one on its way is made with `arriving`, and when it's
// delivered that goes, the bought date is the delivery day unless it has one, and the last day to send it
// back is counted from the delivery day. Pure, no Obsidian imports.

import { Item } from "./items";
import { addDays } from "./deadlines";
import type { ItemPatch } from "./store";

/** What changes on an item when it's delivered. `returnDays` null: return dates are switched off. */
export function deliveredPatch(item: Pick<Item, "bought" | "returnBy">, date: string, returnDays: number | null): ItemPatch {
  const patch: ItemPatch = { arriving: null };
  if (!item.bought) patch.bought = date;
  if (returnDays !== null && returnDays > 0 && !item.returnBy) patch.returnBy = addDays(date, returnDays);
  return patch;
}

/** A new item ordered for delivery. Prices are pounds, as Inventory keeps them. */
export interface Ordered {
  name: string;
  retailer?: string | null;
  price?: number | null;
  /** "Tech / Device" or ["Tech", "Device"]. */
  category?: string | string[] | null;
  /** The day it's expected. */
  arriving: string;
  /** The day it was ordered: the bought date until it's delivered. */
  ordered?: string | null;
}
export function orderedPatch(o: Ordered): ItemPatch {
  const cat = Array.isArray(o.category) ? o.category : (o.category ?? "").split("/");
  return {
    name: o.name.trim(),
    category: cat.map((c) => c.trim()).filter(Boolean),
    retailer: o.retailer?.trim() || null,
    price: typeof o.price === "number" && Number.isFinite(o.price) ? o.price : null,
    bought: o.ordered ?? null,
    arriving: o.arriving,
  };
}
