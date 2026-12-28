# Brewin Inventory

The things you own, where they are and what they cost. Every item is an ordinary note with
properties, and the plugin gives you the lists, places and totals.

---

## At a glance

- [**Items**](#items): search and filter everything you own, sold or gave away.
- [**Places**](#places): rooms, places inside rooms, and things inside other things.
- [**Spending**](#spending): what you spent, what came back from sales and the net cost.
- [**Quick add**](#quick-add): a photo, a name and a place, for walking round with a phone.
- [**Warranty and returns**](#warranty-and-returns): the dates coming up, with reminders.
- [**Lending**](#lending): who has what, and since when.
- [**Insurance report**](#insurance-report): value by room, as a note or a spreadsheet.
- [**Moving house**](#moving-house): pack boxes, print labels, unpack into rooms.
- [**Consumables**](#consumables): refills, ink and notebooks: what's left, running low, and restocks.
- [**Deliveries**](#deliveries): things ordered and on their way, from Brewin Planner.
- [**Undo**](#undo) for every change.

## Installing

In Obsidian, go to *Settings → Community plugins → Browse*, search for **Brewin Inventory**, then
install and enable it.

To install by hand, copy `main.js`, `manifest.json` and `styles.css` from the latest release into
`<vault>/.obsidian/plugins/brewin-inventory/`.

## Getting started

1. Open it from the package icon in the ribbon.
2. Press the camera button and add a few things.
3. Already have notes about your things? Point *Settings → Where the items are* at their folder.

---

## Features in more detail

Each section says what the feature is for. Open **More** for the details.

### Items

Search by name, brand, place, serial or comment. Tap an item for its details, then **Edit** or
**Move** it. Lending, selling and the rest are under its ⋯.

<details><summary>More</summary>

- The filters and the order are behind the button beside the search box. The line above the list says which
  are on, and **Clear** takes them off.
- Filter by Owned / Sold / Gone, category, room, **Lent out** or **Missing details** (no price, place,
  category or date bought).
- **Fill in one by one** steps through the items with missing details, asking only for what each lacks.

</details>

### Places

Rooms, places inside rooms, and items inside other items, with counts and value.

<details><summary>More</summary>

- A room's ⋯ menu renames or moves it, with everything in it, and adds an item there.
- Put something inside another item and it follows that item when you move it.

</details>

### Spending

Bars by category, place and year, the list of sales, and the net cost.

<details><summary>More</summary>

- Tap a category for its sub-categories, or a year for its months.
- **Owned now** leaves out what you've sold or given away.

</details>

### Quick add

Photo, name and place in one window. **Add another** keeps the place.

<details><summary>More</summary>

The category is guessed from your own items: a word or brand that only appears in one category points
to it. There's no built-in list.

</details>

### Warranty and returns

**Coming up** lists return and warranty dates in the next 60 days.

<details><summary>More</summary>

With [Brewin Planner](https://github.com/lepusgriseo/brewin-tasks) installed, a new date can become a
task, shown a few days ahead. The days of notice are a setting.

</details>

### Consumables

Things that get used up, such as pen refills, ink, notebooks or kitchen roll: one note per kind, with
how many are left. Tap **−** when you use one and **＋** when you buy more.

<details><summary>More</summary>

- **Making one:** tick *Something that gets used up* in *Add an item* or Quick add. Then give how many are
  left, when it's running low (*Running low at*), what one is called (refill, cartridge) and what it's for
  (the pen it goes in).
- **Running low** is said on the card and listed in *Coming up*. The **Consumables** and **Running low**
  filters gather them.
- **Restock** records how many came, what you paid and when. Spending counts each restock in its own month,
  so using one never changes what you spent. The insurance report counts only what's left.
- **Refills and their pen:** a refill's *For* links it to the pen, and the pen's card lists its refills with
  how many are left.
- **With [Brewin Planner](https://github.com/lepusgriseo/brewin-tasks):** when one runs low you're offered
  **Add to shopping**, a task in the shopping context. With Planner 1.81 or later, **Order more** makes a
  delivery, and marking it delivered adds what came.
- Undo takes back a use or a restock.

</details>

### Deliveries

With [Brewin Planner](https://github.com/lepusgriseo/brewin-tasks) 1.80 or later, one *Add a delivery* window
there can add the item here too, as **on its way**.

<details><summary>More</summary>

- **On its way** is a filter of its own. Those items aren't counted as owned yet, so they aren't missing a place
  and aren't in the insurance report.
- When the Planner marks it delivered, you say where it went. The item gets its place, a bought date if it has none,
  and the last day to send it back: the delivery day plus **Days to send back a delivery** (14 by default, the UK
  cancellation period for things bought online). The usual return reminder follows.
- Other plugins can do the same through the [api](#for-other-plugins).

</details>

### Lending

Record who has something, and since when. The **Lent out** filter lists it all.

### Insurance report

In the ⋯ at the top: a note of tables with value by room, or the same table copied as CSV for a spreadsheet.

### Moving house

An extra tab, off until you switch it on: boxes, what's in each, and the room each goes to.

<details><summary>More</summary>

- **Pack** things into a box, then **Unpack** the box into its room.
- **Box labels** makes a note to print, one box per page.
- A box is an item tagged `Inventory/Moving/Box`. Packing sets an item's place to `"[[Box 01]]"`.

</details>

### Undo

*Undo* in the ⋯ at the top, Ctrl/Cmd+Z in the view, or the command takes back the last change, including a room moved with
everything in it. A note you've edited by hand since is left alone.

---

## Settings

- **Where the items are:** the folder, the tag, and *Also read these folders*, where only notes with
  the item tag count (such as [Brewin Library](https://github.com/lepusgriseo/brewin-library)'s books
  folder).
- **Money:** the currency symbol.
- **Features**, each with a switch: moving, warranty and returns, lending, photos and receipts,
  insurance report, consumables, category guesses. Switching one off hides it. Its properties stay in the notes.

---

## Reference

### What's in an item note

A note in the items folder is an item if it has the item tag or one of these properties.

<details><summary>More</summary>

```yaml
tags:
  - Inventory/Tech/Device    # the category follows the tag: Tech / Device
quantity: 1
bought date: 2026-03-02
bought price: 89.99          # each; the total is price × quantity
sold date:
sold price:
brand: "[[Peak Design]]"     # text or a link
place: Bedroom/Wardrobe      # a path, or "[[Camera Bag]]" for inside another item
active: true                 # false = given away or lost
comments:
```

Written only when filled in:

| Property | Holds |
| --- | --- |
| `model`, `serial`, `retailer`, `color`, `size`, `material` | details shown on the card |
| `photo`, `receipt` | `"[[file]]"` or a web address |
| `warranty until`, `return by` | dates |
| `lent to`, `lent date` | who has it, and since when |
| `destination` | a moving box's room in the new home |
| `arriving` | the day it's expected, while it's on its way; removed when it's delivered |
| `stock` | a consumable: how many are left (this marks it as one) |
| `low at`, `unit`, `for` | running low at this number, what one is called, a link to what it's used in |
| `restocks` | a list, one line per purchase: `2026-12-12 · 6 · 7.20` (date · how many · total paid) |

New items go in the folder where most items of their category already are. The folder's own note
(`Inventory/Inventory.md`) is never counted as an item.

</details>

### Commands

Open Inventory · Add an item · Quick add: photo, name and place · Where is…? · Use one of… · Undo the last change

### For other plugins

<details><summary>More</summary>

`app.plugins.plugins["brewin-inventory"].api`, `version: 1`:

| Call | Does |
| --- | --- |
| `addItem({ name, retailer, price, category, arriving, ordered })` | **writes** an item on its way; returns its path |
| `delivered(path, { date, place })` | **writes** it as arrived; returns `{ returnBy, reminded }` |
| `restocked(path, { count, paid, date })` | **writes** more of a consumable; returns `{ stock }` |
| `places()`, `categories()` | the places and categories in use, as `Home / Kitchen` |
| `open(path)` | opens Inventory on that item |

</details>

### Network use

The plugin fetches nothing itself. If you set a photo as a web address, Obsidian loads it from there.

### Vault access

It reads only the items folder and any folders you add. It writes item notes, the photos and
receipts you choose (saved with your attachments), and `Moving/Box labels.md` and
`Insurance report.md` when you ask for them. Reminders and shopping tasks are handed to Brewin Planner, which writes the
task.

### Building

```bash
npm install
npm test
npm run build
```

MIT licensed.
