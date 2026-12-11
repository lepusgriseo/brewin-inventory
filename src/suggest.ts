// Category guesses for an item from its name and brand, learned from the items already filed: a word
// that only ever appears in one category points at it strongly, a common word barely at all, and a
// brand counts as much as three words. No built-in list, so the guesses are always the vault's own. Pure.

import type { Item } from "./items";

const STOP = new Set(["the", "and", "for", "with", "pro", "plus", "max", "mini", "new", "set", "pack", "edition", "inch", "black", "white", "grey", "gray", "blue", "red", "green"]);

export function words(s: string | null | undefined): string[] {
  return [...new Set((s ?? "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w)))];
}

export type Suggester = (name: string, brand?: string | null) => string[];

/** Learns from items that have a category; returns a function giving up to `max` category paths ("Tech/Device"). */
export function categorySuggester(items: Item[], max = 3): Suggester {
  const byWord = new Map<string, Map<string, number>>();
  const byBrand = new Map<string, Map<string, number>>();
  const bump = (m: Map<string, Map<string, number>>, k: string, cat: string) => {
    const c = m.get(k) ?? new Map<string, number>();
    c.set(cat, (c.get(cat) ?? 0) + 1);
    m.set(k, c);
  };
  for (const i of items) {
    if (!i.category.length) continue;
    const cat = i.category.join("/");
    for (const w of words(`${i.name} ${i.model ?? ""}`)) bump(byWord, w, cat);
    if (i.brand) bump(byBrand, i.brand.trim().toLowerCase(), cat);
  }
  const add = (score: Map<string, number>, counts: Map<string, number> | undefined, weight: number) => {
    if (!counts) return;
    const total = [...counts.values()].reduce((a, b) => a + b, 0);
    for (const [cat, n] of counts) score.set(cat, (score.get(cat) ?? 0) + (weight * n) / total);
  };
  return (name, brand) => {
    const score = new Map<string, number>();
    for (const w of words(name)) add(score, byWord.get(w), 1);
    if (brand) add(score, byBrand.get(brand.trim().toLowerCase()), 3);
    // A guess needs some weight of its own, and at least half the best one's.
    const top = Math.max(0, ...score.values());
    return [...score].filter(([, s]) => s >= Math.max(0.5, top / 2)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, max).map(([c]) => c);
  };
}
