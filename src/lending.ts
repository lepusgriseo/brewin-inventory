// Lending: `lent to` (a name or a [[person]] link) and `lent date` on an item that's still yours.
// What's out, longest first, and how long each has been gone. Pure.

import { Item, statusOf } from "./items";
import { daysBetween } from "./deadlines";

export const isLent = (i: Item): boolean => !!i.lentTo && statusOf(i) === "owned";

/** Everything lent out, longest gone first (no date last). */
export function lentOut(items: Item[]): Item[] {
  return items.filter(isLent).sort((a, b) => (a.lentDate ?? "9999").localeCompare(b.lentDate ?? "9999") || a.name.localeCompare(b.name));
}

/** "today", "3 days", "2 weeks", "4 months", "1 year". */
export function howLong(since: string, today: string): string {
  const d = Math.max(0, daysBetween(since, today));
  if (d === 0) return "today";
  if (d < 14) return `${d} day${d === 1 ? "" : "s"}`;
  if (d < 60) return `${Math.floor(d / 7)} weeks`;
  if (d < 730) return `${Math.floor(d / 30.44)} months`;
  return `${Math.floor(d / 365.25)} years`;
}

export function lentText(i: Item, today: string): string {
  if (!i.lentTo) return "";
  return `Lent to ${i.lentTo}${i.lentDate ? `, ${howLong(i.lentDate, today) === "today" ? "today" : `${howLong(i.lentDate, today)} ago`}` : ""}`;
}

/** People things have been lent to before, most recent first, for picking. */
export function borrowers(items: Item[]): string[] {
  const seen = new Map<string, { name: string; date: string }>();
  for (const i of items) {
    if (!i.lentToRaw) continue;
    const k = i.lentToRaw.toLowerCase();
    const date = i.lentDate ?? "";
    if (!seen.has(k) || seen.get(k)!.date < date) seen.set(k, { name: i.lentToRaw, date });
  }
  return [...seen.values()].sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name)).map((x) => x.name);
}
