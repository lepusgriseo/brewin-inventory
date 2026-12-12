import { App, PluginSettingTab, SettingDefinition, SettingDefinitionItem, SettingDefinitionPage } from "obsidian";
import { Defs, Heading, group, grouped, note, settingRow } from "./settingDefs";
import type BrewinInventoryPlugin from "./main";

export interface InventorySettings {
  /** The folder the item notes live in (and its subfolders). */
  folder: string;
  /** The tag that marks an item; `<prefix>/Tech/Device` gives its category. */
  tagPrefix: string;
  /** Other folders to read too; there, only notes with the item tag are items. */
  alsoIn: string[];
  currency: string;
  /** Moving mode: the Moving tab (boxes, what's in them, where they go, labels). */
  moving: boolean;
  /** Return and warranty dates: the Coming up list, the Return by field and the reminders. */
  deadlinesOn: boolean;
  /** Offer a Brewin Planner task when a new return or warranty date is saved. */
  remindOn: boolean;
  /** Days before the date the Planner task shows up. */
  returnLead: number;
  /** Days to send something back after it's delivered: return by is set from the delivery day. */
  returnDays: number;
  warrantyLead: number;
  /** Lent to whom and since when. */
  lendingOn: boolean;
  /** A photo and a receipt per item. */
  photosOn: boolean;
  /** The insurance report and its CSV, on the Spending tab. */
  insuranceOn: boolean;
  /** Category guesses from an item's name and brand. */
  guessesOn: boolean;
  /** Things that get used up: what's left, running low, restocks. */
  consumablesOn: boolean;
  /** Offer a Brewin Planner shopping task when a consumable runs low. */
  shopOn: boolean;
}

export type FeatureSwitch = "moving" | "deadlinesOn" | "lendingOn" | "photosOn" | "insuranceOn" | "guessesOn" | "consumablesOn";

export const DEFAULT_SETTINGS: InventorySettings = {
  folder: "Inventory",
  tagPrefix: "Inventory",
  alsoIn: [],
  currency: "£",
  moving: false,
  deadlinesOn: true,
  remindOn: true,
  returnLead: 3,
  returnDays: 14,
  warrantyLead: 30,
  lendingOn: true,
  photosOn: true,
  insuranceOn: true,
  guessesOn: true,
  consumablesOn: true,
  shopOn: true,
};

const clampInt = (v: unknown, min: number, max: number, d: number) => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : d;
};

export function cleanSettings(raw: unknown): InventorySettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof InventorySettings, unknown>>;
  const str = (v: unknown, d: string) => (typeof v === "string" && v.trim() ? v.trim() : d);
  const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
  const D = DEFAULT_SETTINGS;
  return {
    folder: str(r.folder, D.folder),
    tagPrefix: str(r.tagPrefix, D.tagPrefix).replace(/^#/, ""),
    alsoIn: Array.isArray(r.alsoIn) ? r.alsoIn.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim()) : [],
    currency: typeof r.currency === "string" ? r.currency : D.currency,
    moving: bool(r.moving, D.moving),
    deadlinesOn: bool(r.deadlinesOn, D.deadlinesOn),
    remindOn: bool(r.remindOn, D.remindOn),
    returnLead: clampInt(r.returnLead, 0, 60, D.returnLead),
    returnDays: clampInt(r.returnDays, 0, 365, D.returnDays),
    warrantyLead: clampInt(r.warrantyLead, 0, 365, D.warrantyLead),
    lendingOn: bool(r.lendingOn, D.lendingOn),
    photosOn: bool(r.photosOn, D.photosOn),
    insuranceOn: bool(r.insuranceOn, D.insuranceOn),
    guessesOn: bool(r.guessesOn, D.guessesOn),
    consumablesOn: bool(r.consumablesOn, D.consumablesOn),
    shopOn: bool(r.shopOn, D.shopOn),
  };
}

export class InventorySettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: BrewinInventoryPlugin) {
    super(app, plugin);
  }

  private text(name: string, desc: string | undefined, get: () => string, set: (v: string) => void, placeholder = ""): SettingDefinition {
    return settingRow(name, desc, (row) =>
      row.addText((t) =>
        t.setPlaceholder(placeholder).setValue(get()).onChange(async (v) => {
          set(v);
          await this.plugin.saveSettings();
        }),
      ),
    );
  }

  /** Counted from the delivery day, for things ordered through Brewin Planner's deliveries. */
  private returnDays(): SettingDefinition {
    return this.days("Days to send back a delivery", "When Brewin Planner marks something delivered, Return by is this many days later (14 is the UK cancellation period for things bought online). 0: none.", "returnDays", 365);
  }

  private days(name: string, desc: string, key: "returnLead" | "warrantyLead" | "returnDays", max: number): SettingDefinition {
    const s = this.plugin.settings;
    return settingRow(name, desc, (row) =>
      row.addText((t) => {
        t.inputEl.setAttr("inputmode", "numeric");
        t.setValue(String(s[key])).onChange(async (v) => {
          s[key] = clampInt(v, 0, max, DEFAULT_SETTINGS[key]);
          await this.plugin.saveSettings();
        });
      }),
    );
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    const s = this.plugin.settings;
    const page = (name: string, desc: string, items: Defs, displayValue?: () => string): SettingDefinitionPage => ({
      type: "page",
      name,
      desc,
      ...(displayValue ? { displayValue } : {}),
      items: grouped(items),
    });
    // A row's own condition (if it has one) still applies on top of its feature's switch.
    const onlyWhen = (items: Defs, on: () => boolean): Defs =>
      items.map((d) => {
        if (d instanceof Heading) return d;
        const own = d.visible;
        return { ...d, visible: typeof own === "function" ? () => on() && own() : on };
      });
    // A feature's page: its switch on top, its settings below, shown only while it's on.
    const feature = (key: FeatureSwitch, title: string, desc: string, switchDesc: string, rest: Defs = []): SettingDefinitionPage => {
      const on = () => s[key];
      const sw = settingRow(title.replace(/^\S+\s/, ""), switchDesc, (row) =>
        row.addToggle((t) =>
          t.setValue(s[key]).onChange(async (v) => {
            s[key] = v;
            await this.plugin.saveSettings();
            this.update();
          }),
        ),
      );
      return page(title, desc, [sw, ...onlyWhen(rest, on)], () => (on() ? "On" : "Off"));
    };

    const general = [
      page("📁 Where the items are", "The folder and tag that make a note an item.", [
        note("Each thing is a note: the plugin reads its properties and writes them back when you change something here. Nothing is kept anywhere else."),
        this.text(
          "Items folder",
          "Where the item notes live, subfolders included. A note there is an item if it has the tag below or item properties (place, bought price…).",
          () => s.folder,
          (v) => (s.folder = v.trim() || DEFAULT_SETTINGS.folder),
          "Inventory",
        ),
        this.text(
          "Item tag",
          "The tag that marks an item. Its sub-tags are the categories: Inventory/Tech/Device is Tech / Device.",
          () => s.tagPrefix,
          (v) => (s.tagPrefix = v.trim().replace(/^#/, "") || DEFAULT_SETTINGS.tagPrefix),
          "Inventory",
        ),
        this.text(
          "Also read these folders",
          "Other folders to look in, separated by commas. There, only notes with the item tag count, so another plugin's notes (Brewin Library's paper books, say) show among your things without moving.",
          () => s.alsoIn.join(", "),
          (v) => (s.alsoIn = v.split(",").map((x) => x.trim()).filter(Boolean)),
          "Books",
        ),
      ], () => s.folder),
      page("💷 Money", "How prices are shown.", [this.text("Currency symbol", "Put in front of every amount.", () => s.currency, (v) => (s.currency = v), "£")], () => s.currency),
    ];

    const features = [
      feature("moving", "📦 Moving", "Boxes, what's in each, the room each goes to, and labels to print.", "The Moving tab, and Pack on each item's card. Boxes are items tagged Inventory/Moving/Box."),
      feature("deadlinesOn", "📅 Warranty and returns", "Return and warranty dates, what's coming up, and reminders.", "The Return by field, the Coming up list on the Items tab, and the days left on a card.", [
        settingRow("Remind me in Brewin Planner", "When a new return or warranty date is saved, offer a task for it. Needs Brewin Planner.", (row) =>
          row.addToggle((t) =>
            t.setValue(s.remindOn).onChange(async (v) => {
              s.remindOn = v;
              await this.plugin.saveSettings();
              this.update();
            }),
          ),
        ),
        { ...this.returnDays(), visible: () => true },
        { ...this.days("Days of notice for a return", "The task shows up this many days before the last day to return it.", "returnLead", 60), visible: () => s.remindOn },
        { ...this.days("Days of notice for a warranty", "The task shows up this many days before the warranty ends.", "warrantyLead", 365), visible: () => s.remindOn },
      ]),
      feature("lendingOn", "🤝 Lending", "Lent to whom and since when.", "Lend and Got it back on each card, and the Lent out filter."),
      feature("photosOn", "📷 Photos and receipts", "A picture and a receipt per item.", "The Photo and Receipt fields, the camera in Quick add, and pictures on the cards. Off, the properties stay in the notes."),
      feature("insuranceOn", "🧾 Insurance report", "Value by room, as a note of tables or CSV.", "The report buttons on the Spending tab."),
      feature("consumablesOn", "🖊️ Consumables", "Things that get used up: refills, ink, notebooks, kitchen roll.", "What's left on the card with − and ＋, Restock, Running low in Coming up, and the Consumables and Running low filters. A consumable is an item with a stock number.", [
        settingRow("Add to shopping in Brewin Planner", "When one runs low, offer a task to buy more, with the shopping context. Needs Brewin Planner.", (row) =>
          row.addToggle((t) =>
            t.setValue(s.shopOn).onChange(async (v) => {
              s.shopOn = v;
              await this.plugin.saveSettings();
            }),
          ),
        ),
      ]),
      feature("guessesOn", "★ Category guesses", "Categories guessed from an item's name and brand.", "Learned from the items you've already filed, and shown first in the Category suggestions."),
    ];
    return [group("General", general), group("Features", features)];
  }
}
