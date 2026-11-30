// An item is a note: its properties say what it is, what it cost, where it is and whether it's still
// owned. This module reads those properties as people actually write them ("£165", "16.99", a date,
// a [[link]]) into one shape, and works out status and money. Pure, no Obsidian imports.

import { Place, parsePlace } from "./places";

export interface Item {
  path: string;
  name: string;
  /** From the first `<prefix>/…` tag: `Inventory/Tech/Device` → ["Tech", "Device"]. Empty: none yet. */
  category: string[];
  quantity: number;
  /** Price per unit when bought. */
  price: number | null;
  bought: string | null;
  soldDate: string | null;
  soldPrice: number | null;
  /** `active: false` without a sale: given away, lost, broken. */
  active: boolean | null;
  brand: string | null;
  model: string | null;
  retailer: string | null;
  serial: string | null;
  warranty: string | null;
  comments: string | null;
  place: Place;
  placeRaw: string | null;
}

export type Status = "owned" | "sold" | "gone";

/** The properties an item note keeps, in the order a new note gets them. */
export const ITEM_KEYS = [
  "quantity", "bought date", "bought price", "sold date", "sold price", "brand", "model", "serial", "retailer",
  "receipt", "warranty until", "color", "size", "material", "place", "active", "comments",
] as const;

/** Keys that mark a note in the items folder as an item even without the tag. */
const ITEM_HINTS = ["place", "bought price", "bought date", "quantity"];

type FM = Record<string, unknown> | null | undefined;

const get = (fm: FM, key: string): unknown => {
  if (!fm) return undefined;
  if (key in fm) return fm[key];
  const k = Object.keys(fm).find((x) => x.toLowerCase() === key);
  return k === undefined ? undefined : fm[k];
};

/** "£1,299.50", "16.99", 165 → a number; anything else → null. */
export function toNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const s = v.replace(/[£$€,\s]/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}

/** A date property as YYYY-MM-DD, or null. */
export function toISO(v: unknown): string | null {
  if (v instanceof Date && !isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  if (typeof v !== "string") return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(v.trim());
  return m ? m[1] : null;
}

/** Text as it should read: a [[link]] shows its target (or its alias). */
export function plain(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) return v.map(plain).filter(Boolean).join(", ") || null;
  const s = String(v).trim();
  if (!s) return null;
  return s.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, (_, t: string) => t.split("/").pop() as string);
}

const tagsOf = (fm: FM): string[] => {
  const t = get(fm, "tags");
  const list = Array.isArray(t) ? t : typeof t === "string" ? t.split(/[,\s]+/) : [];
  return list.filter((x): x is string => typeof x === "string").map((x) => x.replace(/^#/, "").trim()).filter(Boolean);
};

export function categoryOf(fm: FM, prefix: string): string[] {
  const p = prefix.toLowerCase();
  for (const tag of tagsOf(fm)) {
    if (tag.toLowerCase().startsWith(p + "/")) return tag.slice(p.length + 1).split("/").filter(Boolean);
  }
  return [];
}

/** A note in the items folder is an item if it has the tag, or the properties items have. */
export function isItem(fm: FM, prefix: string): boolean {
  if (!fm) return false;
  const p = prefix.toLowerCase();
  if (tagsOf(fm).some((t) => t.toLowerCase() === p || t.toLowerCase().startsWith(p + "/"))) return true;
  return ITEM_HINTS.some((k) => get(fm, k) !== undefined);
}

export function itemFromFrontmatter(path: string, name: string, fm: FM, prefix: string): Item {
  const q = toNumber(get(fm, "quantity"));
  const active = get(fm, "active");
  const placeRaw = get(fm, "place");
  const raw = placeRaw === null || placeRaw === undefined ? null : String(placeRaw).trim() || null;
  return {
    path,
    name,
    category: categoryOf(fm, prefix),
    quantity: q !== null && q > 0 ? q : 1,
    price: toNumber(get(fm, "bought price")),
    bought: toISO(get(fm, "bought date")),
    soldDate: toISO(get(fm, "sold date")),
    soldPrice: toNumber(get(fm, "sold price")),
    active: active === true || active === "true" ? true : active === false || active === "false" ? false : null,
    brand: plain(get(fm, "brand")),
    model: plain(get(fm, "model")),
    retailer: plain(get(fm, "retailer")),
    serial: plain(get(fm, "serial")),
    warranty: toISO(get(fm, "warranty until")),
    comments: plain(get(fm, "comments")),
    place: parsePlace(raw),
    placeRaw: raw,
  };
}

export function statusOf(item: Item): Status {
  if (item.soldDate || item.soldPrice !== null) return "sold";
  if (item.active === false) return "gone";
  return "owned";
}

/** What was paid for all of them, or null when the price isn't known. */
export const spentOn = (item: Item): number | null => (item.price === null ? null : item.price * item.quantity);

export const categoryLabel = (item: Item): string => (item.category.length ? item.category.join(" / ") : "Uncategorised");
export const topCategory = (item: Item): string => item.category[0] ?? "Uncategorised";

/** Every word of the query somewhere in the item's name, brand, model, category, place or comments. */
export function matches(item: Item, query: string, locationLabel = ""): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [item.name, item.brand, item.model, categoryLabel(item), locationLabel, item.comments, item.serial, item.retailer]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return words.every((w) => hay.includes(w));
}

export function money(n: number, currency: string): string {
  const whole = Math.abs(n) >= 1000 || Number.isInteger(n);
  const s = Math.abs(n).toLocaleString("en-GB", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 });
  return `${n < 0 ? "−" : ""}${currency}${s}`;
}
