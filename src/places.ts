// Where things are. An item's `place` is either a path of places ("Bedroom/Wardrobe") or a link to
// another item it sits inside ("[[Case Elegance Military Humidor]]"), which in turn has its own place.
// So the tree is rooms, the places inside them, and the items that hold other items. Pure.

import type { Item } from "./items";

export type Place =
  | { kind: "none" }
  | { kind: "path"; segments: string[] }
  | { kind: "inside"; item: string };

/** "Bedroom / Wardrobe", "Bedroom > Wardrobe" and "Bedroom/Wardrobe" are the same place. */
export function parsePlace(raw: string | null | undefined): Place {
  const s = (raw ?? "").trim();
  if (!s) return { kind: "none" };
  const link = /^\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]$/.exec(s);
  if (link) return { kind: "inside", item: link[1].split("/").pop()!.trim() };
  const segments = s.split(/\s*(?:\/|›|>)\s*/).map((x) => x.trim()).filter(Boolean);
  return segments.length ? { kind: "path", segments } : { kind: "none" };
}

/** The value written to an item's `place`. */
export function formatPlace(p: Place): string {
  if (p.kind === "path") return p.segments.join("/");
  if (p.kind === "inside") return `[[${p.item}]]`;
  return "";
}

const key = (s: string) => s.trim().toLowerCase();

/** Items by name, for following "inside" links. */
export const byName = (items: Item[]): Map<string, Item> => new Map(items.map((i) => [key(i.name), i]));

export interface Location {
  /** The rooms and places: ["Office", "Desk drawer"]. */
  places: string[];
  /** The items it's inside, outermost first: ["Case Elegance Military Humidor"]. */
  containers: string[];
}

/** Where an item really is, following the items it sits inside out to a room. A link to something that
 *  isn't an item reads as a place of that name; a loop stops where it would repeat. */
export function locate(item: Item, index: Map<string, Item>): Location {
  const containers: string[] = [];
  const seen = new Set<string>([key(item.name)]);
  let p = item.place;
  while (p.kind === "inside") {
    const holder = index.get(key(p.item));
    if (!holder || seen.has(key(holder.name))) {
      return { places: [p.item], containers: containers.reverse() };
    }
    seen.add(key(holder.name));
    containers.push(holder.name);
    p = holder.place;
  }
  return { places: p.kind === "path" ? p.segments : [], containers: containers.reverse() };
}

export const locationLabel = (loc: Location): string => [...loc.places, ...loc.containers].join(" › ");

export interface PlaceNode {
  name: string;
  /** Its full path from the top, for keys and renames: "Bedroom/Wardrobe". */
  path: string[];
  /** Set when this node is an item that holds other items. */
  container: Item | null;
  children: PlaceNode[];
  /** Items directly here (not in child places). */
  items: Item[];
  /** Everything here and below. */
  count: number;
  value: number;
}

/** The places tree of the given items. Items with no place are returned apart. */
export function placeTree(items: Item[], index: Map<string, Item>): { roots: PlaceNode[]; nowhere: Item[] } {
  const root: PlaceNode = { name: "", path: [], container: null, children: [], items: [], count: 0, value: 0 };
  const nowhere: Item[] = [];
  const child = (node: PlaceNode, name: string, container: Item | null): PlaceNode => {
    let c = node.children.find((x) => key(x.name) === key(name));
    if (!c) {
      c = { name, path: [...node.path, name], container, children: [], items: [], count: 0, value: 0 };
      node.children.push(c);
    }
    if (container && !c.container) c.container = container;
    return c;
  };
  for (const item of items) {
    const loc = locate(item, index);
    if (!loc.places.length && !loc.containers.length) {
      nowhere.push(item);
      continue;
    }
    let node = root;
    for (const p of loc.places) node = child(node, p, null);
    for (const c of loc.containers) node = child(node, c, index.get(key(c)) ?? null);
    node.items.push(item);
  }
  const total = (n: PlaceNode): void => {
    n.children.forEach(total);
    n.children.sort((a, b) => a.name.localeCompare(b.name));
    n.items.sort((a, b) => a.name.localeCompare(b.name));
    n.count = n.items.length + n.children.reduce((s, c) => s + c.count, 0);
    n.value = n.items.reduce((s, i) => s + (i.price ?? 0) * i.quantity, 0) + n.children.reduce((s, c) => s + c.value, 0);
  };
  total(root);
  return { roots: root.children, nowhere };
}

/** Every place path in use, and each of its prefixes, for picking: "Bedroom", "Bedroom/Wardrobe". */
export function placePaths(items: Item[]): string[] {
  const out = new Map<string, string>();
  for (const i of items) {
    if (i.place.kind !== "path") continue;
    for (let n = 1; n <= i.place.segments.length; n++) {
      const p = i.place.segments.slice(0, n).join("/");
      if (!out.has(key(p))) out.set(key(p), p);
    }
  }
  return [...out.values()].sort((a, b) => a.localeCompare(b));
}

/** The new place for an item when `from` (a place path) is renamed or moved to `to`; null if it
 *  isn't in `from`. "Wardrobe" → "Bedroom/Wardrobe" moves "Wardrobe/Top shelf" with it. */
export function movedPlace(place: Place, from: string[], to: string[]): Place | null {
  if (place.kind !== "path" || place.segments.length < from.length) return null;
  if (!from.every((s, i) => key(s) === key(place.segments[i]))) return null;
  return { kind: "path", segments: [...to, ...place.segments.slice(from.length)] };
}
