# Brewin Inventory

The things you own, where they are, and what they cost. Every item is an ordinary note with properties.
The plugin reads them and gives you three tabs:

- **Items**: search by name, brand, place, serial or comment. Filter Owned / Sold / Gone, by category or room, or by **Missing details** (no price, place or date bought). Tap a card for its details and Edit · Move · Sold or gone · Note.
- **Places**: rooms, places inside rooms, and items inside other items (the 📦 rows), with counts and value. From a room's ⋯ menu you can **Rename or move** it (everything in it moves too), or add an item there.
- **Spending**: what you spent, what came back from sales and the net cost. Below that, bars by category (tap for sub-categories), by place and by year (tap for months), and the list of sales. **Owned now** limits it to what you still have.

Commands: **Open Inventory**, **Add an item**, **Where is…?** The package icon in the ribbon opens the view.

## The notes

Any note in the items folder (subfolders included) is an item if it has the item tag or one of the item properties.

```yaml
tags:
  - Inventory/Tech/Device    # the category is what follows the tag: Tech / Device
quantity: 1
bought date: 2024-03-02
bought price: 89.99          # each; the total is price × quantity
sold date:                   # filled in by "Sold or gone"
sold price:
brand: "[[Peak Design]]"     # text or a link
place: Bedroom/Wardrobe      # rooms and places, separated by /
active: true                 # false = given away or lost
comments:
```

**place** is either a path (`Office`, `Bedroom/Wardrobe/Top shelf`) or a link to another item: `"[[Camera Bag]]"` means *inside the camera bag*. The plugin follows the link to where that item is, so moving the bag moves what's in it. Optional properties are `model`, `serial`, `retailer`, `receipt`, `warranty until`, `color`, `size` and `material`.

New items get the same properties, in the same order, and go in the folder where most items of their category already are. The folder's own note (`Inventory/Inventory.md`) is its hub and is never counted as an item.

## Settings

- **Items folder**: where the item notes live (default `Inventory`).
- **Item tag**: default `Inventory`. Its sub-tags are the categories.
- **Currency symbol**: default `£`.

## Vault access

Inventory reads only the notes in its items folder, by walking that folder; it never lists the rest
of the vault.

## Installing

In Obsidian, open *Settings → Community plugins → Browse* and search for **Brewin Inventory**. Until it
is listed there, install it from this repository with [BRAT](https://github.com/TfTHacker/obsidian42-brat),
or copy `main.js`, `manifest.json` and `styles.css` from the latest release into
`<vault>/.obsidian/plugins/brewin-inventory/` and enable it.

## Building

```sh
npm install
npm test        # the pure logic: reading items, places, spending, YAML
npm run build   # type-checks, then bundles main.js
```

`src/items.ts`, `src/places.ts`, `src/spending.ts` and `src/yaml.ts` are pure and tested. `src/store.ts` reads and writes the notes; the view and dialogs are in `src/view.ts` and `src/modals.ts`.
