// An item is a note: its properties say what it is, what it cost, where it is and whether it's still
// owned. This module reads those properties as people actually write them ("£165", "16.99", a date,
// a [[link]]) into one shape, and works out status and money. Pure, no Obsidian imports.

import { Place, parsePlace } from "./places";
import { ConsumableFields, consumableSpent, isConsumable, restocksOf } from "./consumables";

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
  /** The last day it can be sent back to the shop (`return by`). */
  returnBy: string | null;
  /** Ordered and still on its way (`arriving`, the day it's expected): set by Brewin Planner's deliveries. */
  arriving: string | null;
  comments: string | null;
  place: Place;
  placeRaw: string | null;
  /** A picture of it and its receipt: a `[[file]]` link or a web address, as written. */
  photo: string | null;
  receipt: string | null;
  /** Lent out: to whom (a [[link]] shows its name; `lentToRaw` keeps the link) and since when. */
  lentTo: string | null;
  lentToRaw: string | null;
  lentDate: string | null;
  /** For a moving box: the room it goes to in the new home (`destination`). */
  destination: string | null;
  /** A consumable's fields (consumables.ts): `stock` null means it isn't one. */
  stock: number | null;
  lowAt: number | null;
  unit: string | null;
  forItems: string[];
  restocks: string[];
}

export type Status = "owned" | "sold" | "gone" | "arriving";

/** The properties an item note keeps, in the order a new note gets them. */
export const ITEM_KEYS = [
  "quantity", "bought date", "bought price", "sold date", "sold price", "brand", "model", "serial", "retailer", "arriving",
  "photo", "receipt", "warranty until", "return by", "lent to", "lent date", "color", "size", "material", "place", "destination",
  "stock", "low at", "unit", "for", "restocks", "active", "comments",
] as const;

/** Keys that mark a note in the items folder as an item even without the tag. */
const ITEM_HINTS = ["place", "bought price", "bought date", "quantity", "stock"];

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

/**
 * A note in the items folder is an item if it has the tag, or the properties items have. In the other
 * folders Inventory also reads (`tagOnly`), only the tag counts: those notes are something else first
 * (a book, say) and the tag is what says they're also a thing you own.
 */
export function isItem(fm: FM, prefix: string, tagOnly = false): boolean {
  if (!fm) return false;
  const p = prefix.toLowerCase();
  if (tagsOf(fm).some((t) => t.toLowerCase() === p || t.toLowerCase().startsWith(p + "/"))) return true;
  return !tagOnly && ITEM_HINTS.some((k) => get(fm, k) !== undefined);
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
    returnBy: toISO(get(fm, "return by")),
    arriving: toISO(get(fm, "arriving")),
    lentTo: plain(get(fm, "lent to")),
    lentToRaw: fileRef(get(fm, "lent to")),
    lentDate: toISO(get(fm, "lent date")),
    comments: plain(get(fm, "comments")),
    place: parsePlace(raw),
    placeRaw: raw,
    destination: plain(get(fm, "destination")),
    photo: fileRef(get(fm, "photo")),
    receipt: fileRef(get(fm, "receipt")),
    ...consumableFields(fm),
  };
}

/** `stock`, `low at`, `unit`, `for` and `restocks`, read as people write them. */
function consumableFields(fm: FM): ConsumableFields {
  const n = (v: unknown) => {
    const x = toNumber(v);
    return x === null ? null : Math.max(0, Math.round(x));
  };
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === null || v === undefined || v === "" ? [] : [v]);
  return {
    stock: n(get(fm, "stock")),
    lowAt: n(get(fm, "low at")),
    unit: plain(get(fm, "unit")),
    forItems: list(get(fm, "for")).map((x) => String(x).trim().replace(/^\[\[|\]\]$/g, "").split("|")[0].trim()).filter(Boolean),
    restocks: list(get(fm, "restocks")).map((x) => String(x).trim()).filter(Boolean),
  };
}

/** A file property as written, kept whole: `[[x.jpg]]`, `![[x.jpg]]`, a path or a URL. Lists use their first. */
export function fileRef(v: unknown): string | null {
  const first: unknown = Array.isArray(v) ? (v as unknown[])[0] : v;
  if (typeof first !== "string") return null;
  const s = first.trim().replace(/^!(?=\[\[)/, "");
  return s || null;
}

/** What a file property points at: a vault link target or a web address. */
export function refTarget(ref: string): { kind: "link"; path: string } | { kind: "url"; url: string } | null {
  const s = ref.trim();
  if (/^https?:\/\//i.test(s)) return { kind: "url", url: s };
  const m = /^\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]$/.exec(s);
  const path = (m ? m[1] : s).trim();
  return path ? { kind: "link", path } : null;
}

const IMAGE = /\.(png|jpe?g|gif|webp|avif|bmp|svg|heic)$/i;
/** Whether a file property names a picture (by its extension), so the card can show it. */
export const isImageRef = (ref: string): boolean => {
  const t = refTarget(ref);
  return !!t && IMAGE.test(t.kind === "url" ? t.url.split(/[?#]/)[0] : t.path);
};

export type Missing = "price" | "place" | "category" | "bought";
export const MISSING_LABEL: Record<Missing, string> = { price: "price", place: "place", category: "category", bought: "date bought" };

/** What an item still lacks, in the order the fill-in window asks. */
export function missingFields(item: Item): Missing[] {
  const out: Missing[] = [];
  // A consumable's price and date can come from its restocks, and it needn't have a place.
  const c = isConsumable(item);
  const rs = c ? restocksOf(item) : [];
  if (item.price === null && !(c && rs.some((r) => r.paid !== null))) out.push("price");
  if (item.place.kind === "none" && !c) out.push("place");
  if (!item.category.length) out.push("category");
  if (!item.bought && !(c && rs.some((r) => r.date))) out.push("bought");
  return out;
}

export function statusOf(item: Item): Status {
  if (item.soldDate || item.soldPrice !== null) return "sold";
  if (item.active === false) return "gone";
  // Not here yet: it isn't counted among what's owned, so it isn't missing a place or insured.
  if (item.arriving) return "arriving";
  return "owned";
}

/** What was paid for all of them, or null when the price isn't known. */
export const spentOn = (item: Item): number | null => (isConsumable(item) ? consumableSpent(item) : item.price === null ? null : item.price * item.quantity);

export const categoryLabel = (item: Item): string => (item.category.length ? item.category.join(" / ") : "Uncategorised");
export const topCategory = (item: Item): string => item.category[0] ?? "Uncategorised";

/** Every word of the query somewhere in the item's name, brand, model, category, place or comments. */
export function matches(item: Item, query: string, locationLabel = ""): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [item.name, item.lentTo, item.brand, item.model, categoryLabel(item), locationLabel, item.comments, item.serial, item.retailer]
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
