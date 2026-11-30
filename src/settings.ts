import { App, PluginSettingTab, Setting } from "obsidian";
import type BrewinInventoryPlugin from "./main";

export interface InventorySettings {
  /** The folder the item notes live in (and its subfolders). */
  folder: string;
  /** The tag that marks an item; `<prefix>/Tech/Device` gives its category. */
  tagPrefix: string;
  currency: string;
}

export const DEFAULT_SETTINGS: InventorySettings = { folder: "Inventory", tagPrefix: "Inventory", currency: "£" };

export function cleanSettings(raw: unknown): InventorySettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<InventorySettings>;
  const str = (v: unknown, d: string) => (typeof v === "string" && v.trim() ? v.trim() : d);
  return {
    folder: str(r.folder, DEFAULT_SETTINGS.folder),
    tagPrefix: str(r.tagPrefix, DEFAULT_SETTINGS.tagPrefix).replace(/^#/, ""),
    currency: typeof r.currency === "string" ? r.currency : DEFAULT_SETTINGS.currency,
  };
}

export class InventorySettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: BrewinInventoryPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    const s = this.plugin.settings;
    new Setting(containerEl)
      .setName("Items folder")
      .setDesc("Where the item notes live, subfolders included. A note there is an item if it has the tag below or item properties (place, bought price…).")
      .addText((t) =>
        t.setPlaceholder("Inventory").setValue(s.folder).onChange(async (v) => {
          s.folder = v.trim() || DEFAULT_SETTINGS.folder;
          await this.plugin.saveSettings();
        }),
      );
    new Setting(containerEl)
      .setName("Item tag")
      .setDesc("The tag that marks an item. Its sub-tags are the categories: Inventory/Tech/Device is Tech / Device.")
      .addText((t) =>
        t.setPlaceholder("Inventory").setValue(s.tagPrefix).onChange(async (v) => {
          s.tagPrefix = v.trim().replace(/^#/, "") || DEFAULT_SETTINGS.tagPrefix;
          await this.plugin.saveSettings();
        }),
      );
    new Setting(containerEl)
      .setName("Currency symbol")
      .addText((t) =>
        t.setPlaceholder("£").setValue(s.currency).onChange(async (v) => {
          s.currency = v;
          await this.plugin.saveSettings();
        }),
      );
  }
}
