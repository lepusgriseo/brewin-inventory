// Quick add, for walking round with a phone: a photo, a name and a place, in one window. The category
// is guessed from the name (and can be dropped); the rest is filled in later. "Add another" keeps the
// place, so a room can be done in one go. The photo is saved only when the item is.

import { App, Modal, Notice, setIcon } from "obsidian";
import { attachFile } from "./attach";
import { consumableFields, field, onClickAsync, placeChoices } from "./modals";
import { parsePlace } from "./places";
import { categorySuggester } from "./suggest";
import type BrewinInventoryPlugin from "./main";

const LAST_PLACE = "brewin-inventory:last-place";

export class QuickAddModal extends Modal {
  private photo: File | null = null;
  private photoUrl: string | null = null;
  private added = 0;

  constructor(app: App, private plugin: BrewinInventoryPlugin, private place = "") {
    super(app);
    if (!this.place) this.place = String(app.loadLocalStorage(LAST_PLACE) ?? "");
  }

  onOpen(): void {
    this.modalEl.addClass("brewin-inventory-quick");
    this.contentEl.addClass("brewin-inventory", "brewin-inventory-modal");
    this.modalEl.addClass("brewin-inventory-window");
    this.draw();
  }

  private draw(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.titleEl.setText(this.added ? `Quick add · ${this.added} added` : "Quick add");
    const items = this.plugin.store.items();
    const cfg = this.plugin.settings;
    const guess = cfg.guessesOn ? categorySuggester(items, 1) : () => [];

    // The photo: a big target that opens the camera on a phone.
    const picker = contentEl.createEl("input", { type: "file", cls: "brewin-inventory-file", attr: { accept: "image/*", capture: "environment" } });
    const shot = contentEl.createEl("button", { cls: "brewin-inventory-shot", attr: { "aria-label": this.photo ? "Change the photo" : "Take a photo" } });
    const paint = () => {
      shot.empty();
      if (this.photoUrl) {
        shot.createEl("img", { attr: { src: this.photoUrl, alt: "" } });
      } else {
        setIcon(shot.createSpan({ cls: "brewin-inventory-shot-icon" }), "camera");
        shot.createSpan({ text: "Photo (optional)" });
      }
    };
    paint();
    if (!cfg.photosOn) shot.hide();
    shot.addEventListener("click", () => picker.click());
    picker.addEventListener("change", () => {
      const f = picker.files?.[0];
      if (!f) return;
      if (this.photoUrl) URL.revokeObjectURL(this.photoUrl);
      this.photo = f;
      this.photoUrl = URL.createObjectURL(f);
      paint();
    });

    const grid = contentEl.createDiv({ cls: "brewin-inventory-form" });
    const name = field(grid, "Name", { placeholder: "What it is" });
    name.parentElement?.addClass("is-wide");
    const catRow = grid.createDiv({ cls: "brewin-inventory-quick-cat is-wide" });
    let dropped = false;
    const category = (): string[] => {
      const g = dropped ? [] : guess(name.value);
      return g.length ? g[0].split("/") : [];
    };
    const paintCat = () => {
      catRow.empty();
      const c = category();
      if (!c.length) return;
      catRow.createSpan({ cls: "brewin-inventory-hint", text: "Category" });
      const chip = catRow.createEl("button", { cls: "brewin-inventory-chip is-on", text: `★ ${c.join(" / ")} ✕`, attr: { "aria-label": `Category ${c.join(" / ")}: tap to leave it out` } });
      chip.addEventListener("click", () => {
        dropped = true;
        paintCat();
      });
    };
    name.addEventListener("input", () => {
      dropped = false;
      paintCat();
    });
    const place = field(grid, "Place", { value: this.place, placeholder: "Room/Shelf, or pick an item it's in", suggest: () => placeChoices(items) });
    place.parentElement?.addClass("is-wide");
    // Walking round with a phone: a drawer of refills counts too.
    const cons = cfg.consumablesOn ? consumableFields(this.app, grid, null, items) : null;
    const error = contentEl.createDiv({ cls: "brewin-inventory-error" });

    const row = contentEl.createDiv({ cls: "brewin-inventory-row brewin-inventory-modal-buttons" });
    row.createEl("button", { cls: "brewin-inventory-btn", text: this.added ? "Done" : "Cancel" }).addEventListener("click", () => this.close());
    const another = row.createEl("button", { cls: "brewin-inventory-btn", text: "Add another" });
    const add = row.createEl("button", { cls: "mod-cta brewin-inventory-btn", text: "Add" });
    const save = async (again: boolean) => {
      const n = name.value.trim();
      if (!n) return void error.setText("It needs a name.");
      another.disabled = add.disabled = true;
      try {
        const where = place.value.trim();
        const c = cons ? cons.read(null, 1, null) : {};
        if (typeof c === "string") return void error.setText(c);
        const path = await this.plugin.store.create(n, { category: category(), place: parsePlace(where), ...c }, items);
        if (this.photo && cfg.photosOn) {
          const link = await attachFile(this.app, this.photo, `${n} photo`, path);
          await this.plugin.store.update(path, { photo: link });
        }
        this.app.saveLocalStorage(LAST_PLACE, where);
        this.place = where;
        this.added++;
        new Notice(`Added ${n}${where ? ` to ${where.replace(/\//g, " › ")}` : ""}.`);
        this.clearPhoto();
        if (again) this.draw();
        else this.close();
      } finally {
        another.disabled = add.disabled = false;
      }
    };
    onClickAsync(add, error, () => save(false));
    onClickAsync(another, error, () => save(true));
    name.addEventListener("keydown", (e) => {
      if ((e as KeyboardEvent).key === "Enter") {
        e.preventDefault();
        another.click();
      }
    });
    window.setTimeout(() => name.focus(), 0);
  }

  private clearPhoto(): void {
    if (this.photoUrl) URL.revokeObjectURL(this.photoUrl);
    this.photo = null;
    this.photoUrl = null;
  }

  onClose(): void {
    this.clearPhoto();
    this.contentEl.empty();
  }
}
