// The dialogs: add or edit an item, mark it sold or gone, move or rename a place, and "where is…?".

import { App, FuzzySuggestModal, Modal, Notice, Platform } from "obsidian";
import { Item, categoryLabel, money, statusOf, toNumber } from "./items";
import { formatRestock, isConsumable, restockPatch, stockText, unitPrice } from "./consumables";
import { attachFile } from "./attach";
import { DeadlineKind, reminderTask } from "./deadlines";
import { borrowers } from "./lending";
import { categorySuggester } from "./suggest";

type PlannerApi = {
  version?: number;
  addTask: (t: { title: string; scheduled: string | null; due?: string | null; body?: string; contexts?: string[] }) => Promise<string>;
  /** Planner 1.81+: the Add a delivery window, here to restock a consumable. */
  addDelivery?: (o: { title?: string; retailer?: string | null; restock?: { path: string; name: string } }) => void;
};
/** Brewin Planner's api, when it's on and new enough to make tasks for other plugins. */
export function plannerApi(app: App): PlannerApi | null {
  const p = (app as unknown as { plugins?: { plugins?: Record<string, { api?: Partial<PlannerApi> }> } }).plugins?.plugins?.["brewin-tasks"];
  const api = p?.api;
  return api?.version === 1 && typeof api.addTask === "function" ? (api as PlannerApi) : null;
}
import { Place, byName, formatPlace, locate, locationLabel, parsePlace, placePaths } from "./places";
import type { ItemPatch } from "./store";
import type BrewinInventoryPlugin from "./main";

const today = () => window.moment().format("YYYY-MM-DD");

/** A labelled field. `suggest` gives tap-to-fill chips that narrow as you type. */
export function field(
  parent: HTMLElement,
  label: string,
  opts: { value?: string; type?: string; inputmode?: string; placeholder?: string; multi?: boolean; suggest?: () => { text: string; value: string }[] },
): HTMLInputElement | HTMLTextAreaElement {
  const wrap = parent.createDiv({ cls: "brewin-inventory-field" });
  const id = `brewin-inventory-${label.toLowerCase().replace(/\W+/g, "-")}`;
  wrap.createEl("label", { text: label, attr: { for: id } });
  const input = opts.multi
    ? wrap.createEl("textarea", { cls: "brewin-inventory-textarea", attr: { id, rows: "2", placeholder: opts.placeholder ?? "" } })
    : wrap.createEl("input", {
        type: opts.type ?? "text",
        cls: "brewin-inventory-input",
        attr: { id, placeholder: opts.placeholder ?? "", ...(opts.inputmode ? { inputmode: opts.inputmode } : {}), enterkeyhint: "next" },
      });
  input.value = opts.value ?? "";
  if (opts.suggest) {
    const chips = wrap.createDiv({ cls: "brewin-inventory-suggest" });
    const draw = () => {
      chips.empty();
      const q = input.value.trim().toLowerCase();
      const all = opts.suggest!();
      const hits = all.filter((s) => !q || s.text.toLowerCase().includes(q) || s.value.toLowerCase().includes(q)).filter((s) => s.value.toLowerCase() !== q);
      for (const s of hits.slice(0, Platform.isPhone ? 4 : 8)) {
        const b = chips.createEl("button", { cls: "brewin-inventory-chip", text: s.text });
        b.addEventListener("click", (e) => {
          e.preventDefault();
          input.value = s.value;
          draw();
        });
      }
    };
    // Chips show once the field is in use, so a long form isn't a wall of them.
    input.addEventListener("input", draw);
    input.addEventListener("focus", draw);
    if (input.value) draw();
  }
  return input;
}

export const categoryPaths = (items: Item[]): string[] => {
  const out = new Set<string>();
  for (const i of items) for (let n = 1; n <= i.category.length; n++) out.add(i.category.slice(0, n).join("/"));
  return [...out].sort((a, b) => a.localeCompare(b));
};

/** Category chips: the guesses from the name and brand first (★), then every category in use. */
export function categoryChoices(items: Item[], name: string, brand: string | null, guess = true): { text: string; value: string }[] {
  const guesses = guess && name.trim() ? categorySuggester(items)(name, brand) : [];
  const all = categoryPaths(items).filter((c) => !guesses.includes(c));
  return [...guesses.map((c) => ({ text: `★ ${c.replace(/\//g, " / ")}`, value: c })), ...all.map((c) => ({ text: c.replace(/\//g, " / "), value: c }))];
}

/** Places to pick from: every place path in use, and every owned item as something to be inside. */
export function placeChoices(items: Item[], self?: Item): { text: string; value: string }[] {
  const paths = placePaths(items).map((p) => ({ text: p.replace(/\//g, " › "), value: p }));
  const holders = items
    .filter((i) => i !== self && statusOf(i) === "owned")
    .map((i) => ({ text: `inside ${i.name}`, value: `[[${i.name}]]` }));
  return [...paths, ...holders];
}


/**
 * A button that starts async work. The promise is handled here rather than handed to the DOM, and a
 * failure is shown in the dialog's error line instead of disappearing.
 */
export function onClickAsync(button: HTMLElement, error: HTMLElement, work: () => Promise<void>): void {
  button.addEventListener("click", () => {
    work().catch((e: unknown) => error.setText(e instanceof Error ? e.message : String(e)));
  });
}

export class ItemModal extends Modal {
  constructor(app: App, private plugin: BrewinInventoryPlugin, private item: Item | null, private preset: { place?: string } = {}) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    const items = this.plugin.store.items();
    const it = this.item;
    contentEl.addClass("brewin-inventory", "brewin-inventory-modal");
    this.modalEl.addClass("brewin-inventory-window");
    this.titleEl.setText(it ? `Edit ${it.name}` : "Add an item");
    const grid = contentEl.createDiv({ cls: "brewin-inventory-form" });
    const name = field(grid, "Name", { value: it?.name, placeholder: "What it is" });
    name.parentElement?.addClass("is-wide");
    // Set once the Brand field exists; the category chips can draw before that (an item with a category).
    let brandValue = (): string | null => it?.brand ?? null;
    const category = field(grid, "Category", {
      value: it ? it.category.join("/") : "",
      placeholder: "Tech/Device",
      // Read when the chips are drawn, so the guesses follow what's typed in Name and Brand.
      suggest: () => categoryChoices(items, name.value, brandValue(), this.plugin.settings.guessesOn),
    });
    const place = field(grid, "Place", {
      value: it ? it.placeRaw ?? "" : this.preset.place ?? "",
      placeholder: "Room/Shelf, or pick an item it's in",
      suggest: () => placeChoices(items, it ?? undefined),
    });
    category.parentElement?.addClass("is-wide");
    place.parentElement?.addClass("is-wide");
    const price = field(grid, "Price each", { value: it?.price != null ? String(it.price) : "", inputmode: "decimal", placeholder: "0.00" });
    const quantity = field(grid, "Quantity", { value: String(it?.quantity ?? 1), inputmode: "numeric" });
    const bought = field(grid, "Bought", { value: it?.bought ?? "", type: "date" });
    const cons = this.plugin.settings.consumablesOn ? consumableFields(this.app, grid, it, items, [price, quantity, bought]) : null;
    // The rest is folded away on a new item, and open on one that already has any of it.
    const more = contentEl.createEl("details", { cls: "brewin-inventory-more" });
    more.createEl("summary", { text: "More details" });
    if (it && [it.brand, it.model, it.retailer, it.serial, it.warranty, it.returnBy, it.comments, it.photo, it.receipt].some(Boolean)) more.open = true;
    const extra = more.createDiv({ cls: "brewin-inventory-form" });
    const brand = field(extra, "Brand", { value: it?.brand ?? "" });
    brandValue = () => brand.value.trim() || null;
    const model = field(extra, "Model", { value: it?.model ?? "" });
    const retailer = field(extra, "Bought from", { value: it?.retailer ?? "" });
    const serial = field(extra, "Serial number", { value: it?.serial ?? "" });
    const warranty = field(extra, "Warranty until", { value: it?.warranty ?? "", type: "date" });
    const cfg = this.plugin.settings;
    const returnBy = cfg.deadlinesOn ? field(extra, "Return by", { value: it?.returnBy ?? "", type: "date" }) : null;
    // A new or changed date can become a Brewin Planner task, shown a few days before it.
    const planner = cfg.deadlinesOn && cfg.remindOn ? plannerApi(this.app) : null;
    let remind: HTMLInputElement | null = null;
    if (planner) {
      const lab = extra.createEl("label", { cls: "brewin-inventory-check is-wide" });
      remind = lab.createEl("input", { type: "checkbox" });
      remind.checked = true;
      lab.createSpan({ text: "Remind me in Brewin Planner when a new return or warranty date is near" });
    }
    const comments = field(extra, "Comments", { value: it?.comments ?? "", multi: true });
    comments.parentElement?.addClass("is-wide");
    // A photo and a receipt: a [[link]] or web address typed in, or a file chosen here (the phone's
    // camera is offered for the photo), saved where the vault keeps attachments.
    const fileField = (label: string, value: string | null, accept: string, suffix: string, camera: boolean) => {
      const input = field(extra, label, { value: value ?? "", placeholder: "[[file]] or https://…" }) as HTMLInputElement;
      const wrap = input.parentElement!;
      wrap.addClass("is-wide");
      const pickRow = wrap.createDiv({ cls: "brewin-inventory-row" });
      const picker = pickRow.createEl("input", { type: "file", cls: "brewin-inventory-file", attr: { accept, "aria-label": `Choose a file for ${label.toLowerCase()}` } });
      if (camera) picker.setAttr("capture", "environment");
      const btn = pickRow.createEl("button", { cls: "brewin-inventory-btn", text: camera ? "Take or choose a photo" : "Choose a file" });
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        picker.click();
      });
      picker.addEventListener("change", () => {
        const f = picker.files?.[0];
        if (!f) return;
        btn.disabled = true;
        const base = `${name.value.trim() || "Item"} ${suffix}`;
        attachFile(this.app, f, base, it?.path ?? `${this.plugin.store.folder}/${base}.md`)
          .then((link) => {
            input.value = link;
            btn.setText(`Saved: ${link.slice(2, -2)}`);
          })
          .catch((err: unknown) => error.setText(err instanceof Error ? err.message : String(err)))
          .finally(() => (btn.disabled = false));
      });
      return input;
    };
    const photo = this.plugin.settings.photosOn ? fileField("Photo", it?.photo ?? null, "image/*", "photo", true) : null;
    const receipt = this.plugin.settings.photosOn ? fileField("Receipt", it?.receipt ?? null, "image/*,application/pdf", "receipt", false) : null;
    const error = contentEl.createDiv({ cls: "brewin-inventory-error" });

    const row = contentEl.createDiv({ cls: "brewin-inventory-row brewin-inventory-modal-buttons" });
    const cancel = row.createEl("button", { cls: "brewin-inventory-btn", text: "Cancel" });
    cancel.addEventListener("click", () => this.close());
    const save = row.createEl("button", { cls: "mod-cta brewin-inventory-btn", text: it ? "Save" : "Add" });
    onClickAsync(save, error, async () => {
      const p = price.value.trim() ? toNumber(price.value) : null;
      const q = toNumber(quantity.value) ?? 1;
      if (!name.value.trim()) return void error.setText("It needs a name.");
      if (price.value.trim() && p === null) return void error.setText("The price should be a number, like 24.99.");
      const text = (el: HTMLInputElement | HTMLTextAreaElement) => el.value.trim() || null;
      const patch: ItemPatch = {
        name: name.value.trim(),
        category: category.value.split(/\s*(?:\/|›)\s*/).map((s) => s.trim()).filter(Boolean),
        place: parsePlace(place.value),
        price: p,
        quantity: q > 0 ? q : 1,
        bought: text(bought),
        brand: text(brand),
        model: text(model),
        retailer: text(retailer),
        serial: text(serial),
        warranty: text(warranty),
        ...(returnBy ? { returnBy: text(returnBy) } : {}),
        comments: text(comments),
        ...(photo && receipt ? { photo: text(photo), receipt: text(receipt) } : {}),
      };
      if (cons) {
        const c = cons.read(p, q > 0 ? q : 1, text(bought));
        if (typeof c === "string") return void error.setText(c);
        Object.assign(patch, c);
        // A consumable with a purchase record keeps its money there: the first-purchase fields stay as they were.
        if (it && it.restocks.length && cons.on()) {
          delete patch.price;
          delete patch.quantity;
          delete patch.bought;
        }
      }
      try {
        save.disabled = true;
        if (it) {
          // Brand links ([[Peak Design]]) are kept as links unless the brand was changed.
          if (it.brand && patch.brand === it.brand) delete patch.brand;
          await this.plugin.store.update(it.path, patch);
        } else {
          await this.plugin.store.create(patch.name!, patch, items);
        }
        let made = 0;
        if (planner && remind?.checked) {
          const now = today();
          for (const [kind, date, was] of [["return", patch.returnBy, it?.returnBy], ["warranty", patch.warranty, it?.warranty]] as [DeadlineKind, string | null | undefined, string | null | undefined][]) {
            if (!date || date === was || date < now) continue;
            await planner.addTask(reminderTask(patch.name!, kind, date, now, kind === "return" ? cfg.returnLead : cfg.warrantyLead));
            made++;
          }
        }
        new Notice(`${it ? `Saved ${patch.name}` : `Added ${patch.name}`}${made ? `, with ${made === 1 ? "a reminder" : `${made} reminders`} in Brewin Planner` : ""}.`);
        this.close();
      } catch (e) {
        save.disabled = false;
        error.setText((e as Error).message);
      }
    });
    window.setTimeout(() => (it ? null : name.focus()), 0);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class SoldModal extends Modal {
  constructor(app: App, private plugin: BrewinInventoryPlugin, private item: Item) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    const it = this.item;
    contentEl.addClass("brewin-inventory", "brewin-inventory-modal");
    this.modalEl.addClass("brewin-inventory-window");
    this.titleEl.setText(`${it.name} is gone`);
    const cur = this.plugin.settings.currency;
    contentEl.createEl("p", {
      cls: "brewin-inventory-sub",
      text: it.price !== null ? `Paid ${money(it.price * it.quantity, cur)}.` : "No price recorded for it.",
    });
    const grid = contentEl.createDiv({ cls: "brewin-inventory-form" });
    const date = field(grid, "When", { value: it.soldDate ?? today(), type: "date" });
    const price = field(grid, "Sold for", { value: it.soldPrice != null ? String(it.soldPrice) : "", inputmode: "decimal", placeholder: "Leave empty if given away" });
    const error = contentEl.createDiv({ cls: "brewin-inventory-error" });
    const row = contentEl.createDiv({ cls: "brewin-inventory-row brewin-inventory-modal-buttons" });
    const gone = row.createEl("button", { cls: "brewin-inventory-btn", text: "Gave away or lost" });
    onClickAsync(gone, error, async () => {
      await this.plugin.store.update(it.path, { active: false, soldDate: null, soldPrice: null });
      new Notice(`${it.name} marked as gone.`);
      this.close();
    });
    const sold = row.createEl("button", { cls: "mod-cta brewin-inventory-btn", text: "Sold" });
    onClickAsync(sold, error, async () => {
      const p = price.value.trim() ? toNumber(price.value) : null;
      if (price.value.trim() && p === null) return void error.setText("The price should be a number, like 24.99.");
      if (p === null) return void error.setText("Enter what it sold for, or choose “Gave away or lost”.");
      await this.plugin.store.update(it.path, { active: false, soldDate: date.value || today(), soldPrice: p });
      new Notice(`${it.name} marked as sold.`);
      this.close();
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** Lend something: to whom, and since when. */
export class LendModal extends Modal {
  constructor(app: App, private plugin: BrewinInventoryPlugin, private item: Item) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    const it = this.item;
    contentEl.addClass("brewin-inventory", "brewin-inventory-modal");
    this.modalEl.addClass("brewin-inventory-window");
    this.titleEl.setText(`Lend ${it.name}`);
    const items = this.plugin.store.items();
    const grid = contentEl.createDiv({ cls: "brewin-inventory-form" });
    const who = field(grid, "To", {
      value: it.lentToRaw ?? "",
      placeholder: "A name, or [[their note]]",
      suggest: () => borrowers(items).map((b) => ({ text: b.replace(/^\[\[(?:.*\/)?([^\]|]*)(?:\|[^\]]*)?\]\]$/, "$1"), value: b })),
    });
    who.parentElement?.addClass("is-wide");
    const when = field(grid, "Since", { value: it.lentDate ?? today(), type: "date" });
    const error = contentEl.createDiv({ cls: "brewin-inventory-error" });
    const row = contentEl.createDiv({ cls: "brewin-inventory-row brewin-inventory-modal-buttons" });
    row.createEl("button", { cls: "brewin-inventory-btn", text: "Cancel" }).addEventListener("click", () => this.close());
    const ok = row.createEl("button", { cls: "mod-cta brewin-inventory-btn", text: "Lend" });
    onClickAsync(ok, error, async () => {
      const to = who.value.trim();
      if (!to) return void error.setText("Who's borrowing it?");
      await this.plugin.store.update(it.path, { lentTo: to, lentDate: when.value || today() });
      new Notice(`${it.name} lent to ${to.replace(/^\[\[(?:.*\/)?([^\]|]*)(?:\|[^\]]*)?\]\]$/, "$1")}.`);
      this.close();
    });
    window.setTimeout(() => who.focus(), 0);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** Moves one item, or renames/moves a whole place (everything in it goes too). */
export class PlaceModal extends Modal {
  constructor(app: App, private plugin: BrewinInventoryPlugin, private target: { item: Item } | { path: string[] }) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    const items = this.plugin.store.items();
    contentEl.addClass("brewin-inventory", "brewin-inventory-modal");
    this.modalEl.addClass("brewin-inventory-window");
    const isItem = "item" in this.target;
    const t = this.target;
    this.titleEl.setText(isItem ? `Move ${(t as { item: Item }).item.name}` : `Rename or move ${(t as { path: string[] }).path.join(" › ")}`);
    if (!isItem) {
      contentEl.createEl("p", {
        cls: "brewin-inventory-sub",
        text: "Everything in this place moves with it. Type a new path to nest it, e.g. Bedroom/Wardrobe.",
      });
    }
    const input = field(contentEl, isItem ? "Place" : "New path", {
      value: isItem ? (t as { item: Item }).item.placeRaw ?? "" : (t as { path: string[] }).path.join("/"),
      placeholder: "Room/Shelf",
      suggest: () => (isItem ? placeChoices(items, (t as { item: Item }).item) : placePaths(items).map((p) => ({ text: p.replace(/\//g, " › "), value: p }))),
    });
    const error = contentEl.createDiv({ cls: "brewin-inventory-error" });
    const row = contentEl.createDiv({ cls: "brewin-inventory-row brewin-inventory-modal-buttons" });
    const ok = row.createEl("button", { cls: "mod-cta brewin-inventory-btn", text: "Move" });
    onClickAsync(ok, error, async () => {
      const next = parsePlace(input.value);
      try {
        if (isItem) {
          const it = (t as { item: Item }).item;
          if (next.kind === "inside" && next.item.toLowerCase() === it.name.toLowerCase()) return void error.setText("Something can't be inside itself.");
          await this.plugin.store.update(it.path, { place: next });
          new Notice(`${it.name} → ${formatPlace(next).replace(/\//g, " › ") || "no place"}`);
        } else {
          if (next.kind !== "path") return void error.setText("A place needs a path, like Bedroom/Wardrobe.");
          const n = await this.plugin.store.movePlace((t as { path: string[] }).path, next.segments);
          new Notice(`Moved ${n} item${n === 1 ? "" : "s"} to ${next.segments.join(" › ")}.`);
        }
        this.close();
      } catch (e) {
        error.setText((e as Error).message);
      }
    });
    window.setTimeout(() => input.focus(), 0);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** "Where is…?": type part of a name, see where it is. */
export class WhereIsModal extends FuzzySuggestModal<Item> {
  private index: Map<string, Item>;
  constructor(app: App, private plugin: BrewinInventoryPlugin, private items: Item[]) {
    super(app);
    this.index = byName(items);
    this.setPlaceholder("Where is…");
  }
  getItems(): Item[] {
    return this.items.filter((i) => statusOf(i) === "owned");
  }
  getItemText(i: Item): string {
    return `${i.name} — ${locationLabel(locate(i, this.index)) || "no place yet"} · ${categoryLabel(i)}`;
  }
  onChooseItem(i: Item): void {
    void this.plugin.openView({ find: i.path });
  }
}

export const placeOfPath = (path: string[]): Place => ({ kind: "path", segments: path });

/** More of a consumable bought: how many, what was paid in all, when and where from. */
export class RestockModal extends Modal {
  constructor(app: App, private plugin: BrewinInventoryPlugin, private item: Item) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    const it = this.item;
    contentEl.addClass("brewin-inventory", "brewin-inventory-modal");
    this.modalEl.addClass("brewin-inventory-window");
    this.titleEl.setText(`Restock ${it.name}`);
    const cur = this.plugin.settings.currency;
    contentEl.createDiv({ cls: "brewin-inventory-hint", text: `Now: ${stockText(it)}.` });
    const grid = contentEl.createDiv({ cls: "brewin-inventory-form" });
    const count = field(grid, "How many", { value: "", inputmode: "numeric", placeholder: "6" });
    const u = unitPrice(it);
    const paid = field(grid, `Paid in all (${cur})`, { value: "", inputmode: "decimal", placeholder: u !== null ? `${money(u, cur)} each last time` : "Optional" });
    const when = field(grid, "When", { value: today(), type: "date" });
    const from = field(grid, "From", { value: it.retailer ?? "", placeholder: "Optional" });
    const error = contentEl.createDiv({ cls: "brewin-inventory-error" });
    const row = contentEl.createDiv({ cls: "brewin-inventory-row brewin-inventory-modal-buttons" });
    row.createEl("button", { cls: "brewin-inventory-btn", text: "Cancel" }).addEventListener("click", () => this.close());
    const ok = row.createEl("button", { cls: "mod-cta brewin-inventory-btn", text: "Restock" });
    onClickAsync(ok, error, async () => {
      const n = Number(count.value.trim());
      if (!Number.isInteger(n) || n < 1) return void error.setText("How many came? A whole number, such as 6.");
      const p = paid.value.trim() ? toNumber(paid.value) : null;
      if (paid.value.trim() && (p === null || p < 0)) return void error.setText("That price isn't a number. Try 7.20.");
      const patch = restockPatch(it, { date: when.value || today(), count: n, paid: p });
      const retailer = from.value.trim();
      await this.plugin.store.update(it.path, { ...patch, ...(retailer && retailer !== it.retailer ? { retailer } : {}) });
      new Notice(`${it.name}: ${stockText({ stock: patch.stock, unit: it.unit })}.`);
      this.close();
    });
    window.setTimeout(() => count.focus(), 0);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/**
 * "Something that gets used up": a switch in the item window and Quick add, and behind it what's left,
 * when it runs low, what one is called and what it's for. `firstBuy` fields (price, quantity, bought)
 * become the first restock of a new consumable; on one with restocks they're hidden.
 */
export function consumableFields(
  app: App,
  parent: HTMLElement,
  it: Item | null,
  items: Item[],
  firstBuy: (HTMLInputElement | HTMLTextAreaElement)[] = [],
): { on: () => boolean; read: (price: number | null, quantity: number, bought: string | null) => ItemPatch | string } {
  const was = !!it && isConsumable(it);
  const lab = parent.createEl("label", { cls: "brewin-inventory-check is-wide" });
  const sw = lab.createEl("input", { type: "checkbox" });
  sw.checked = was;
  lab.createSpan({ text: "Something that gets used up (refills, ink, notebooks…)" });
  const box = parent.createDiv({ cls: "brewin-inventory-form is-wide brewin-inventory-cons" });
  const left = field(box, "Left now", { value: it?.stock != null ? String(it.stock) : "", inputmode: "numeric", placeholder: "Quantity, if empty" });
  const low = field(box, "Running low at", { value: it?.lowAt != null ? String(it.lowAt) : "", inputmode: "numeric", placeholder: "2" });
  const unit = field(box, "One is a", { value: it?.unit ?? "", placeholder: "refill, cartridge, pack" });
  const forIt = field(box, "For", {
    value: it?.forItems.length ? it.forItems.map((f) => `[[${f}]]`).join(", ") : "",
    placeholder: "The pen it goes in",
    suggest: () => items.filter((i) => !isConsumable(i) && statusOf(i) === "owned" && i.path !== it?.path).map((i) => ({ text: i.name, value: `[[${i.name}]]` })),
  });
  forIt.parentElement?.addClass("is-wide");
  const hideFirstBuy = was && !!it?.restocks.length;
  const paint = () => {
    box.toggleClass("brewin-inventory-off", !sw.checked);
    for (const f of firstBuy) f.parentElement?.toggleClass("brewin-inventory-off", sw.checked && hideFirstBuy);
  };
  sw.addEventListener("change", paint);
  paint();
  const whole = (el: HTMLInputElement | HTMLTextAreaElement): number | null | "bad" => {
    const v = el.value.trim();
    if (!v) return null;
    return /^\d+$/.test(v) ? Number(v) : "bad";
  };
  return {
    on: () => sw.checked,
    read: (price, quantity, bought) => {
      if (!sw.checked) return was ? { stock: null, lowAt: null, unit: null, forItems: null } : {};
      const l = whole(left);
      const w = whole(low);
      if (l === "bad" || w === "bad") return "Left now and Running low at are whole numbers, such as 4.";
      const links = forIt.value.split(",").map((s) => s.trim()).filter(Boolean).map((s) => (s.startsWith("[[") ? s : `[[${s}]]`));
      const patch: ItemPatch = { stock: l ?? (was && it ? it.stock : quantity), lowAt: w, unit: unit.value.trim() || null, forItems: links.length ? links : null };
      // A new consumable's first purchase is its first restock.
      if (!it?.restocks.length && (price !== null || bought)) patch.restocks = [formatRestock({ date: bought, count: quantity, paid: price !== null ? price * quantity : null })];
      return patch;
    },
  };
}

/** "Use one of…": pick a consumable, one comes off what's left. */
export class UseOneModal extends FuzzySuggestModal<Item> {
  constructor(app: App, private list: Item[], private pick: (i: Item) => void) {
    super(app);
    this.setPlaceholder("Which one did you use?");
  }
  getItems(): Item[] {
    return this.list;
  }
  getItemText(i: Item): string {
    return `${i.name} · ${stockText(i)}`;
  }
  onChooseItem(i: Item): void {
    this.pick(i);
  }
}
