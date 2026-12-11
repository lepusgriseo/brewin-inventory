// Filling in what's missing, one item at a time: only the fields that item lacks (price, place,
// category, date bought), with the same suggestions as the edit window. Save moves on to the next.

import { App, Modal, Notice } from "obsidian";
import { MISSING_LABEL, Missing, missingFields, toNumber } from "./items";
import { parsePlace } from "./places";
import { categoryChoices, field, placeChoices } from "./modals";
import type { ItemPatch } from "./store";
import type BrewinInventoryPlugin from "./main";

export class FillModal extends Modal {
  private at = 0;
  private filled = 0;

  constructor(app: App, private plugin: BrewinInventoryPlugin, private queue: string[]) {
    super(app);
  }

  onOpen(): void {
    this.contentEl.addClass("brewin-inventory", "brewin-inventory-modal");
    this.modalEl.addClass("brewin-inventory-window");
    this.draw();
  }

  private draw(): void {
    const { contentEl } = this;
    contentEl.empty();
    const items = this.plugin.store.items();
    // Skip past anything already complete (filled elsewhere meanwhile) or gone.
    while (this.at < this.queue.length) {
      const it = items.find((i) => i.path === this.queue[this.at]);
      if (it && missingFields(it).length) break;
      this.at++;
    }
    if (this.at >= this.queue.length) {
      this.titleEl.setText("All done");
      contentEl.createEl("p", { text: this.filled ? `Filled in ${this.filled} item${this.filled === 1 ? "" : "s"}.` : "Nothing left to fill in." });
      const row = contentEl.createDiv({ cls: "brewin-inventory-row brewin-inventory-modal-buttons" });
      row.createEl("button", { cls: "mod-cta brewin-inventory-btn", text: "Close" }).addEventListener("click", () => this.close());
      return;
    }
    const it = items.find((i) => i.path === this.queue[this.at])!;
    const missing = missingFields(it);
    this.titleEl.setText(it.name);
    const progress = contentEl.createDiv({ cls: "brewin-inventory-fill-progress" });
    progress.createSpan({ text: `${this.at + 1} of ${this.queue.length}` });
    const bar = progress.createDiv({ cls: "brewin-inventory-fill-bar" }).createDiv({ cls: "brewin-inventory-fill-done" });
    bar.style.width = `${(this.at / this.queue.length) * 100}%`;
    const known = [it.brand, it.category.length ? it.category.join(" / ") : null, it.placeRaw, it.bought].filter(Boolean).join(" · ");
    contentEl.createDiv({ cls: "brewin-inventory-sub brewin-inventory-fill-sub", text: `${known ? known + " · " : ""}missing ${missing.map((m) => MISSING_LABEL[m]).join(", ")}` });

    const grid = contentEl.createDiv({ cls: "brewin-inventory-form" });
    const inputs = new Map<Missing, HTMLInputElement | HTMLTextAreaElement>();
    for (const m of missing) {
      if (m === "price") inputs.set(m, field(grid, "Price each", { inputmode: "decimal", placeholder: "0.00" }));
      if (m === "place") inputs.set(m, field(grid, "Place", { placeholder: "Room/Shelf, or pick an item it's in", suggest: () => placeChoices(items, it) }));
      if (m === "category") inputs.set(m, field(grid, "Category", { placeholder: "Tech/Device", suggest: () => categoryChoices(items, it.name, it.brand, this.plugin.settings.guessesOn) }));
      if (m === "bought") inputs.set(m, field(grid, "Bought", { type: "date" }));
    }
    for (const el of inputs.values()) el.parentElement?.addClass("is-wide");
    const error = contentEl.createDiv({ cls: "brewin-inventory-error" });

    const row = contentEl.createDiv({ cls: "brewin-inventory-row brewin-inventory-modal-buttons" });
    const back = row.createEl("button", { cls: "brewin-inventory-btn", text: "Back" });
    back.disabled = this.at === 0;
    back.addEventListener("click", () => {
      this.at = Math.max(0, this.at - 1);
      this.draw();
    });
    row.createEl("button", { cls: "brewin-inventory-btn", text: "Skip" }).addEventListener("click", () => {
      this.at++;
      this.draw();
    });
    const save = row.createEl("button", { cls: "mod-cta brewin-inventory-btn", text: "Save & next" });
    const go = async () => {
      const patch: ItemPatch = {};
      const v = (m: Missing) => inputs.get(m)?.value.trim() ?? "";
      if (v("price")) {
        const p = toNumber(v("price"));
        if (p === null) return void error.setText("The price should be a number, like 24.99.");
        patch.price = p;
      }
      if (v("place")) patch.place = parsePlace(v("place"));
      if (v("category")) patch.category = v("category").split(/\s*(?:\/|›)\s*/).filter(Boolean);
      if (v("bought")) patch.bought = v("bought");
      if (Object.keys(patch).length) {
        save.disabled = true;
        await this.plugin.store.update(it.path, patch);
        this.filled++;
      }
      this.at++;
      this.draw();
    };
    save.addEventListener("click", () => void go().catch((e: unknown) => new Notice(e instanceof Error ? e.message : String(e))));
    // Enter moves to the next field, and saves from the last, so a keyboard can run through the list.
    const order = [...inputs.values()];
    order.forEach((el, n) =>
      el.addEventListener("keydown", (ev) => {
        const e = ev as KeyboardEvent;
        if (e.key !== "Enter" || e.isComposing) return;
        e.preventDefault();
        if (n < order.length - 1) order[n + 1].focus();
        else save.click();
      }),
    );
    window.setTimeout(() => inputs.values().next().value?.focus(), 0);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
