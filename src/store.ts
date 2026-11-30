// The items, read from the notes in the items folder through Obsidian's metadata cache, and changes
// written back with processFrontMatter. The cache lags a write by a moment, so what was just written is
// kept here and laid over the cache until the cache reports that note changed.

import { App, TFile, normalizePath } from "obsidian";
import { ITEM_KEYS, Item, isItem, itemFromFrontmatter } from "./items";
import { Place, formatPlace, movedPlace } from "./places";
import { yaml } from "./yaml";

/** What a new item note always has; the rest of ITEM_KEYS only when filled in, as the existing notes do. */
const CORE_KEYS = new Set(["quantity", "bought date", "bought price", "sold date", "sold price", "brand", "place", "active", "comments"]);

export interface StoreSettings {
  folder: string;
  tagPrefix: string;
}

/** A change to one item's properties. `null` empties a property; `category` replaces its tag. */
export interface ItemPatch {
  name?: string;
  category?: string[];
  place?: Place;
  quantity?: number;
  price?: number | null;
  bought?: string | null;
  soldDate?: string | null;
  soldPrice?: number | null;
  active?: boolean;
  brand?: string | null;
  model?: string | null;
  retailer?: string | null;
  serial?: string | null;
  warranty?: string | null;
  comments?: string | null;
}

const FIELD: Partial<Record<keyof ItemPatch, string>> = {
  quantity: "quantity", price: "bought price", bought: "bought date", soldDate: "sold date", soldPrice: "sold price",
  active: "active", brand: "brand", model: "model", retailer: "retailer", serial: "serial", warranty: "warranty until",
  comments: "comments",
};

/** Characters a file name can't have, on any platform Obsidian runs on. */
const safeName = (s: string) => s.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim();

export class InventoryStore {
  private written = new Map<string, Record<string, unknown>>();
  private listeners = new Set<() => void>();

  constructor(private app: App, private settings: () => StoreSettings) {}

  get folder(): string {
    return normalizePath(this.settings().folder.trim() || "Inventory");
  }
  get prefix(): string {
    return this.settings().tagPrefix.trim().replace(/^#/, "") || "Inventory";
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  notify(): void {
    for (const fn of this.listeners) fn();
  }

  /** The cache has caught up with a note: stop laying the written copy over it. */
  cacheChanged(path: string): void {
    this.written.delete(path);
  }

  inFolder(path: string): boolean {
    return path.startsWith(this.folder + "/");
  }

  private files(): TFile[] {
    return this.app.vault.getMarkdownFiles().filter((f) => this.inFolder(f.path));
  }

  /** The folder's own note (Inventory/Inventory.md) is its hub, never an item. */
  private isHub(f: TFile): boolean {
    return f.basename === this.folder.split("/").pop() && f.parent?.path === this.folder;
  }

  items(): Item[] {
    const out: Item[] = [];
    for (const f of this.files()) {
      if (this.isHub(f)) continue;
      const fm = this.written.get(f.path) ?? this.app.metadataCache.getFileCache(f)?.frontmatter;
      if (!isItem(fm, this.prefix)) continue;
      out.push(itemFromFrontmatter(f.path, f.basename, fm, this.prefix));
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Where a new item of this category goes: the folder most of that category's items are already in. */
  folderFor(category: string[], items: Item[]): string {
    const top = (category[0] ?? "").toLowerCase();
    if (!top) return this.folder;
    const counts = new Map<string, number>();
    for (const i of items) {
      if ((i.category[0] ?? "").toLowerCase() !== top) continue;
      const dir = i.path.slice(0, i.path.lastIndexOf("/"));
      counts.set(dir, (counts.get(dir) ?? 0) + 1);
    }
    const best = [...counts].sort((a, b) => b[1] - a[1])[0];
    return best ? best[0] : this.folder;
  }

  private applyPatch(fm: Record<string, unknown>, patch: ItemPatch): void {
    for (const [k, field] of Object.entries(FIELD) as [keyof ItemPatch, string][]) {
      if (!(k in patch)) continue;
      const v = patch[k];
      fm[field] = v === undefined || v === "" ? null : v;
    }
    if (patch.place) fm.place = formatPlace(patch.place) || null;
    if (patch.category) {
      const p = this.prefix.toLowerCase();
      const raw = fm.tags;
      const tags = (Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[,\s]+/) : []).filter(
        (t): t is string => typeof t === "string" && !!t && t.replace(/^#/, "").toLowerCase() !== p && !t.replace(/^#/, "").toLowerCase().startsWith(p + "/"),
      );
      tags.unshift(patch.category.length ? `${this.prefix}/${patch.category.join("/")}` : this.prefix);
      fm.tags = tags;
    }
  }

  /** Changes one item's properties (and name), then tells the views. */
  async update(path: string, patch: ItemPatch): Promise<string> {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) throw new Error(`No note at ${path}`);
    let after: Record<string, unknown> = {};
    await this.app.fileManager.processFrontMatter(f, (fm: Record<string, unknown>) => {
      this.applyPatch(fm, patch);
      after = { ...fm };
    });
    let finalPath = f.path;
    const name = patch.name ? safeName(patch.name) : "";
    if (name && name !== f.basename) {
      const dir = f.parent?.path ?? this.folder;
      const target = normalizePath(`${dir}/${name}.md`);
      if (this.app.vault.getAbstractFileByPath(target)) throw new Error(`There's already a note called ${name}.`);
      await this.app.fileManager.renameFile(f, target);
      finalPath = target;
      // Items inside this one point at it by name; keep them pointing at it.
      await this.moveContents(f.basename, name);
    }
    this.written.set(finalPath, after);
    this.notify();
    return finalPath;
  }

  /** After a rename, items whose place was [[old name]] point at the new name. */
  private async moveContents(oldName: string, newName: string): Promise<void> {
    for (const i of this.items()) {
      if (i.place.kind === "inside" && i.place.item.toLowerCase() === oldName.toLowerCase()) {
        await this.update(i.path, { place: { kind: "inside", item: newName } });
      }
    }
  }

  /** Renames or moves a place: every item in it (or below it) gets the new path. Returns how many. */
  async movePlace(from: string[], to: string[]): Promise<number> {
    let n = 0;
    for (const i of this.items()) {
      const next = movedPlace(i.place, from, to);
      if (!next) continue;
      await this.update(i.path, { place: next });
      n++;
    }
    return n;
  }

  /** A new item note, with the same properties as the others, in the order they have them. */
  async create(name: string, patch: ItemPatch, items: Item[]): Promise<string> {
    const clean = safeName(name);
    if (!clean) throw new Error("An item needs a name.");
    const dir = this.folderFor(patch.category ?? [], items);
    const path = normalizePath(`${dir}/${clean}.md`);
    if (this.app.vault.getAbstractFileByPath(path)) throw new Error(`There's already a note called ${clean}.`);
    if (!this.app.vault.getAbstractFileByPath(dir)) await this.app.vault.createFolder(dir);
    const hub = this.folder.split("/").pop()!;
    const fm: Record<string, unknown> = {};
    if (this.app.vault.getAbstractFileByPath(`${this.folder}/${hub}.md`)) fm.up = `[[${hub}]]`;
    fm.created = new Date().toISOString().slice(0, 10);
    fm.tags = [];
    for (const k of ITEM_KEYS) fm[k] = null;
    fm.quantity = 1;
    fm.active = true;
    this.applyPatch(fm, patch);
    for (const k of ITEM_KEYS) if (!CORE_KEYS.has(k) && (fm[k] === null || fm[k] === undefined)) delete fm[k];
    const file = await this.app.vault.create(path, `---\n${yaml(fm)}---\n`);
    this.written.set(file.path, fm);
    this.notify();
    return file.path;
  }
}
