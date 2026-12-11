// Moving house: a box is an item (tagged `<prefix>/Moving/Box`) with the room it goes to in the new
// home as `destination`; packing something is putting it inside the box, `place: "[[Box 07]]"`, as any
// container. Unpacking moves what's in a box to its room and marks the box done. Pure.

import { Item, statusOf } from "./items";
import { locate } from "./places";

export const BOX_CATEGORY = ["Moving", "Box"];

export const isBox = (i: Item): boolean =>
  i.category.length >= 2 && i.category[0].toLowerCase() === "moving" && i.category[1].toLowerCase() === "box";

const key = (s: string) => s.trim().toLowerCase();

export interface BoxRow {
  box: Item;
  /** What's directly inside it. */
  contents: Item[];
  /** The room in the new home, or null when not decided. */
  destination: string | null;
  /** Still in use: not unpacked yet. */
  open: boolean;
}

/** Every box, by number, with what's in it. */
export function boxes(items: Item[]): BoxRow[] {
  return items
    .filter(isBox)
    .map((box) => ({
      box,
      contents: items
        .filter((i) => i.place.kind === "inside" && key(i.place.item) === key(box.name) && statusOf(i) === "owned")
        .sort((a, b) => a.name.localeCompare(b.name)),
      destination: box.destination,
      open: statusOf(box) === "owned",
    }))
    .sort((a, b) => Number(b.open) - Number(a.open) || a.box.name.localeCompare(b.box.name, undefined, { numeric: true }));
}

/** Owned things, not boxes, that aren't in any box yet: what's left to pack. */
export function unpacked(items: Item[], index: Map<string, Item>): Item[] {
  const boxNames = new Set(items.filter((i) => isBox(i) && statusOf(i) === "owned").map((b) => key(b.name)));
  return items.filter((i) => !isBox(i) && statusOf(i) === "owned" && !locate(i, index).containers.some((c) => boxNames.has(key(c))));
}

/** "Box 01", "Box 02"…: the next number after the highest in use. */
export function nextBoxName(items: Item[]): string {
  let top = 0;
  for (const b of items.filter(isBox)) {
    const m = /(\d+)\s*$/.exec(b.name);
    if (m) top = Math.max(top, Number(m[1]));
  }
  return `Box ${String(top + 1).padStart(2, "0")}`;
}

/** Rooms to offer as a destination: those already given to boxes first, then the top-level places in use. */
export function destinationChoices(items: Item[]): string[] {
  const out = new Map<string, string>();
  for (const b of items.filter(isBox)) if (b.destination) out.set(key(b.destination), b.destination);
  for (const i of items) if (i.place.kind === "path" && i.place.segments[0]) out.set(key(i.place.segments[0]), out.get(key(i.place.segments[0])) ?? i.place.segments[0]);
  return [...out.values()];
}

/**
 * The labels as a note: one per page when printed (Obsidian's Export to PDF), the box's name and
 * room big enough to read across a room, and what's in it.
 */
export function labelsNote(rows: BoxRow[]): string {
  // No item tag or item properties: the labels note sits in the items folder but is never an item.
  const out: string[] = ["---", "cssclasses:", "  - brewin-inventory-labels", "---", ""];
  const open = rows.filter((r) => r.open);
  if (!open.length) return out.concat("No boxes to label yet.", "").join("\n");
  open.forEach((r, n) => {
    out.push(`# ${r.box.name}`, "", `## → ${r.destination ?? "Room not decided"}`, "");
    if (r.contents.length) {
      out.push(`${r.contents.length} thing${r.contents.length === 1 ? "" : "s"}:`, "");
      for (const c of r.contents) out.push(`- ${c.name}${c.quantity > 1 ? ` ×${c.quantity}` : ""}`);
    } else out.push("Nothing listed in it yet.");
    out.push("");
    if (n < open.length - 1) out.push('<div style="page-break-after: always;"></div>', "");
  });
  return out.join("\n");
}
