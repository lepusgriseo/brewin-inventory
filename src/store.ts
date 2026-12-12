// The items, read from the notes in the items folder through Obsidian's metadata cache, and changes
// written back with processFrontMatter. The cache lags a write by a moment, so what was just written is
// kept here and laid over the cache until the cache reports that note changed.

import { App, TFile, normalizePath } from "obsidian";
import { ITEM_KEYS, Item, isItem, itemFromFrontmatter } from "./items";
import { Place, formatPlace, movedPlace } from "./places";
import { yaml } from "./yaml";
import { notesInAll } from "./notesIn";
import { UndoStack, changeLabel, stepLabel, undoAction } from "./undo";

/** What a new item note always has; the rest of ITEM_KEYS only when filled in, as the existing notes do. */
const CORE_KEYS = new Set(["quantity", "bought date", "bought price", "sold date", "sold price", "brand", "place", "active", "comments"]);

export interface StoreSettings {
  folder: string;
  tagPrefix: string;
  /** Other folders read too, where only tagged notes are items (e.g. Brewin Library's books). */
  alsoIn: string[];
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
  returnBy?: string | null;
  arriving?: string | null;
  lentTo?: string | null;
  lentDate?: string | null;
  stock?: number | null;
  lowAt?: number | null;
  unit?: string | null;
  forItems?: string[] | null;
  restocks?: string[] | null;
  comments?: string | null;
  destination?: string | null;
  photo?: string | null;
  receipt?: string | null;
}

const FIELD: Partial<Record<keyof ItemPatch, string>> = {
  arriving: "arriving",
  stock: "stock", lowAt: "low at", unit: "unit", forItems: "for", restocks: "restocks",
  quantity: "quantity", price: "bought price", bought: "bought date", soldDate: "sold date", soldPrice: "sold price",
  active: "active", brand: "brand", model: "model", retailer: "retailer", serial: "serial", warranty: "warranty until", returnBy: "return by", lentTo: "lent to", lentDate: "lent date",
  comments: "comments", destination: "destination", photo: "photo", receipt: "receipt",
};

/** Characters a file name can't have, on any platform Obsidian runs on. */
const safeName = (s: string) => s.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim();

export class InventoryStore {
  private written = new Map<string, Record<string, unknown>>();
  private listeners = new Set<() => void>();
  readonly undo = new UndoStack();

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

  /** The other folders, cleaned, without any inside the items folder (those are read already). */
  get extraFolders(): string[] {
    return (this.settings().alsoIn ?? [])
      .map((f) => normalizePath(f.trim().replace(/^\/+|\/+$/g, "")))
      .filter((f) => f && f !== "/" && f !== this.folder && !f.startsWith(this.folder + "/"));
  }

  inFolder(path: string): boolean {
    return path.startsWith(this.folder + "/") || this.extraFolders.some((f) => path.startsWith(f + "/"));
  }

  private inExtra(path: string): boolean {
    return !path.startsWith(this.folder + "/");
  }

  private files(): TFile[] {
    return notesInAll(this.app, [this.folder, ...this.extraFolders]);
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
      if (!isItem(fm, this.prefix, this.inExtra(f.path))) continue;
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
      const empty = v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);
      // Emptying a property the note doesn't have would only add a blank key to it.
      if (empty && !Object.keys(fm).some((x) => x.toLowerCase() === field)) continue;
      // Arriving only means something while it's on its way: once delivered the property goes.
      if (empty && field === "arriving") {
        for (const x of Object.keys(fm)) if (x.toLowerCase() === field) delete fm[x];
        continue;
      }
      fm[field] = empty ? null : v;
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
    const oldName = f.basename;
    const beforeText = await this.app.vault.read(f);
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
    }
    const renamed = finalPath !== path;
    // Recorded before the things inside it are repointed, so undo puts those back first.
    const nowFile = this.app.vault.getAbstractFileByPath(finalPath);
    if (nowFile instanceof TFile) {
      this.undo.record(
        { path: finalPath, ...(renamed ? { fromPath: path } : {}), before: beforeText, after: await this.app.vault.read(nowFile), label: changeLabel(name || oldName, Object.keys(patch).filter((k) => k !== "name"), renamed ? oldName : undefined) },
        Date.now(),
      );
    }
    // Items inside this one point at it by name; keep them pointing at it.
    if (renamed) await this.moveContents(oldName, name);
    this.written.set(finalPath, after);
    this.notify();
    return finalPath;
  }

  /** What the Undo button would undo, or null. */
  undoLabel(): string | null {
    const s = this.undo.peek();
    return s ? stepLabel(s) : null;
  }

  /**
   * Undoes the last step: each note goes back to its text before it (and its old name), a note the
   * step made goes to the trash, and a note edited by hand since is left as it is. Returns what was
   * undone and what was left, or null when there's nothing to undo.
   */
  async undoLast(): Promise<{ label: string; done: number; skipped: string[] } | null> {
    const step = this.undo.pop();
    if (!step) return null;
    const skipped: string[] = [];
    let done = 0;
    for (const e of [...step.entries].reverse()) {
      const f = this.app.vault.getAbstractFileByPath(e.path);
      const current = f instanceof TFile ? await this.app.vault.read(f) : null;
      const act = undoAction(e, current);
      if (act.kind === "skip" || !(f instanceof TFile)) {
        skipped.push(`${e.path.split("/").pop()!.replace(/\.md$/, "")} (${act.kind === "skip" ? act.why : "it's gone"})`);
        continue;
      }
      this.written.delete(e.path);
      done++;
      if (act.kind === "trash") {
        await this.app.fileManager.trashFile(f);
        continue;
      }
      await this.app.vault.modify(f, act.text);
      if (act.renameTo && !this.app.vault.getAbstractFileByPath(act.renameTo)) await this.app.fileManager.renameFile(f, act.renameTo);
    }
    this.notify();
    return { label: stepLabel(step), done, skipped };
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
  async create(name: string, patch: ItemPatch, items: Item[], inDir?: string): Promise<string> {
    const clean = safeName(name);
    if (!clean) throw new Error("An item needs a name.");
    const dir = inDir ? normalizePath(inDir) : this.folderFor(patch.category ?? [], items);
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
    const text = `---\n${yaml(fm)}---\n`;
    const file = await this.app.vault.create(path, text);
    this.undo.record({ path: file.path, before: null, after: text, label: `add ${clean}` }, Date.now());
    this.written.set(file.path, fm);
    this.notify();
    return file.path;
  }
}
