// The insurance report: what's owned, room by room, with what it cost, serial numbers and whether a
// photo or receipt backs it up. Written as a note of tables, or copied as CSV. Pure.

import { Item, categoryLabel, money, spentOn, statusOf } from "./items";
import { locate } from "./places";
import { isConsumable, stockValue, unitPrice } from "./consumables";
import { isBox } from "./moving";

export interface InsuranceRoom {
  room: string;
  items: Item[];
  value: number;
  unpriced: number;
}

export const NO_PLACE = "No place";

/** What it's insured for: what was paid, or for a consumable, what's left of it. */
export const insuredValue = (i: Item): number | null => (isConsumable(i) ? stockValue(i) : spentOn(i));
/** How many there are: a consumable's stock, otherwise its quantity. */
const qty = (i: Item): number => (isConsumable(i) ? (i.stock ?? 0) : i.quantity);

/** Owned things (moving boxes aside) by room, the most valuable room first; within a room, by value. */
export function insuranceRooms(items: Item[], index: Map<string, Item>): InsuranceRoom[] {
  const rooms = new Map<string, InsuranceRoom>();
  for (const i of items) {
    if (statusOf(i) !== "owned" || isBox(i)) continue;
    const room = locate(i, index).places[0] ?? NO_PLACE;
    const r = rooms.get(room.toLowerCase()) ?? { room, items: [], value: 0, unpriced: 0 };
    r.items.push(i);
    const v = insuredValue(i);
    if (v === null) r.unpriced++;
    else r.value += v;
    rooms.set(room.toLowerCase(), r);
  }
  const out = [...rooms.values()];
  const worth = (i: Item) => insuredValue(i) ?? -1;
  for (const r of out) r.items.sort((a, b) => worth(b) - worth(a) || a.name.localeCompare(b.name));
  return out.sort((a, b) => Number(a.room === NO_PLACE) - Number(b.room === NO_PLACE) || b.value - a.value || a.room.localeCompare(b.room));
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
const proof = (i: Item) => [i.photo ? "photo" : "", i.receipt ? "receipt" : ""].filter(Boolean).join(", ");

export function insuranceNote(rooms: InsuranceRoom[], index: Map<string, Item>, cur: string, today: string): string {
  const total = rooms.reduce((s, r) => s + r.value, 0);
  const count = rooms.reduce((s, r) => s + r.items.length, 0);
  const unpriced = rooms.reduce((s, r) => s + r.unpriced, 0);
  const out = [
    "---",
    `created: ${today}`,
    "---",
    "",
    "# Insurance report",
    "",
    `Made ${today} by Brewin Inventory from the item notes. Values are what was paid (price × quantity), not replacement cost.`,
    "",
    `**${money(total, cur)}** across ${count} things in ${rooms.length} place${rooms.length === 1 ? "" : "s"}${unpriced ? `; ${unpriced} have no price and aren't counted` : ""}.`,
    "",
    "| Room | Things | Value |",
    "| --- | ---: | ---: |",
    ...rooms.map((r) => `| ${cell(r.room)} | ${r.items.length} | ${money(r.value, cur)}${r.unpriced ? ` (+${r.unpriced} unpriced)` : ""} |`),
    "",
  ];
  for (const r of rooms) {
    out.push(`## ${r.room} · ${money(r.value, cur)}`, "", "| Item | Where | Category | Bought | Qty | Value | Serial | Proof |", "| --- | --- | --- | --- | ---: | ---: | --- | --- |");
    for (const i of r.items) {
      const loc = locate(i, index);
      const where = [...loc.places.slice(1), ...loc.containers].join(" › ");
      const v = insuredValue(i);
      out.push(
        `| [[${cell(i.name)}]] | ${cell(where)} | ${cell(categoryLabel(i))} | ${i.bought ?? ""} | ${qty(i)} | ${v === null ? "—" : money(v, cur)} | ${cell(i.serial ?? "")} | ${proof(i)} |`,
      );
    }
    out.push("");
  }
  return out.join("\n");
}

const csvCell = (s: string | number) => {
  const t = String(s);
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

export function insuranceCsv(rooms: InsuranceRoom[], index: Map<string, Item>): string {
  const rows: (string | number)[][] = [["Room", "Where", "Item", "Category", "Brand", "Model", "Serial", "Bought", "Quantity", "Price each", "Value", "Photo", "Receipt"]];
  for (const r of rooms) {
    for (const i of r.items) {
      const loc = locate(i, index);
      const v = insuredValue(i);
      rows.push([
        r.room, [...loc.places.slice(1), ...loc.containers].join(" > "), i.name, categoryLabel(i), i.brand ?? "", i.model ?? "", i.serial ?? "", i.bought ?? "",
        qty(i), (isConsumable(i) ? unitPrice(i) : i.price) ?? "", v === null ? "" : Math.round(v * 100) / 100, i.photo ?? "", i.receipt ?? "",
      ]);
    }
  }
  return rows.map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
}
