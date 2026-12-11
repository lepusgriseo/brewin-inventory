import { Notice, Plugin, WorkspaceLeaf } from "obsidian";
import { ItemModal, WhereIsModal } from "./modals";
import { InventorySettingTab, InventorySettings, cleanSettings } from "./settings";
import { InventoryStore } from "./store";
import { InventoryView, VIEW_TYPE } from "./view";
import { QuickAddModal } from "./quickAdd";

export default class BrewinInventoryPlugin extends Plugin {
  settings!: InventorySettings;
  store!: InventoryStore;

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
