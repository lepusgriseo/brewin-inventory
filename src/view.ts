// The Inventory view: three tabs. Items is a searchable, filterable list; Places is the tree of rooms,
// places and the items that hold other items; Spending is where the money went, by category, place and
// time, and what came back from selling.

import { App, ItemView, Menu, TAbstractFile, TFile, WorkspaceLeaf, setIcon } from "obsidian";
import { Item, categoryLabel, money, spentOn, statusOf, topCategory } from "./items";
import { PlaceNode, byName, locate, locationLabel, placeTree } from "./places";
import { Bar, byCategory, byPlace, byYear, sales, totals } from "./spending";
import { ItemModal, PlaceModal, SoldModal } from "./modals";
import type BrewinInventoryPlugin from "./main";

export const VIEW_TYPE = "brewin-inventory";

type Tab = "items" | "places" | "spending";
type StatusFilter = "owned" | "sold" | "gone" | "all";
type Sort = "name" | "price" | "newest";

const TAB_KEY = "brewin-inventory:tab";
// The open tab is remembered per device and vault, in Obsidian's own local storage.
const loadTab = (app: App): Tab => {
  const v = app.loadLocalStorage(TAB_KEY) as unknown;
  return v === "places" || v === "spending" ? v : "items";
};
const saveTab = (app: App, t: Tab) => {
  app.saveLocalStorage(TAB_KEY, t);
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export class InventoryView extends ItemView {
  private tab: Tab = loadTab(this.app);
  private query = "";
  private status: StatusFilter = "owned";
  private category = "";
  private room = "";
  private needs = false;
  private sort: Sort = "name";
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
    this.needs = false;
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
    const t = totals(items);

    const head = root.createDiv({ cls: "brewin-inventory-head" });
    const titles = head.createDiv({ cls: "brewin-inventory-titles" });
    titles.createDiv({ cls: "brewin-inventory-title", text: "Inventory" });
    titles.createDiv({ cls: "brewin-inventory-sub", text: `${money(t.spent, this.cur)} spent · ${plural(t.owned, "item")} owned` });
    const add = head.createEl("button", { cls: "mod-cta brewin-inventory-btn", text: "＋ Add" });
    add.addEventListener("click", () => new ItemModal(this.app, this.plugin, null).open());

    const tabs = root.createDiv({ cls: "brewin-inventory-tabs", attr: { role: "tablist" } });
    for (const [id, label] of [["items", "Items"], ["places", "Places"], ["spending", "Spending"]] as [Tab, string][]) {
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

    if (!items.length) {
      const empty = root.createDiv({ cls: "brewin-inventory-empty" });
      empty.createEl("p", { text: `No items in ${this.plugin.store.folder} yet.` });
      empty.createEl("p", { text: "Add one, or change the items folder in the plugin's settings." });
      return;
    }
    const body = root.createDiv({ cls: "brewin-inventory-body" });
    if (this.tab === "items") this.renderItems(body, items, index);
    else if (this.tab === "places") this.renderPlaces(body, items, index);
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

    const chips = body.createDiv({ cls: "brewin-inventory-chips" });
    for (const [id, label] of [["owned", "Owned"], ["sold", "Sold"], ["gone", "Gone"], ["all", "All"]] as [StatusFilter, string][]) {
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

    const selects = body.createDiv({ cls: "brewin-inventory-selects" });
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
    select("Category", this.category, [["", "All categories"], ...cats.map((c): [string, string] => [c, c])], (v) => (this.category = v));
    const rooms = [...new Set(items.map((i) => locate(i, index).places[0]).filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b));
    select("Place", this.room, [["", "All places"], ...rooms.map((r): [string, string] => [r, r]), [":no-place", "No place"]], (v) => (this.room = v));
    select("Sort", this.sort, [["name", "A–Z"], ["price", "Most spent"], ["newest", "Newest"]], (v) => (this.sort = v as Sort));

    listEl = body.createDiv({ cls: "brewin-inventory-list" });
    this.drawList(listEl, items, index);
  }

  private filtered(items: Item[], index: Map<string, Item>): Item[] {
    const out = items.filter((i) => {
      const st = statusOf(i);
      if (this.status !== "all" && st !== this.status) return false;
      if (this.category && topCategory(i) !== this.category) return false;
      const loc = locate(i, index);
      if (this.room === ":no-place" ? loc.places.length > 0 || loc.containers.length > 0 : this.room && loc.places[0] !== this.room) return false;
      if (this.needs && !(i.price === null || i.place.kind === "none" || !i.bought)) return false;
      if (this.query) {
        const words = this.query.toLowerCase().split(/\s+/).filter(Boolean);
        const hay = [i.name, i.brand, i.model, categoryLabel(i), locationLabel(loc), i.comments, i.serial, i.retailer].filter(Boolean).join(" ").toLowerCase();
        if (!words.every((w) => hay.includes(w))) return false;
      }
      return true;
    });
    if (this.sort === "price") out.sort((a, b) => (spentOn(b) ?? -1) - (spentOn(a) ?? -1) || a.name.localeCompare(b.name));
    else if (this.sort === "newest") out.sort((a, b) => (b.bought ?? "").localeCompare(a.bought ?? "") || a.name.localeCompare(b.name));
    return out;
  }

  private drawList(listEl: HTMLElement, items: Item[], index: Map<string, Item>): void {
    listEl.empty();
    const shown = this.filtered(items, index);
    const sum = shown.reduce((s, i) => s + (spentOn(i) ?? 0), 0);
    listEl.createDiv({ cls: "brewin-inventory-count", text: `${plural(shown.length, "item")} · ${money(sum, this.cur)}` });
    if (!shown.length) {
      listEl.createDiv({ cls: "brewin-inventory-empty", text: "Nothing matches." });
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
    const line = top.createDiv({ cls: "brewin-inventory-card-line" });
    line.createSpan({ cls: "brewin-inventory-card-name", text: it.name });
    const spent = spentOn(it);
    line.createSpan({ cls: `brewin-inventory-card-price${spent === null ? " is-missing" : ""}`, text: spent === null ? "no price" : money(spent, this.cur) });
    const loc = locationLabel(locate(it, index));
    const meta = [categoryLabel(it), loc || "no place", it.bought ? it.bought.slice(0, 4) : ""].filter(Boolean).join(" · ");
    const m = top.createDiv({ cls: "brewin-inventory-card-meta" });
    if (st !== "owned") m.createSpan({ cls: `brewin-inventory-badge is-${st}`, text: st === "sold" ? `Sold${it.soldPrice !== null ? ` ${money(it.soldPrice, this.cur)}` : ""}` : "Gone" });
    m.createSpan({ text: meta });
    if (it.quantity > 1) m.createSpan({ cls: "brewin-inventory-qty", text: `×${it.quantity}` });

    if (!open) return;
    const det = card.createDiv({ cls: "brewin-inventory-details" });
    const row = (k: string, v: string | null) => {
      if (!v) return;
      det.createDiv({ cls: "brewin-inventory-dt", text: k });
      det.createDiv({ cls: "brewin-inventory-dd", text: v });
    };
    row("Brand", it.brand);
    row("Model", it.model);
    row("Bought", it.bought);
    row("Price each", it.price !== null && it.quantity > 1 ? money(it.price, this.cur) : null);
    row("Bought from", it.retailer);
    row("Serial", it.serial);
    row("Warranty", it.warranty);
    row("Sold", it.soldDate ? `${it.soldDate}${it.soldPrice !== null ? ` for ${money(it.soldPrice, this.cur)}` : ""}` : null);
    row("Comments", it.comments);
    const missing = [it.price === null ? "price" : "", it.place.kind === "none" ? "place" : "", !it.bought ? "date bought" : ""].filter(Boolean);
    if (missing.length && st === "owned") card.createDiv({ cls: "brewin-inventory-missing", text: `Missing: ${missing.join(", ")}` });

    const actions = card.createDiv({ cls: "brewin-inventory-row brewin-inventory-actions" });
    const act = (label: string, icon: string, fn: () => void, cta = false) => {
      const b = actions.createEl("button", { cls: `brewin-inventory-btn${cta ? " mod-cta" : ""}` });
      const i = b.createSpan({ cls: "brewin-inventory-btn-icon" });
      setIcon(i, icon);
      b.createSpan({ text: label });
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        fn();
      });
    };
    act("Edit", "pencil", () => new ItemModal(this.app, this.plugin, it).open());
    act("Move", "move", () => new PlaceModal(this.app, this.plugin, { item: it }).open());
    if (st === "owned") act("Sold or gone", "hand-coins", () => new SoldModal(this.app, this.plugin, it).open());
    else act("Owned again", "rotate-ccw", () => void this.plugin.store.update(it.path, { active: true, soldDate: null, soldPrice: null }));
    act("Note", "file-text", () => {
      const f = this.app.vault.getAbstractFileByPath(it.path);
      if (f instanceof TFile) void this.app.workspace.getLeaf("tab").openFile(f);
    });
  }

  // ── Places ───────────────────────────────────────────────────────────────────────────────────────

  private renderPlaces(body: HTMLElement, items: Item[], index: Map<string, Item>): void {
    const owned = items.filter((i) => statusOf(i) === "owned");
    const { roots, nowhere } = placeTree(owned, index);
    body.createDiv({
      cls: "brewin-inventory-hint",
      text: "Places come from each item's place. Rename or nest a place from its ⋯ menu and everything in it moves too.",
    });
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
    const more = row.createEl("button", { cls: "clickable-icon brewin-inventory-icon-btn", attr: { "aria-label": `${node.name}: more` } });
    setIcon(more, "more-horizontal");
    more.addEventListener("click", (e) => {
      const menu = new Menu();
      if (node.container) {
        const holder = node.container;
        menu.addItem((m) => m.setTitle(`Add an item inside ${holder.name}`).setIcon("plus").onClick(() => new ItemModal(this.app, this.plugin, null, { place: `[[${holder.name}]]` }).open()));
        menu.addItem((m) => m.setTitle(`Show ${holder.name}`).setIcon("search").onClick(() => this.find(holder.path)));
      } else {
        menu.addItem((m) => m.setTitle("Add an item here").setIcon("plus").onClick(() => new ItemModal(this.app, this.plugin, null, { place: key }).open()));
        menu.addItem((m) => m.setTitle("Rename or move…").setIcon("pencil").onClick(() => new PlaceModal(this.app, this.plugin, { path: node.path }).open()));
      }
      menu.showAtMouseEvent(e);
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
    const chips = body.createDiv({ cls: "brewin-inventory-chips" });
    for (const [id, label] of [["all", "Everything bought"], ["owned", "Owned now"]] as ["all" | "owned", string][]) {
      const on = this.spendScope === id;
      const c = chips.createEl("button", { cls: `brewin-inventory-chip${on ? " is-on" : ""}`, text: label, attr: { "aria-pressed": String(on) } });
      c.addEventListener("click", () => {
        this.spendScope = id;
        this.render();
      });
    }

    const t = totals(scoped);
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
      const show = warn.createEl("button", { cls: "brewin-inventory-btn", text: "Show them" });
      show.addEventListener("click", () => {
        this.tab = "items";
        this.status = this.spendScope === "owned" ? "owned" : "all";
        this.needs = true;
        this.query = this.category = this.room = "";
        saveTab(this.app, "items");
        this.render();
      });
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
