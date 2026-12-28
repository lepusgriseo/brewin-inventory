// The Moving tab: boxes are items tagged Moving/Box, packing puts things inside them, each box has the
// room it goes to, and the labels are a note to print. Unpacking a box moves what's in it to its room.

import { App, FuzzySuggestModal, Modal, Notice, TFile, normalizePath, setIcon } from "obsidian";
import { Item, statusOf } from "./items";
import { byName, locate, locationLabel } from "./places";
import { BOX_CATEGORY, BoxRow, boxes, destinationChoices, isBox, labelsNote, nextBoxName, unpacked } from "./moving";
import { field, onClickAsync } from "./modals";
import { moreBtn } from "./bar";
import type BrewinInventoryPlugin from "./main";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The window for a new box. */
export function newBox(plugin: BrewinInventoryPlugin, items: Item[]): void {
  new BoxModal(plugin.app, plugin, null, items).open();
}

export function renderMoving(body: HTMLElement, plugin: BrewinInventoryPlugin, items: Item[], show: (path: string) => void): void {
  const app = plugin.app;
  const index = byName(items);
  const rows = boxes(items);
  const open = rows.filter((r) => r.open);
  const left = unpacked(items, index);
  const packed = open.reduce((n, r) => n + r.contents.length, 0);

  const tiles = body.createDiv({ cls: "brewin-inventory-tiles" });
  const tile = (label: string, value: string) => {
    const el = tiles.createDiv({ cls: "brewin-inventory-tile" });
    el.createDiv({ cls: "brewin-inventory-tile-label", text: label });
    el.createDiv({ cls: "brewin-inventory-tile-value", text: value });
  };
  tile("Boxes", String(open.length));
  tile("Packed", String(packed));
  tile("Left to pack", String(left.length));

  const bar = body.createDiv({ cls: "brewin-inventory-row brewin-inventory-moving-bar" });
  const print = bar.createEl("button", { cls: "brewin-inventory-btn" });
  setIcon(print.createSpan({ cls: "brewin-inventory-btn-icon" }), "printer");
  print.createSpan({ text: "Box labels" });
  print.disabled = !open.length;
  print.addEventListener("click", () => void writeLabels(plugin, rows));

  if (!rows.length) {
    const empty = body.createDiv({ cls: "brewin-inventory-empty" });
    empty.createEl("p", { text: "No boxes yet." });
    empty.createEl("p", { text: "Make a box, say which room it goes to, then pack things into it. Each box is a note, tagged Inventory/Moving/Box." });
  }

  const list = body.createDiv({ cls: "brewin-inventory-list" });
  for (const r of rows) drawBox(list, plugin, r, items, show);

  if (open.length && left.length) {
    const sec = body.createDiv({ cls: "brewin-inventory-nowhere" });
    sec.createDiv({ cls: "brewin-inventory-section-label", text: `Not in a box yet · ${left.length}` });
    for (const it of left.slice(0, 200)) {
      const b = sec.createEl("button", { cls: "brewin-inventory-leaf", attr: { "aria-label": `Pack ${it.name}` } });
      b.createSpan({ cls: "brewin-inventory-leaf-name", text: it.name });
      b.createSpan({ cls: "brewin-inventory-leaf-price", text: locationLabel(locate(it, index)) || "no place" });
      b.createSpan({ cls: "brewin-inventory-leaf-action", text: "Pack" });
      b.addEventListener("click", () => new BoxPicker(app, plugin, it, items).open());
    }
    if (left.length > 200) sec.createDiv({ cls: "brewin-inventory-hint", text: `And ${left.length - 200} more: search the Items tab.` });
  }
}

function drawBox(list: HTMLElement, plugin: BrewinInventoryPlugin, r: BoxRow, items: Item[], show: (path: string) => void): void {
  const app = plugin.app;
  const card = list.createDiv({ cls: `brewin-inventory-card brewin-inventory-box${r.open ? "" : " is-gone"}` });
  const top = card.createDiv({ cls: "brewin-inventory-card-top brewin-inventory-box-top" });
  const line = top.createDiv({ cls: "brewin-inventory-card-line" });
  line.createSpan({ cls: "brewin-inventory-card-name", text: r.box.name });
  line.createSpan({ cls: `brewin-inventory-box-room${r.destination ? "" : " is-missing"}`, text: r.destination ? `→ ${r.destination}` : "no room yet" });
  top.createDiv({
    cls: "brewin-inventory-card-meta",
    text: r.open ? (r.contents.length ? r.contents.map((c) => (c.quantity > 1 ? `${c.name} ×${c.quantity}` : c.name)).join(" · ") : "Empty") : "Unpacked",
  });
  if (!r.open) return;
  const actions = card.createDiv({ cls: "brewin-inventory-row brewin-inventory-actions" });
  const act = (label: string, icon: string, fn: () => void) => {
    const b = actions.createEl("button", { cls: "brewin-inventory-btn" });
    setIcon(b.createSpan({ cls: "brewin-inventory-btn-icon" }), icon);
    b.createSpan({ text: label });
    b.addEventListener("click", fn);
  };
  act("Pack", "package-plus", () => new PackPicker(app, plugin, r.box, items).open());
  moreBtn(actions, `More for ${r.box.name}`, () => [
    { title: "Change its room", icon: "door-open", run: () => new BoxModal(app, plugin, r.box, items).open() },
    { title: "Unpack", icon: "package-open", run: () => void unpack(plugin, r) },
    { title: "Show in Items", icon: "search", run: () => show(r.box.path) },
  ], "brewin-inventory-row-btn");
}

/** Everything in the box goes to the box's room; the box is done with. */
async function unpack(plugin: BrewinInventoryPlugin, r: BoxRow): Promise<void> {
  if (!r.destination) {
    new Notice(`Say which room ${r.box.name} goes to first.`);
    return;
  }
  const segments = r.destination.split(/\s*(?:\/|›|>)\s*/).filter(Boolean);
  for (const c of r.contents) await plugin.store.update(c.path, { place: { kind: "path", segments } });
  await plugin.store.update(r.box.path, { active: false });
  new Notice(`${r.box.name} unpacked: ${plural(r.contents.length, "thing")} now in ${segments.join(" › ")}.`);
}

/** The labels note, one box per printed page, opened for Export to PDF. */
async function writeLabels(plugin: BrewinInventoryPlugin, rows: BoxRow[]): Promise<void> {
  const app = plugin.app;
  const dir = normalizePath(`${plugin.store.folder}/Moving`);
  const path = `${dir}/Box labels.md`;
  if (!app.vault.getAbstractFileByPath(dir)) await app.vault.createFolder(dir);
  const text = labelsNote(rows);
  const f = app.vault.getAbstractFileByPath(path);
  const file = f instanceof TFile ? f : await app.vault.create(path, text);
  if (f instanceof TFile) await app.vault.modify(f, text);
  await app.workspace.getLeaf("tab").openFile(file, { state: { mode: "preview" } });
  new Notice("Labels ready: use Export to PDF from the note's ⋯ menu, one box per page.");
}

/** A new box, or a box's room. */
class BoxModal extends Modal {
  constructor(app: App, private plugin: BrewinInventoryPlugin, private box: Item | null, private items: Item[]) {
    super(app);
  }
  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass("brewin-inventory", "brewin-inventory-modal");
    this.modalEl.addClass("brewin-inventory-window");
    this.titleEl.setText(this.box ? `Where ${this.box.name} goes` : "New box");
    const grid = contentEl.createDiv({ cls: "brewin-inventory-form" });
    const name = this.box ? null : field(grid, "Box", { value: nextBoxName(this.items) });
    const room = field(grid, "Room in the new home", {
      value: this.box?.destination ?? "",
      placeholder: "Kitchen",
      suggest: () => destinationChoices(this.items).map((d) => ({ text: d, value: d })),
    });
    const error = contentEl.createDiv({ cls: "brewin-inventory-error" });
    const row = contentEl.createDiv({ cls: "brewin-inventory-row brewin-inventory-modal-buttons" });
    row.createEl("button", { cls: "brewin-inventory-btn", text: "Cancel" }).addEventListener("click", () => this.close());
    const ok = row.createEl("button", { cls: "mod-cta brewin-inventory-btn", text: this.box ? "Save" : "Make box" });
    onClickAsync(ok, error, async () => {
      const destination = room.value.trim() || null;
      if (this.box) {
        await this.plugin.store.update(this.box.path, { destination });
      } else {
        const n = name!.value.trim();
        if (!n) return void error.setText("The box needs a name, like Box 01.");
        await this.plugin.store.create(n, { category: BOX_CATEGORY, destination }, this.items, `${this.plugin.store.folder}/Moving`);
        new Notice(`${n} made${destination ? `, for the ${destination}` : ""}.`);
      }
      this.close();
    });
    window.setTimeout(() => room.focus(), 0);
  }
  onClose(): void {
    this.contentEl.empty();
  }
}

/** Pick the things to pack into a box; it stays open for the next one. */
class PackPicker extends FuzzySuggestModal<Item> {
  private index: Map<string, Item>;
  constructor(app: App, private plugin: BrewinInventoryPlugin, private box: Item, private items: Item[]) {
    super(app);
    this.index = byName(items);
    this.setPlaceholder(`Pack into ${box.name}…`);
  }
  getItems(): Item[] {
    return unpacked(this.items, this.index);
  }
  getItemText(i: Item): string {
    return `${i.name} — ${locationLabel(locate(i, this.index)) || "no place"}`;
  }
  onChooseItem(i: Item): void {
    void this.plugin.store.update(i.path, { place: { kind: "inside", item: this.box.name } }).then(() => {
      new Notice(`${i.name} → ${this.box.name}`);
      // Straight back for the next thing, without what was just packed.
      const items = this.plugin.store.items();
      new PackPicker(this.app, this.plugin, this.box, items).open();
    });
  }
}

/** Pack one thing: choose its box. */
export class BoxPicker extends FuzzySuggestModal<Item> {
  constructor(app: App, private plugin: BrewinInventoryPlugin, private item: Item, private items: Item[]) {
    super(app);
    this.setPlaceholder(`Pack ${item.name} into…`);
  }
  getItems(): Item[] {
    return this.items.filter((b) => isBox(b) && statusOf(b) === "owned");
  }
  getItemText(b: Item): string {
    return `${b.name}${b.destination ? ` → ${b.destination}` : ""}`;
  }
  onChooseItem(b: Item): void {
    void this.plugin.store.update(this.item.path, { place: { kind: "inside", item: b.name } }).then(() => new Notice(`${this.item.name} → ${b.name}`));
  }
}
