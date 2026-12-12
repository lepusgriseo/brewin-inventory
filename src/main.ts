import { Notice, Plugin, WorkspaceLeaf } from "obsidian";
import { ItemModal, WhereIsModal, plannerApi } from "./modals";
import { Ordered, deliveredPatch, orderedPatch } from "./deliveries";
import { parsePlace, placePaths } from "./places";
import { reminderTask } from "./deadlines";
import { InventorySettingTab, InventorySettings, cleanSettings } from "./settings";
import { InventoryStore } from "./store";
import { InventoryView, VIEW_TYPE } from "./view";
import { QuickAddModal } from "./quickAdd";

export default class BrewinInventoryPlugin extends Plugin {
  settings!: InventorySettings;
  store!: InventoryStore;

  /**
   * For other plugins: `app.plugins.plugins["brewin-inventory"].api`. Brewin Planner's deliveries use
   * it to add an item that's on its way, and to say when it was delivered. `version` changes only when
   * something is taken away or changes shape.
   */
  readonly api = {
    version: 1,
    /** A new item, ordered and on its way. Returns its note's path. */
    addItem: async (o: Ordered): Promise<string> => {
      if (!o?.name?.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(o.arriving ?? "")) throw new Error("An item on its way needs a name and the day it's expected.");
      return this.store.create(o.name, orderedPatch(o), this.store.items());
    },
    /**
     * It's arrived: no longer on its way, bought that day unless it has a date, and (with return dates on)
     * the last day to send it back counted from that day, with a Brewin Planner reminder if those are on.
     */
    delivered: async (path: string, o: { date: string; place?: string | null }): Promise<{ returnBy: string | null; reminded: boolean }> => {
      const it = this.store.items().find((i) => i.path === path);
      if (!it) throw new Error("That item isn't in Inventory any more.");
      const s = this.settings;
      const patch = deliveredPatch(it, o.date, s.deadlinesOn ? s.returnDays : null);
      if (o.place?.trim()) patch.place = parsePlace(o.place.trim());
      await this.store.update(path, patch);
      const planner = s.deadlinesOn && s.remindOn && patch.returnBy ? plannerApi(this.app) : null;
      if (planner && patch.returnBy) await planner.addTask(reminderTask(it.name, "return", patch.returnBy, o.date, s.returnLead));
      return { returnBy: patch.returnBy ?? it.returnBy, reminded: !!planner };
    },
    /** The places things are kept, as paths ("Home / Kitchen"). */
    places: (): string[] => placePaths(this.store.items()),
    /** The categories in use, as "Tech / Device". */
    categories: (): string[] => [...new Set(this.store.items().filter((i) => i.category.length).map((i) => i.category.join(" / ")))].sort((a, b) => a.localeCompare(b)),
    /** Opens Inventory on an item. */
    open: (path: string): Promise<void> => this.openView({ find: this.store.items().find((i) => i.path === path)?.name }),
  };

  async onload(): Promise<void> {
    this.settings = cleanSettings(await this.loadData());
    this.store = new InventoryStore(this.app, () => ({ folder: this.settings.folder, tagPrefix: this.settings.tagPrefix, alsoIn: this.settings.alsoIn }));
    // Once the cache has caught up with a note, the copy kept from writing it is dropped.
    this.registerEvent(this.app.metadataCache.on("changed", (f) => this.store.cacheChanged(f.path)));
    this.registerEvent(this.app.vault.on("rename", (_f, old) => this.store.cacheChanged(old)));
    this.registerEvent(this.app.vault.on("delete", (f) => this.store.cacheChanged(f.path)));

    this.registerView(VIEW_TYPE, (leaf: WorkspaceLeaf) => new InventoryView(leaf, this));
    this.addRibbonIcon("package", "Inventory", () => void this.openView());
    this.addCommand({ id: "open", name: "Open Inventory", callback: () => void this.openView() });
    this.addCommand({ id: "add", name: "Add an item", callback: () => new ItemModal(this.app, this, null).open() });
    this.addCommand({ id: "quick-add", name: "Quick add: photo, name and place", callback: () => new QuickAddModal(this.app, this).open() });
    this.addCommand({
      id: "undo",
      name: "Undo the last change",
      checkCallback: (checking) => {
        if (!this.store.undoLabel()) return false;
        if (!checking) void this.undo();
        return true;
      },
    });
    this.addCommand({ id: "where-is", name: "Where is…?", callback: () => new WhereIsModal(this.app, this, this.store.items()).open() });
    this.addSettingTab(new InventorySettingTab(this.app, this));
  }

  /** Undoes the plugin's last change, and says what happened. */
  async undo(): Promise<void> {
    const r = await this.store.undoLast();
    if (!r) return void new Notice("Nothing to undo.");
    if (!r.done) new Notice(`Couldn't undo ${r.label}: ${r.skipped.join(", ")}.`);
    else new Notice(r.skipped.length ? `Undid ${r.label}, but left ${r.skipped.join(", ")}.` : `Undid ${r.label}.`);
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.store.notify();
  }

  /** The Inventory view in a main-area tab; with `find`, opened on that item. */
  async openView(opts: { find?: string } = {}): Promise<void> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    void workspace.revealLeaf(leaf);
    if (opts.find && leaf.view instanceof InventoryView) leaf.view.find(opts.find);
  }
}
