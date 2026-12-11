// Return and warranty dates: what's coming up, and the reminder each date gets as a Brewin Planner
// task (shown a few days ahead, due on the day). Pure.

import { Item, statusOf } from "./items";

export type DeadlineKind = "return" | "warranty";

export interface Deadline {
  item: Item;
  kind: DeadlineKind;
  date: string;
  /** Days from today; negative once it's passed. */
  days: number;
}

/** Days before the date the reminder shows up in the Planner. */
export const LEAD: Record<DeadlineKind, number> = { return: 3, warranty: 30 };

const dayNumber = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000;
export const daysBetween = (from: string, to: string): number => Math.round(dayNumber(to) - dayNumber(from));

export function addDays(iso: string, n: number): string {
  return new Date((dayNumber(iso) + n) * 86400000).toISOString().slice(0, 10);
}

/** Owned items' return and warranty dates from today to `within` days ahead, soonest first. */
export function upcoming(items: Item[], today: string, within: number): Deadline[] {
  const out: Deadline[] = [];
  for (const item of items) {
    if (statusOf(item) !== "owned") continue;
    for (const [kind, date] of [["return", item.returnBy], ["warranty", item.warranty]] as [DeadlineKind, string | null][]) {
      if (!date) continue;
      const days = daysBetween(today, date);
      if (days >= 0 && days <= within) out.push({ item, kind, date, days });
    }
  }
  return out.sort((a, b) => a.days - b.days || a.item.name.localeCompare(b.item.name));
}

export const whenText = (days: number): string => (days === 0 ? "today" : days === 1 ? "tomorrow" : days < 0 ? `${-days} days ago` : `in ${days} days`);

export function deadlineText(d: Pick<Deadline, "kind" | "days"> & { item: Pick<Item, "name"> }): string {
  if (d.kind === "warranty") return `Warranty on ${d.item.name} ends ${whenText(d.days)}`;
  return d.days === 0 ? `Last day to return ${d.item.name}` : `Return ${d.item.name} within ${d.days === 1 ? "a day" : `${d.days} days`}`;
}

/** The Planner task for a date: when it shows up (never before today), its deadline and its words. */
export function reminderTask(name: string, kind: DeadlineKind, date: string, today: string, leadDays = LEAD[kind]): { title: string; scheduled: string; due: string; body: string } {
  const lead = addDays(date, -leadDays);
  return {
    title: kind === "return" ? `Return ${name} by ${date}, or keep it` : `${name}: warranty ends ${date}, check it still works`,
    scheduled: lead < today ? today : lead,
    due: date,
    body: `From [[${name}]] in Brewin Inventory.`,
  };
}
