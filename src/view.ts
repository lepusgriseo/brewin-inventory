// The Inventory view: three tabs. Items is a searchable, filterable list; Places is the tree of rooms,
// places and the items that hold other items; Spending is where the money went, by category, place and
// time, and what came back from selling.

import { App, ItemView, Menu, Notice, Platform, TAbstractFile, TFile, WorkspaceLeaf, normalizePath, setIcon } from "obsidian";
import { insuranceCsv, insuranceNote, insuranceRooms } from "./insurance";
import { Item, MISSING_LABEL, categoryLabel, isImageRef, missingFields, money, spentOn, statusOf, topCategory } from "./items";
import { FillModal } from "./fillModal";
import { QuickAddModal } from "./quickAdd";
import { openRef, refSrc } from "./attach";
import { daysBetween, deadlineText, upcoming, whenText } from "./deadlines";
import { PlaceNode, byName, locate, locationLabel, placeTree } from "./places";
import { Bar, byCategory, byPlace, byYear, sales, totals } from "./spending";
import { ItemModal, LendModal, PlaceModal, RestockModal, SoldModal, plannerApi } from "./modals";
import { isConsumable, lowState, needsMore, refillsFor, restocksOf, stockText, unitPrice } from "./consumables";
import { isLent, lentOut, lentText } from "./lending";
import { BoxPicker, newBox, renderMoving } from "./movingTab";
import { isBox } from "./moving";
import { MoreItem, addBtn, iconBtn, moreBtn, showMenuAt, viewBar } from "./bar";
import type BrewinInventoryPlugin from "./main";

export const VIEW_TYPE = "brewin-inventory";

type Tab = "items" | "places" | "spending" | "moving";
type StatusFilter = "owned" | "arriving" | "sold" | "gone" | "all";
type Sort = "name" | "price" | "newest";

const TAB_KEY = "brewin-inventory:tab";
// The open tab is remembered per device and vault, in Obsidian's own local storage.
const loadTab = (app: App): Tab => {
  const v = app.loadLocalStorage(TAB_KEY) as unknown;
  return v === "places" || v === "spending" || v === "moving" ? v : "items";
};
const saveTab = (app: App, t: Tab) => {
  app.saveLocalStorage(TAB_KEY, t);
};

const todayISO = () => window.moment().format("YYYY-MM-DD");
/** "4 Mar 2025"; anything that isn't a whole date is shown as written. */
const inWords = (iso: string | null): string | null => (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? window.moment(iso).format("D MMM YYYY") : iso);
/** " · in 12 days" for a date ahead, " · passed" for one behind. */
const dueIn = (iso: string): string => {
  const d = daysBetween(todayISO(), iso);
  return d < 0 ? " · passed" : ` · ${whenText(d)}`;
};

/** A first-use card: what the thing is, in a few numbered lines, and what to do next. */
function teach(parent: HTMLElement, title: string, steps: [string, string][], actions: [string, () => void, boolean?][]): void {
  const card = parent.createDiv({ cls: "brewin-inventory-teach" });
  card.createDiv({ cls: "brewin-inventory-teach-title", text: title });
  const ol = card.createEl("ol", { cls: "brewin-inventory-teach-steps" });
  for (const [head, text] of steps) {
    const li = ol.createEl("li");
    li.createEl("strong", { text: head });
    li.createSpan({ text: ` ${text}` });
  }
  if (!actions.length) return;
  const row = card.createDiv({ cls: "brewin-inventory-row" });
  for (const [label, fn, cta] of actions) row.createEl("button", { cls: `brewin-inventory-btn${cta ? " mod-cta" : ""}`, text: label }).addEventListener("click", fn);
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export class InventoryView extends ItemView {
  private tab: Tab = loadTab(this.app);
  private query = "";
  private status: StatusFilter = "owned";
  private category = "";
  private room = "";
  private needs = false;
  private lent = false;
  /** Consumables only, or only those running low. */
  private kind: "" | "consumables" | "low" = "";
  private sort: Sort = "name";
  /** The filters are folded on a phone until asked for; the count line says which are on. */
  private filtersOpen = !Platform.isPhone;
  private expanded: string | null = null;
  private openNodes = new Set<string>();
  private openBars = new Set<string>();
  private spendScope: "all" | "owned" = "all";
  private timer: number | null = null;
  private unsubscribe: (() => void) | null = null;

  constructor(leaf: WorkspaceLeaf, private plugin: BrewinInventoryPlugin) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE;
  }
  getDisplayText(): string {
    return "Inventory";
  }
  getIcon(): string {
    return "package";
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("brewin-inventory");
    this.unsubscribe = this.plugin.store.onChange(() => this.renderSoon());
    const touch = (f: TAbstractFile) => {
      if (this.plugin.store.inFolder(f.path)) this.renderSoon();
    };
    this.registerEvent(this.app.metadataCache.on("changed", touch));
    // Focusable, so a click anywhere in it lets the keys below reach it.
    this.contentEl.setAttr("tabindex", "-1");
    // Ctrl/Cmd+Z in the view undoes the plugin's last change; in a text box it stays the box's own.
    this.registerDomEvent(this.contentEl, "keydown", (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "z" || !(e.ctrlKey || e.metaKey) || e.shiftKey) return;
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable) return;
      e.preventDefault();
      void this.plugin.undo();
    });
    this.registerEvent(this.app.vault.on("delete", touch));
    this.registerEvent(this.app.vault.on("rename", (f, old) => (this.plugin.store.inFolder(f.path) || this.plugin.store.inFolder(old)) && this.renderSoon()));
    this.render();
  }

  async onClose(): Promise<void> {
    this.unsubscribe?.();
    if (this.timer !== null) window.clearTimeout(this.timer);
  }

  /** Show one item: the Items tab, searched to it, opened. */
  find(path: string): void {
    const it = this.plugin.store.items().find((i) => i.path === path);
    if (!it) return;
    this.tab = "items";
    this.query = it.name;
    this.status = "all";
    this.category = this.room = "";
    this.needs = this.lent = false;
    this.kind = "";
    this.expanded = path;
    this.render();
  }

  private renderSoon(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = null;
      // Don't redraw under someone typing in the search box.
      const a = activeDocument.activeElement;
      if (a && this.contentEl.contains(a) && a.tagName === "INPUT") return;
      this.render();
    }, 150);
  }

  private get cur(): string {
    return this.plugin.settings.currency;
  }

  render(): void {
    const root = this.contentEl;
    root.empty();
    const items = this.plugin.store.items();
    const index = byName(items);

    const bar = viewBar(root, "Inventory");
    iconBtn(bar, this.plugin.settings.photosOn ? "camera" : "zap", this.plugin.settings.photosOn ? "Quick add: photo, name and place" : "Quick add: name and place", () => new QuickAddModal(this.app, this.plugin).open());
    moreBtn(bar, "More for Inventory", () => {
      const out: MoreItem[] = [];
      const undoLabel = this.plugin.store.undoLabel();
      if (undoLabel) out.push({ title: `Undo ${undoLabel}`, icon: "undo-2", run: () => void this.plugin.undo() });
      if (this.plugin.settings.insuranceOn && items.length) {
        const say = (e: unknown) => void new Notice(e instanceof Error ? e.message : String(e));
        out.push({ title: "Insurance report", icon: "shield", run: () => void this.writeInsurance(items, index).catch(say) });
        out.push({
          title: "Copy insurance table as CSV",
          icon: "copy",
          run: () =>
            void navigator.clipboard
              .writeText(insuranceCsv(insuranceRooms(items, index), index))
              .then(() => new Notice("Insurance table copied as CSV: paste it into a spreadsheet."))
              .catch(say),
        });
      }
      out.push({ title: "Settings", icon: "settings", run: () => this.openSettings() });
      return out;
    });
    if (this.tab === "moving" && this.plugin.settings.moving) addBtn(bar, "New box", () => newBox(this.plugin, items));
    else addBtn(bar, "Add an item", () => new ItemModal(this.app, this.plugin, null).open());

    const tabs = root.createDiv({ cls: "brewin-inventory-tabs", attr: { role: "tablist" } });
    const tabList: [Tab, string][] = [["items", "Items"], ["places", "Places"], ["spending", "Spending"]];
    if (this.plugin.settings.moving) tabList.push(["moving", "Moving"]);
    if (!tabList.some(([id]) => id === this.tab)) this.tab = "items";
    for (const [id, label] of tabList) {
      const b = tabs.createEl("button", {
        cls: `brewin-inventory-tab${this.tab === id ? " is-active" : ""}`,
        text: label,
        attr: { role: "tab", "aria-selected": String(this.tab === id) },
      });
      b.addEventListener("click", () => {
        this.tab = id;
        saveTab(this.app, id);
        this.render();
      });
    }

    if (!items.length && this.tab !== "moving") {
      teach(
        root,
        `Nothing in ${this.plugin.store.folder} yet`,
        [
          ["An item is a note.", `Each thing you own is a note in ${this.plugin.store.folder}, tagged ${this.plugin.store.prefix} (or ${this.plugin.store.prefix}/Tech/Device for a category), with what it cost and when you bought it.`],
          ["A place is a path.", "Where it lives, written as place: Bedroom/Wardrobe. Rooms and the spots in them are made as you go."],
          ["A container is an item.", "Things inside a bag or a box point at it, as place: [[Rucksack]]. Move the rucksack and they go with it."],
        ],
        [
          ["Add your first item", () => new ItemModal(this.app, this.plugin, null).open(), true],
          ["Use another folder", () => this.openSettings()],
        ],
      );
      return;
    }
    const body = root.createDiv({ cls: "brewin-inventory-body" });
    if (this.tab === "items") this.renderItems(body, items, index);
    else if (this.tab === "places") this.renderPlaces(body, items, index);
    else if (this.tab === "moving") renderMoving(body, this.plugin, items, (p) => this.find(p));
    else this.renderSpending(body, items, index);
  }

  // ── Items ────────────────────────────────────────────────────────────────────────────────────────

  private renderItems(body: HTMLElement, items: Item[], index: Map<string, Item>): void {
    const bar = body.createDiv({ cls: "brewin-inventory-toolbar" });
    const search = bar.createEl("input", {
      type: "text",
      cls: "brewin-inventory-input brewin-inventory-search",
      attr: { placeholder: "Search name, brand, place…", "aria-label": "Search items", enterkeyhint: "search" },
    });
    search.value = this.query;
    let listEl: HTMLElement;
    search.addEventListener("input", () => {
      this.query = search.value;
      this.drawList(listEl, items, index);
    });

    const filterBtn = iconBtn(bar, "sliders-horizontal", "Filters and order", () => {
      this.filtersOpen = !this.filtersOpen;
      this.render();
    }, `brewin-inventory-topbar-btn brewin-inventory-filter-btn${this.filtersOn().length ? " is-on" : ""}`);
    filterBtn.setAttr("aria-expanded", String(this.filtersOpen));

    // Return and warranty dates in the next 60 days, soonest first.
    const soon = this.plugin.settings.deadlinesOn ? upcoming(items, todayISO(), 60) : [];
    // And consumables running low, the emptiest first.
    const runningLow = this.plugin.settings.consumablesOn ? items.filter((i) => isConsumable(i) && statusOf(i) === "owned" && needsMore(i)).sort((a, b) => (a.stock ?? 0) - (b.stock ?? 0) || a.name.localeCompare(b.name)) : [];
    if (soon.length || runningLow.length) {
      const strip = body.createDiv({ cls: "brewin-inventory-soon" });
      strip.createDiv({ cls: "brewin-inventory-section-label", text: "Coming up" });
      for (const i of runningLow.slice(0, 5)) {
        const b = strip.createEl("button", { cls: `brewin-inventory-leaf${(i.stock ?? 0) <= 0 ? " is-urgent" : ""}` });
        b.createSpan({ cls: "brewin-inventory-leaf-name", text: `${i.name}: ${(i.stock ?? 0) <= 0 ? "used up" : "running low"}` });
        b.createSpan({ cls: "brewin-inventory-leaf-price", text: stockText(i) });
        b.addEventListener("click", () => this.find(i.path));
      }
      for (const d of soon.slice(0, 5)) {
        const b = strip.createEl("button", { cls: `brewin-inventory-leaf${d.kind === "return" && d.days <= 3 ? " is-urgent" : ""}` });
        b.createSpan({ cls: "brewin-inventory-leaf-name", text: deadlineText(d) });
        b.createSpan({ cls: "brewin-inventory-leaf-price", text: inWords(d.date) ?? "" });
        b.addEventListener("click", () => this.find(d.item.path));
      }
    }

    const filters = body.createDiv({ cls: `brewin-inventory-filters${this.filtersOpen ? "" : " brewin-inventory-off"}` });
    const chips = filters.createDiv({ cls: "brewin-inventory-chips" });
    // On its way only shows while something is: Brewin Planner's deliveries add those.
    const statuses: [StatusFilter, string][] = [["owned", "Owned"], ...(items.some((i) => statusOf(i) === "arriving") || this.status === "arriving" ? [["arriving", "On its way"] as [StatusFilter, string]] : []), ["sold", "Sold"], ["gone", "Gone"], ["all", "All"]];
    for (const [id, label] of statuses) {
      const on = this.status === id;
      const c = chips.createEl("button", { cls: `brewin-inventory-chip${on ? " is-on" : ""}`, text: label, attr: { "aria-pressed": String(on) } });
      c.addEventListener("click", () => {
        this.status = id;
        this.render();
      });
    }
    const needs = chips.createEl("button", {
      cls: `brewin-inventory-chip brewin-inventory-chip-warn${this.needs ? " is-on" : ""}`,
      text: "Missing details",
      attr: { "aria-pressed": String(this.needs) },
    });
    needs.addEventListener("click", () => {
      this.needs = !this.needs;
      this.render();
    });
    // Consumables: shown only while there are any; Running low only while something is.
    const cons = this.plugin.settings.consumablesOn ? items.filter((i) => isConsumable(i) && statusOf(i) === "owned") : [];
    if (!this.plugin.settings.consumablesOn) this.kind = "";
    const low = cons.filter(needsMore);
    const kindChip = (id: "consumables" | "low", label: string, warn = false) => {
      const on = this.kind === id;
      const c = chips.createEl("button", { cls: `brewin-inventory-chip${warn ? " brewin-inventory-chip-warn" : ""}${on ? " is-on" : ""}`, text: label, attr: { "aria-pressed": String(on) } });
      c.addEventListener("click", () => {
        this.kind = on ? "" : id;
        this.render();
      });
    };
    if (cons.length || this.kind === "consumables") kindChip("consumables", `Consumables · ${cons.length}`);
    if (low.length || this.kind === "low") kindChip("low", `Running low · ${low.length}`, true);
    const out = this.plugin.settings.lendingOn ? lentOut(items).length : 0;
    if (!this.plugin.settings.lendingOn) this.lent = false;
    if (out || this.lent) {
      const lent = chips.createEl("button", {
        cls: `brewin-inventory-chip${this.lent ? " is-on" : ""}`,
        text: `Lent out · ${out}`,
        attr: { "aria-pressed": String(this.lent) },
      });
      lent.addEventListener("click", () => {
        this.lent = !this.lent;
        this.render();
      });
    }

    const selects = filters.createDiv({ cls: "brewin-inventory-selects" });
    const select = (label: string, value: string, options: [string, string][], set: (v: string) => void) => {
      const s = selects.createEl("select", { cls: "dropdown brewin-inventory-select", attr: { "aria-label": label } });
      for (const [v, text] of options) s.createEl("option", { text }).value = v;
      s.value = value;
      s.addEventListener("change", () => {
        set(s.value);
        this.render();
      });
    };
    const cats = [...new Set(items.map(topCategory))].sort((a, b) => a.localeCompare(b));
    select("Category", this.category, [["", "Category"], ...cats.map((c): [string, string] => [c, c])], (v) => (this.category = v));
    const rooms = [...new Set(items.map((i) => locate(i, index).places[0]).filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b));
    select("Place", this.room, [["", "Place"], ...rooms.map((r): [string, string] => [r, r]), [":no-place", "No place"]], (v) => (this.room = v));
    select("Sort", this.sort, [["name", "A–Z"], ["price", "Price"], ["newest", "Newest"]], (v) => (this.sort = v as Sort));

    listEl = body.createDiv({ cls: "brewin-inventory-list" });
    this.drawList(listEl, items, index);
  }

  /** What's narrowing or ordering the list, in words, for the line above it. */
  private filtersOn(): string[] {
    const status: Record<StatusFilter, string> = { owned: "", arriving: "on its way", sold: "sold", gone: "gone", all: "sold and gone too" };
    return [
      status[this.status],
      this.kind === "low" ? "running low" : this.kind,
      this.needs ? "missing details" : "",
      this.lent ? "lent out" : "",
      this.category,
      this.room === ":no-place" ? "no place" : this.room,
      this.sort === "price" ? "most spent first" : this.sort === "newest" ? "newest first" : "",
    ].filter(Boolean);
  }

  private filtered(items: Item[], index: Map<string, Item>): Item[] {
    const out = items.filter((i) => {
      const st = statusOf(i);
      if (this.status !== "all" && st !== this.status) return false;
      if (this.category && topCategory(i) !== this.category) return false;
      const loc = locate(i, index);
      if (this.room === ":no-place" ? loc.places.length > 0 || loc.containers.length > 0 : this.room && loc.places[0] !== this.room) return false;
      if (this.lent && !isLent(i)) return false;
      if (this.kind === "consumables" && !isConsumable(i)) return false;
      if (this.kind === "low" && !(isConsumable(i) && needsMore(i))) return false;
      if (this.needs && !missingFields(i).length) return false;
      if (this.query) {
        const words = this.query.toLowerCase().split(/\s+/).filter(Boolean);
        const hay = [i.name, i.brand, i.model, categoryLabel(i), locationLabel(loc), i.comments, i.serial, i.retailer].filter(Boolean).join(" ").toLowerCase();
        if (!words.every((w) => hay.includes(w))) return false;
      }
      return true;
    });
    // What's out reads longest-gone first unless another order was chosen.
    if (this.lent && this.sort === "name") {
      const order = new Map(lentOut(out).map((i, n) => [i.path, n]));
      out.sort((a, b) => (order.get(a.path) ?? 0) - (order.get(b.path) ?? 0));
    }
    if (this.sort === "price") out.sort((a, b) => (spentOn(b) ?? -1) - (spentOn(a) ?? -1) || a.name.localeCompare(b.name));
    else if (this.sort === "newest") out.sort((a, b) => (b.bought ?? "").localeCompare(a.bought ?? "") || a.name.localeCompare(b.name));
    return out;
  }

  private drawList(listEl: HTMLElement, items: Item[], index: Map<string, Item>): void {
    listEl.empty();
    const shown = this.filtered(items, index);
    const sum = shown.reduce((s, i) => s + (spentOn(i) ?? 0), 0);
    const on = this.filtersOn();
    const count = listEl.createDiv({ cls: "brewin-inventory-count" });
    count.createSpan({ cls: "brewin-inventory-count-text", text: [plural(shown.length, "item"), money(sum, this.cur), ...on].join(" · ") });
    const clearAll = () => {
      this.query = this.category = this.room = "";
      this.needs = this.lent = false;
      this.kind = "";
      this.status = "owned";
      this.sort = "name";
      this.render();
    };
    if (this.needs && shown.length) {
      const fill = count.createEl("button", { cls: "brewin-inventory-link-btn", text: "Fill in one by one" });
      fill.addEventListener("click", () => new FillModal(this.app, this.plugin, shown.map((i) => i.path)).open());
    }
    if (on.length || (this.query && !shown.length)) count.createEl("button", { cls: "brewin-inventory-link-btn", text: "Clear" }).addEventListener("click", clearAll);
    if (!shown.length) {
      listEl.createDiv({ cls: "brewin-inventory-empty", text: this.needs ? "Nothing is missing details." : "Nothing matches." });
      return;
    }
    for (const it of shown) this.drawCard(listEl, it, index);
  }

  private drawCard(parent: HTMLElement, it: Item, index: Map<string, Item>): void {
    const st = statusOf(it);
    const open = this.expanded === it.path;
    const card = parent.createDiv({ cls: `brewin-inventory-card is-${st}${open ? " is-open" : ""}` });
    const top = card.createDiv({
      cls: "brewin-inventory-card-top",
      attr: { role: "button", tabindex: "0", "aria-expanded": String(open), "aria-label": `${it.name}, details` },
    });
    const toggle = () => {
      this.expanded = open ? null : it.path;
      const list = parent;
      this.drawList(list, this.plugin.store.items(), byName(this.plugin.store.items()));
    };
    top.addEventListener("click", toggle);
    top.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        toggle();
      }
    });
    const cfg = this.plugin.settings;
    const photoSrc = cfg.photosOn && it.photo && isImageRef(it.photo) ? refSrc(this.app, it.photo, it.path) : null;
    if (photoSrc) {
      card.addClass("has-photo");
      top.createEl("img", { cls: "brewin-inventory-thumb", attr: { src: photoSrc, alt: "", loading: "lazy" } });
    }
    const text = photoSrc ? top.createDiv({ cls: "brewin-inventory-card-text" }) : top;
    const line = text.createDiv({ cls: "brewin-inventory-card-line" });
    line.createSpan({ cls: "brewin-inventory-card-name", text: it.name });
    const spent = spentOn(it);
    line.createSpan({ cls: `brewin-inventory-card-price${spent === null ? " is-missing" : ""}`, text: spent === null ? "no price" : money(spent, this.cur) });
    const loc = locationLabel(locate(it, index));
    const meta = [categoryLabel(it), loc || "no place", it.bought ? it.bought.slice(0, 4) : ""].filter(Boolean).join(" · ");
    const m = text.createDiv({ cls: "brewin-inventory-card-meta" });
    if (st !== "owned") m.createSpan({ cls: `brewin-inventory-badge is-${st}`, text: st === "sold" ? `Sold${it.soldPrice !== null ? ` ${money(it.soldPrice, this.cur)}` : ""}` : st === "arriving" ? `On its way, due ${inWords(it.arriving)}` : "Gone" });
    if (cfg.lendingOn && isLent(it)) m.createSpan({ cls: "brewin-inventory-badge is-lent", text: lentText(it, todayISO()) });
    m.createSpan({ text: meta });
    const cons = cfg.consumablesOn && isConsumable(it);
    if (it.quantity > 1 && !cons) m.createSpan({ cls: "brewin-inventory-qty", text: `×${it.quantity}` });
    if (cons && st === "owned") this.drawStock(card, it);

    if (!open) return;
    if (photoSrc) {
      const big = card.createEl("img", { cls: "brewin-inventory-photo", attr: { src: photoSrc, alt: `Photo of ${it.name}` } });
      big.addEventListener("click", () => it.photo && openRef(this.app, it.photo, it.path));
    }
    const det = card.createDiv({ cls: "brewin-inventory-details" });
    const row = (k: string, v: string | null) => {
      if (!v) return;
      det.createDiv({ cls: "brewin-inventory-dt", text: k });
      det.createDiv({ cls: "brewin-inventory-dd", text: v });
    };
    row("Brand", it.brand);
    row("Model", it.model);
    // A consumable's purchases are summed up below, from its restocks.
    row("Bought", cons ? null : inWords(it.bought));
    row("Price each", !cons && it.price !== null && it.quantity > 1 ? money(it.price, this.cur) : null);
    row("Bought from", it.retailer);
    row("Serial", it.serial);
    row("Warranty", it.warranty ? `${inWords(it.warranty)}${cfg.deadlinesOn ? dueIn(it.warranty) : ""}` : null);
    row("Return by", cfg.deadlinesOn && it.returnBy ? `${inWords(it.returnBy)}${dueIn(it.returnBy)}` : null);
    row("Sold", it.soldDate ? `${inWords(it.soldDate)}${it.soldPrice !== null ? ` for ${money(it.soldPrice, this.cur)}` : ""}` : null);
    row("Comments", it.comments);
    if (cons) {
      const rs = restocksOf(it);
      const u = unitPrice(it);
      row("Low at", it.lowAt !== null ? String(it.lowAt) : null);
      row("Price of one", u !== null ? money(u, this.cur) : null);
      row("Bought", rs.length ? `${rs.length === 1 ? "once" : `${rs.length} times`}, ${rs.reduce((s, r) => s + r.count, 0)} in all${rs[rs.length - 1].date ? `, last on ${inWords(rs[rs.length - 1].date)}` : ""}` : null);
      if (it.forItems.length) this.linkRow(det, "For", it.forItems.map((f) => ({ label: f.split("/").pop() ?? f, path: this.resolve(f, it.path) })));
    }
    // A pen's refills: the consumables that say they're for it.
    const refills = cfg.consumablesOn ? refillsFor(this.plugin.store.items(), it.path).filter((r) => statusOf(r) === "owned") : [];
    if (refills.length) this.linkRow(det, refills.length === 1 ? "Refill" : "Refills", refills.map((r) => ({ label: `${r.name} · ${stockText(r)}`, path: r.path })));
    const missing = missingFields(it).map((m) => MISSING_LABEL[m]);
    if (missing.length && st === "owned") card.createDiv({ cls: "brewin-inventory-missing", text: `Missing: ${missing.join(", ")}` });

    const actions = card.createDiv({ cls: "brewin-inventory-row brewin-inventory-actions" });
    // What's done most often is a button; the rest is under ⋯.
    const act = (label: string, icon: string, fn: () => void) => {
      const b = actions.createEl("button", { cls: "brewin-inventory-btn" });
      setIcon(b.createSpan({ cls: "brewin-inventory-btn-icon" }), icon);
      b.createSpan({ text: label });
      b.addEventListener("click", fn);
    };
    const rest: MoreItem[] = [];
    const more = (title: string, icon: string, run: () => void) => void rest.push({ title, icon, run });
    act("Edit", "pencil", () => new ItemModal(this.app, this.plugin, it).open());
    act("Move", "move", () => new PlaceModal(this.app, this.plugin, { item: it }).open());
    if (this.plugin.settings.moving && st === "owned" && !isBox(it)) more("Pack", "package-plus", () => new BoxPicker(this.app, this.plugin, it, this.plugin.store.items()).open());
    if (cfg.lendingOn && isLent(it)) act("Got it back", "undo-2", () => void this.plugin.store.update(it.path, { lentTo: null, lentDate: null }));
    else if (cfg.lendingOn && st === "owned") more("Lend", "hand-helping", () => new LendModal(this.app, this.plugin, it).open());
    if (cons && st === "owned") {
      act("Restock", "package-plus", () => new RestockModal(this.app, this.plugin, it).open());
      // With Brewin Planner 1.81: order more as a delivery; Delivered raises the stock by itself.
      const planner = plannerApi(this.app);
      const addDelivery = planner?.addDelivery;
      if (addDelivery) more("Order more", "truck", () => addDelivery({ title: it.name, retailer: it.retailer, restock: { path: it.path, name: it.name } }));
      if (planner && cfg.shopOn) more("Add to shopping", "shopping-cart", () => void this.plugin.addToShopping(it));
    }
    if (st === "owned") more("Sold or gone", "hand-coins", () => new SoldModal(this.app, this.plugin, it).open());
    else more("Owned again", "rotate-ccw", () => void this.plugin.store.update(it.path, { active: true, soldDate: null, soldPrice: null }));
    if (cfg.photosOn && it.receipt) {
      const r = it.receipt;
      more("Receipt", "receipt", () => openRef(this.app, r, it.path));
    }
    if (cfg.photosOn && it.photo && !photoSrc) {
      const ph = it.photo;
      more("Photo", "image", () => openRef(this.app, ph, it.path));
    }
    const library = libraryApi(this.app);
    if (library?.isBook?.(it.path)) more("Library", "library", () => void library.open?.(it.path));
    more("Open note", "file-text", () => {
      const f = this.app.vault.getAbstractFileByPath(it.path);
      if (f instanceof TFile) void this.app.workspace.getLeaf("tab").openFile(f);
    });
    moreBtn(actions, `More for ${it.name}`, () => rest, "brewin-inventory-row-btn");
  }

  /** A consumable's line on its card: what's left, − and ＋, and running low said in words. */
  private drawStock(card: HTMLElement, it: Item): void {
    const state = lowState(it);
    const bar = card.createDiv({ cls: `brewin-inventory-stock is-${state ?? "ok"}` });
    const label = bar.createDiv({ cls: "brewin-inventory-stock-text" });
    label.createSpan({ text: stockText(it) });
    if (state === "low") label.createSpan({ cls: "brewin-inventory-badge is-low", text: "Running low" });
    if (state === "out") label.createSpan({ cls: "brewin-inventory-badge is-low", text: "Used up" });
    else if (it.lowAt !== null && state === "ok") label.createSpan({ cls: "brewin-inventory-stock-low", text: `low at ${it.lowAt}` });
    const minus = bar.createEl("button", { cls: "brewin-inventory-btn brewin-inventory-stock-btn", text: "−", attr: { "aria-label": `Use one ${it.name}` } });
    minus.disabled = (it.stock ?? 0) <= 0;
    const plus = bar.createEl("button", { cls: "brewin-inventory-btn brewin-inventory-stock-btn", text: "＋", attr: { "aria-label": `Restock ${it.name}` } });
    minus.addEventListener("click", (e) => {
      e.stopPropagation();
      void this.plugin.useOne(it);
    });
    plus.addEventListener("click", (e) => {
      e.stopPropagation();
      new RestockModal(this.app, this.plugin, it).open();
    });
  }

  /** "For" and "Refills": items as links that open their card here. */
  private linkRow(det: HTMLElement, k: string, links: { label: string; path: string | null }[]): void {
    det.createDiv({ cls: "brewin-inventory-dt", text: k });
    const dd = det.createDiv({ cls: "brewin-inventory-dd" });
    links.forEach((l, n) => {
      if (n) dd.appendText(", ");
      const target = l.path;
      if (!target) return void dd.appendText(l.label);
      const a = dd.createEl("a", { cls: "brewin-inventory-link", text: l.label, href: "#" });
      a.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.find(target);
      });
    });
  }

  /** A `for` link's item path, as Obsidian resolves it. */
  private resolve(target: string, from: string): string | null {
    return this.app.metadataCache.getFirstLinkpathDest(target, from)?.path ?? null;
  }

  // ── Places ───────────────────────────────────────────────────────────────────────────────────────

  private renderPlaces(body: HTMLElement, items: Item[], index: Map<string, Item>): void {
    const owned = items.filter((i) => statusOf(i) === "owned");
    const { roots, nowhere } = placeTree(owned, index);
    if (!roots.length) {
      teach(
        body,
        "No places yet",
        [
          ["Give a thing a place,", "like Bedroom/Wardrobe: the room first, then the spot in it. The tree here builds itself from those."],
          ["Put things inside things.", "A charger in a rucksack has place: [[Rucksack]]; the rucksack has the room. Then it shows under the rucksack here."],
        ],
        nowhere.length ? [[`Give ${nowhere[0].name} a place`, () => new PlaceModal(this.app, this.plugin, { item: nowhere[0] }).open(), true]] : [],
      );
    } else if (!owned.some((i) => i.place.kind === "inside")) {
      body.createDiv({ cls: "brewin-inventory-hint", text: "Tip: things can go inside other things. Set a charger's place to [[Rucksack]] and it moves when the rucksack does." });
    }
    const tree = body.createDiv({ cls: "brewin-inventory-tree", attr: { role: "tree" } });
    for (const r of roots) this.drawNode(tree, r, 0);
    if (nowhere.length) {
      const sec = body.createDiv({ cls: "brewin-inventory-nowhere" });
      sec.createDiv({ cls: "brewin-inventory-section-label", text: `No place yet · ${nowhere.length}` });
      for (const it of nowhere) {
        const b = sec.createEl("button", { cls: "brewin-inventory-leaf", attr: { "aria-label": `Give ${it.name} a place` } });
        b.createSpan({ cls: "brewin-inventory-leaf-name", text: it.name });
        b.createSpan({ cls: "brewin-inventory-leaf-action", text: "Set place" });
        b.addEventListener("click", () => new PlaceModal(this.app, this.plugin, { item: it }).open());
      }
    }
  }

  private drawNode(parent: HTMLElement, node: PlaceNode, depth: number): void {
    const key = node.path.join("/");
    const open = this.openNodes.has(key);
    const row = parent.createDiv({ cls: `brewin-inventory-node${node.container ? " is-container" : ""}`, attr: { role: "treeitem", "aria-expanded": String(open) } });
    row.style.setProperty("--brewin-inventory-depth", String(depth));
    const main = row.createDiv({ cls: "brewin-inventory-node-main", attr: { role: "button", tabindex: "0" } });
    const caret = main.createSpan({ cls: "brewin-inventory-caret" });
    setIcon(caret, open ? "chevron-down" : "chevron-right");
    if (node.container) {
      const ic = main.createSpan({ cls: "brewin-inventory-node-icon" });
      setIcon(ic, "package");
    }
    main.createSpan({ cls: "brewin-inventory-node-name", text: node.name });
    main.createSpan({ cls: "brewin-inventory-node-sum", text: `${node.count} · ${money(node.value, this.cur)}` });
    const toggle = () => {
      if (open) this.openNodes.delete(key);
      else this.openNodes.add(key);
      this.render();
    };
    main.addEventListener("click", toggle);
    main.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        toggle();
      }
    });
    const more = row.createEl("button", { cls: "clickable-icon brewin-inventory-row-btn", attr: { "aria-label": `${node.name}: more`, "aria-haspopup": "menu" } });
    setIcon(more, "more-horizontal");
    more.addEventListener("click", (e) => {
      const menu = new Menu();
      if (node.container) {
        const holder = node.container;
        menu.addItem((m) => m.setTitle(`Add an item inside ${holder.name}`).setIcon("plus").onClick(() => new ItemModal(this.app, this.plugin, null, { place: `[[${holder.name}]]` }).open()));
        menu.addItem((m) => m.setTitle(`Show ${holder.name}`).setIcon("search").onClick(() => this.find(holder.path)));
      } else {
        menu.addItem((m) => m.setTitle("Add an item here").setIcon("plus").onClick(() => new ItemModal(this.app, this.plugin, null, { place: key }).open()));
        menu.addItem((m) => m.setTitle("Quick add here").setIcon("camera").onClick(() => new QuickAddModal(this.app, this.plugin, key).open()));
        menu.addItem((m) => m.setTitle("Rename or move…").setIcon("pencil").onClick(() => new PlaceModal(this.app, this.plugin, { path: node.path }).open()));
      }
      showMenuAt(menu, e);
    });
    if (!open) return;
    for (const c of node.children) this.drawNode(parent, c, depth + 1);
    for (const it of node.items) {
      const leaf = parent.createEl("button", { cls: "brewin-inventory-leaf" });
      leaf.style.setProperty("--brewin-inventory-depth", String(depth + 1));
      leaf.createSpan({ cls: "brewin-inventory-leaf-name", text: it.name });
      const s = spentOn(it);
      leaf.createSpan({ cls: `brewin-inventory-leaf-price${s === null ? " is-missing" : ""}`, text: s === null ? "—" : money(s, this.cur) });
      leaf.addEventListener("click", () => this.find(it.path));
    }
  }

  // ── Spending ─────────────────────────────────────────────────────────────────────────────────────

  private renderSpending(body: HTMLElement, items: Item[], index: Map<string, Item>): void {
    const scoped = this.spendScope === "owned" ? items.filter((i) => statusOf(i) === "owned") : items;
    const chips = body.createDiv({ cls: "brewin-inventory-tabs brewin-inventory-scope" });
    for (const [id, label] of [["all", "Everything bought"], ["owned", "Owned now"]] as ["all" | "owned", string][]) {
      const on = this.spendScope === id;
      const c = chips.createEl("button", { cls: `brewin-inventory-tab${on ? " is-active" : ""}`, text: label, attr: { "aria-pressed": String(on) } });
      c.addEventListener("click", () => {
        this.spendScope = id;
        this.render();
      });
    }

    const t = totals(scoped);
    if (!scoped.some((i) => i.price !== null)) {
      teach(
        body,
        "No prices yet",
        [
          ["Add what you paid", "to an item (Edit, then Price each) and it shows here, by category, by room and by year."],
          ["Several of a thing?", "Give the price of one and the quantity: the total is worked out."],
        ],
        [["Fill in prices one by one", () => this.showMissing(), true]],
      );
      return;
    }
    const tiles = body.createDiv({ cls: "brewin-inventory-tiles" });
    const tile = (label: string, value: string, note?: string) => {
      const el = tiles.createDiv({ cls: "brewin-inventory-tile" });
      el.createDiv({ cls: "brewin-inventory-tile-label", text: label });
      el.createDiv({ cls: "brewin-inventory-tile-value", text: value });
      if (note) el.createDiv({ cls: "brewin-inventory-tile-note", text: note });
    };
    tile("Spent", money(t.spent, this.cur), plural(scoped.length, "item"));
    if (this.spendScope === "all") {
      tile("Got back", money(t.gotBack, this.cur), plural(t.sold, "sale"));
      tile("Net cost", money(t.net, this.cur), "after sales");
    }
    const unpriced = scoped.filter((i) => i.price === null).length;
    if (unpriced) {
      const warn = body.createDiv({ cls: "brewin-inventory-missing brewin-inventory-row" });
      warn.createSpan({ text: `${plural(unpriced, "item has", "items have")} no price, so these totals are low.` });
      const show = warn.createEl("button", { cls: "brewin-inventory-link-btn", text: "Show them" });
      show.addEventListener("click", () => this.showMissing(this.spendScope === "owned" ? "owned" : "all"));
    }

    // Stacked on a phone, two columns in a wide pane (styles.css).
    const cols = body.createDiv({ cls: "brewin-inventory-sections" });
    this.barSection(cols, "By category", "cat", byCategory(scoped));
    this.barSection(cols, "By place", "place", byPlace(scoped, index), "What's in each room now: owned items only.");
    this.barSection(cols, "Over time", "year", byYear(scoped), "By the date bought. Tap a year for its months.");

    const sold = sales(scoped);
    if (this.spendScope === "all") {
      const sec = cols.createDiv({ cls: "brewin-inventory-section" });
      sec.createEl("h3", { text: "Sold" });
      if (!sold.length) {
        sec.createDiv({ cls: "brewin-inventory-empty brewin-inventory-empty-small", text: "Nothing sold yet. Use “Sold or gone” on an item to record a sale." });
      } else {
        for (const s of sold) {
          const r = sec.createDiv({ cls: "brewin-inventory-sale" });
          r.createSpan({ cls: "brewin-inventory-sale-name", text: s.item.name });
          r.createSpan({
            cls: "brewin-inventory-sale-nums",
            text: [s.paid !== null ? `paid ${money(s.paid, this.cur)}` : "", s.gotBack !== null ? `got ${money(s.gotBack, this.cur)}` : "", s.net !== null ? `cost ${money(s.net, this.cur)}` : ""]
              .filter(Boolean)
              .join(" · "),
          });
        }
      }
    }
  }

  /** The Items tab, filtered to what's missing details. */
  private showMissing(status: StatusFilter = "owned"): void {
    this.tab = "items";
    this.status = status;
    this.needs = true;
    this.lent = false;
    this.query = this.category = this.room = "";
    saveTab(this.app, "items");
    this.render();
  }

  private openSettings(): void {
    const s = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
    s?.open();
    s?.openTabById(this.plugin.manifest.id);
  }

  /** Writes (or rewrites) "Insurance report" in the items folder and opens it. */
  private async writeInsurance(items: Item[], index: Map<string, Item>): Promise<void> {
    const path = normalizePath(`${this.plugin.store.folder}/Insurance report.md`);
    const text = insuranceNote(insuranceRooms(items, index), index, this.cur, todayISO());
    const f = this.app.vault.getAbstractFileByPath(path);
    if (f instanceof TFile) await this.app.vault.modify(f, text);
    const file = f instanceof TFile ? f : await this.app.vault.create(path, text);
    await this.app.workspace.getLeaf("tab").openFile(file, { state: { mode: "preview" } });
    new Notice("Insurance report written. Export to PDF from its ⋯ menu to send it.");
  }

  private barSection(body: HTMLElement, title: string, id: string, bars: Bar[], note?: string): void {
    const sec = body.createDiv({ cls: "brewin-inventory-section" });
    sec.createEl("h3", { text: title });
    if (note) sec.createDiv({ cls: "brewin-inventory-hint", text: note });
    const max = Math.max(1, ...bars.map((b) => b.value));
    const draw = (parent: HTMLElement, list: Bar[], depth: number, scale: number) => {
      for (const b of list) {
        const key = `${id}:${depth}:${b.key}`;
        const open = this.openBars.has(key);
        const can = !!b.children?.length;
        const row = parent.createDiv({ cls: `brewin-inventory-bar${can ? " can-open" : ""}` });
        row.style.setProperty("--brewin-inventory-depth", String(depth));
        if (can) {
          row.setAttr("role", "button");
          row.setAttr("tabindex", "0");
          row.setAttr("aria-expanded", String(open));
          const flip = () => {
            if (open) this.openBars.delete(key);
            else this.openBars.add(key);
            this.render();
          };
          row.addEventListener("click", flip);
          row.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              flip();
            }
          });
        }
        const label = row.createDiv({ cls: "brewin-inventory-bar-label" });
        if (can) {
          const c = label.createSpan({ cls: "brewin-inventory-caret" });
          setIcon(c, open ? "chevron-down" : "chevron-right");
        }
        label.createSpan({ text: b.label });
        const track = row.createDiv({ cls: "brewin-inventory-bar-track" });
        const fill = track.createDiv({ cls: "brewin-inventory-bar-fill" });
        fill.style.width = `${Math.max(b.value > 0 ? 2 : 0, (b.value / scale) * 100)}%`;
        const v = row.createDiv({ cls: "brewin-inventory-bar-value" });
        v.createSpan({ text: money(b.value, this.cur) });
        v.createSpan({ cls: "brewin-inventory-bar-count", text: ` · ${b.count}${b.unpriced ? ` (${b.unpriced} no price)` : ""}` });
        if (open && b.children) draw(parent, b.children, depth + 1, Math.max(1, ...b.children.map((c) => c.value)));
      }
    };
    draw(sec, bars, 0, max);
  }
}

/** Brewin Library, when it's installed: a book item opens there, on its shelf. */
function libraryApi(app: App): { isBook?: (path: string) => boolean; open?: (path?: string) => Promise<void> } | null {
  const plugins = (app as unknown as { plugins?: { plugins?: Record<string, { api?: { isBook?: (path: string) => boolean; open?: (path?: string) => Promise<void> } }> } }).plugins?.plugins;
  return plugins?.["brewin-library"]?.api ?? null;
}
