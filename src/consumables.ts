// Consumables: things that get used up (refills, ink, notebooks, kitchen roll). One note per kind, with
// `stock` (how many are left) marking it as one. What was spent comes from `restocks`, one line per
// purchase ("2026-12-12 · 6 · 7.20": date, how many, total paid), so using one never changes the money.
// A note with bought fields and no `restocks` counts those as its first restock. Pure, no Obsidian.

import type { Item } from "./items";

export interface Restock {
  date: string | null;
  count: number;
  /** Total paid for this restock; null when not known. */
  paid: number | null;
}

/** The consumable fields on an item. */
export interface ConsumableFields {
  stock: number | null;
  lowAt: number | null;
  unit: string | null;
  /** Link targets of what it's used in (`for`), without brackets. */
  forItems: string[];
  /** The `restocks` lines as written. */
  restocks: string[];
}

export const isConsumable = (i: Pick<Item, "stock">): boolean => i.stock !== null;

const money = (s: string): number | null => {
  const t = s.replace(/[£$€,\s]/g, "");
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null;
};

/** "2026-12-12 · 6 · 7.20", "2026-12-12, 6, £7.20" or "6" → a restock; null if there's no count. */
export function parseRestock(line: unknown): Restock | null {
  if (typeof line !== "string" && typeof line !== "number") return null;
  const parts = String(line).split(/\s*[·,|;]\s*/).map((p) => p.trim()).filter(Boolean);
  let date: string | null = null;
  if (parts[0] && /^\d{4}-\d{2}-\d{2}$/.test(parts[0])) date = parts.shift()!;
  const count = parts[0] !== undefined && /^\d+$/.test(parts[0]) ? Number(parts.shift()) : null;
  if (count === null) return null;
  const paid = parts[0] !== undefined ? money(parts[0]) : null;
  return { date, count, paid };
}

export const formatRestock = (r: Restock): string => [r.date ?? "", String(r.count), r.paid !== null ? r.paid.toFixed(2) : ""].filter(Boolean).join(" · ");

/** Its purchases, oldest first. With no `restocks`, the bought fields stand in as the first one. */
export function restocksOf(i: Pick<Item, "restocks" | "bought" | "price" | "quantity">): Restock[] {
  const list = i.restocks.map(parseRestock).filter((r): r is Restock => r !== null);
  if (list.length) return list.sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""));
  if (i.bought || i.price !== null) return [{ date: i.bought, count: i.quantity, paid: i.price !== null ? i.price * i.quantity : null }];
  return [];
}

/** What it has cost over all its restocks; null when none has a price. */
export function consumableSpent(i: Pick<Item, "restocks" | "bought" | "price" | "quantity">): number | null {
  const paid = restocksOf(i).filter((r) => r.paid !== null);
  return paid.length ? paid.reduce((s, r) => s + r.paid!, 0) : null;
}

/** The price of one, from the latest priced restock. */
export function unitPrice(i: Pick<Item, "restocks" | "bought" | "price" | "quantity">): number | null {
  const r = [...restocksOf(i)].reverse().find((x) => x.paid !== null && x.count > 0);
  return r ? r.paid! / r.count : i.price;
}

/** What's left is worth: what's left × the price of one. */
export function stockValue(i: Pick<Item, "stock" | "restocks" | "bought" | "price" | "quantity">): number | null {
  const u = unitPrice(i);
  return u === null || i.stock === null ? null : u * Math.max(0, i.stock);
}

export type LowState = "ok" | "low" | "out";
export function lowState(i: Pick<Item, "stock" | "lowAt">): LowState | null {
  if (i.stock === null) return null;
  if (i.stock <= 0) return "out";
  return i.lowAt !== null && i.stock <= i.lowAt ? "low" : "ok";
}
export const needsMore = (i: Pick<Item, "stock" | "lowAt">): boolean => {
  const s = lowState(i);
  return s === "low" || s === "out";
};

/** "4 refills left", "1 left", "used up". */
export function stockText(i: Pick<Item, "stock" | "unit">): string {
  if (i.stock === null) return "";
  if (i.stock <= 0) return "used up";
  const u = i.unit?.trim();
  return u ? `${i.stock} ${i.stock === 1 ? u : plural(u)} left` : `${i.stock} left`;
}
const plural = (u: string): string => (/(s|x|ch|sh)$/i.test(u) ? `${u}es` : /[^aeiou]y$/i.test(u) ? `${u.slice(0, -1)}ies` : `${u}s`);

/** One used: never below 0. */
export const useOne = (i: Pick<Item, "stock">): { stock: number } => ({ stock: Math.max(0, (i.stock ?? 0) - 1) });

/** More bought: the stock goes up, the purchase is recorded, and `quantity` stays the total ever bought. */
export function restockPatch(i: Pick<Item, "stock" | "restocks" | "bought" | "price" | "quantity">, r: Restock): { stock: number; restocks: string[]; quantity: number } {
  const before = restocksOf(i);
  const all = [...before, r];
  return { stock: Math.max(0, i.stock ?? 0) + r.count, restocks: all.map(formatRestock), quantity: all.reduce((s, x) => s + x.count, 0) };
}

/** Link targets match a note by its path (without .md) or by its name. */
export const targets = (target: string, path: string): boolean => {
  const t = target.replace(/\.md$/, "").trim().toLowerCase();
  const p = path.replace(/\.md$/, "").toLowerCase();
  return t === p || t === (p.split("/").pop() ?? p) || p.endsWith(`/${t}`);
};

/** The consumables that say they're for this item: a pen's refills. */
export const refillsFor = <T extends Pick<Item, "forItems" | "stock">>(items: T[], path: string): T[] => items.filter((i) => i.stock !== null && i.forItems.some((f) => targets(f, path)));
