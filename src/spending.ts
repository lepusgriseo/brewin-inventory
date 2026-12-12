// What the money says: totals, and where it went by category, by place and over time, plus what came
// back from selling. Pure.

import { Item, missingFields, spentOn, statusOf, topCategory } from "./items";
import { isConsumable, restocksOf } from "./consumables";
import { locate } from "./places";

export interface Totals {
  /** Paid for everything ever recorded. */
  spent: number;
  /** Paid for what's still owned. */
  ownedSpent: number;
  /** Got back from sales. */
  gotBack: number;
  /** spent − gotBack. */
  net: number;
  owned: number;
  sold: number;
  gone: number;
  /** Ordered, on its way. */
  arriving: number;
  /** Owned items still missing a price, a place or a bought date. */
  noPrice: number;
  noPlace: number;
  noDate: number;
}

export function totals(items: Item[]): Totals {
  const t: Totals = { spent: 0, ownedSpent: 0, gotBack: 0, net: 0, owned: 0, sold: 0, gone: 0, arriving: 0, noPrice: 0, noPlace: 0, noDate: 0 };
  for (const i of items) {
    const s = spentOn(i) ?? 0;
    const st = statusOf(i);
    t.spent += s;
    t[st] += 1;
    if (st === "owned") {
      t.ownedSpent += s;
      const miss = missingFields(i);
      if (miss.includes("price")) t.noPrice++;
      if (miss.includes("place")) t.noPlace++;
      if (miss.includes("bought")) t.noDate++;
    }
    if (i.soldPrice !== null) t.gotBack += i.soldPrice * (st === "sold" ? 1 : 0);
  }
  t.net = t.spent - t.gotBack;
  return t;
}

export interface Bar {
  key: string;
  label: string;
  value: number;
  count: number;
  /** How many of them have no price, so a total that looks low can say why. */
  unpriced: number;
  children?: Bar[];
}

function group(items: Item[], keyOf: (i: Item) => string, childKey?: (i: Item) => string | null): Bar[] {
  const map = new Map<string, { items: Item[] }>();
  for (const i of items) {
    const k = keyOf(i);
    if (!map.has(k)) map.set(k, { items: [] });
    map.get(k)!.items.push(i);
  }
  const bars: Bar[] = [];
  for (const [k, g] of map) {
    const bar: Bar = {
      key: k,
      label: k,
      value: g.items.reduce((s, i) => s + (spentOn(i) ?? 0), 0),
      count: g.items.length,
      unpriced: g.items.filter((i) => i.price === null).length,
    };
    if (childKey) {
      const kids = g.items.filter((i) => childKey(i) !== null);
      if (kids.length && new Set(kids.map((i) => childKey(i))).size > 1) bar.children = group(g.items, (i) => childKey(i) ?? "Other");
    }
    bars.push(bar);
  }
  return bars.sort((a, b) => b.value - a.value || b.count - a.count || a.label.localeCompare(b.label));
}

/** By top category, each with its subcategories. */
export const byCategory = (items: Item[]): Bar[] => group(items, topCategory, (i) => i.category[1] ?? null);

/** By room (the first place on the way out), owned items only: what's in each room now. */
export function byPlace(items: Item[], index: Map<string, Item>): Bar[] {
  const owned = items.filter((i) => statusOf(i) === "owned");
  return group(owned, (i) => locate(i, index).places[0] ?? "No place");
}

/**
 * A consumable as its purchases: one row per restock, each in its own month, so a year of refills
 * shows when the money went. Everything else stays as it is.
 */
export function purchaseRows(items: Item[]): Item[] {
  const out: Item[] = [];
  for (const i of items) {
    if (!isConsumable(i)) {
      out.push(i);
      continue;
    }
    const rs = restocksOf(i);
    if (!rs.length) out.push(i);
    for (const r of rs) out.push({ ...i, stock: null, restocks: [], bought: r.date, quantity: 1, price: r.paid });
  }
  return out;
}

/** By the year it was bought, each with its months; undated items in one bar at the end. */
export function byYear(all: Item[]): Bar[] {
  const items = purchaseRows(all);
  const dated = items.filter((i) => i.bought);
  const bars = group(dated, (i) => i.bought!.slice(0, 4), (i) => i.bought!.slice(0, 7));
  bars.sort((a, b) => b.key.localeCompare(a.key));
  for (const b of bars) {
    b.children?.sort((x, y) => x.key.localeCompare(y.key));
    for (const c of b.children ?? []) c.label = new Date(`${c.key}-01T00:00:00`).toLocaleString("en-GB", { month: "short" });
  }
  // A single month in a year still deserves its month shown.
  for (const b of bars) {
    if (!b.children) {
      const ms = new Set(items.filter((i) => i.bought?.startsWith(b.key)).map((i) => i.bought!.slice(0, 7)));
      if (ms.size === 1) {
        const m = [...ms][0];
        b.children = [{ key: m, label: new Date(`${m}-01T00:00:00`).toLocaleString("en-GB", { month: "short" }), value: b.value, count: b.count, unpriced: b.unpriced }];
      }
    }
  }
  const undated = items.filter((i) => !i.bought);
  if (undated.length) {
    bars.push({ key: "undated", label: "No date", value: undated.reduce((s, i) => s + (spentOn(i) ?? 0), 0), count: undated.length, unpriced: undated.filter((i) => i.price === null).length });
  }
  return bars;
}

export interface Sale {
  item: Item;
  paid: number | null;
  gotBack: number | null;
  /** What it cost in the end: paid − got back. */
  net: number | null;
}

export function sales(items: Item[]): Sale[] {
  return items
    .filter((i) => statusOf(i) === "sold")
    .map((i) => {
      const paid = spentOn(i);
      const gotBack = i.soldPrice;
      return { item: i, paid, gotBack, net: paid !== null && gotBack !== null ? paid - gotBack : null };
    })
    .sort((a, b) => (b.item.soldDate ?? "").localeCompare(a.item.soldDate ?? "") || a.item.name.localeCompare(b.item.name));
}
